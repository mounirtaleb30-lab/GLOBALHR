import {
  DEFAULT_OVERTIME_CATEGORIES,
  OVERTIME_CATEGORIES,
  type OvertimeCategory,
  type OvertimeCategorySettings,
  type PayrollOvertime,
  type PayrollOvertimeImport,
  hoursByVariable,
  zeroOvertime,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { employmentSelect, toPerson } from '../time/index.js';
import { PayrollCalculator, variableContext } from './payroll-calculator.js';
import {
  companyAllowed,
  employmentsInPeriod,
  inForceVersion,
  periodViolation,
} from './payroll-period-helpers.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.period:manage' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
type WeekRow = Prisma.OvertimeWeekGetPayload<object>;

/**
 * Heures supplémentaires → paie (ADR-074) : les semaines VALIDÉES en paiement dont le mois de
 * paie est celui de la période alimentent les variables paramétrées (heures par taux) des
 * contrats de la société. L'envoi est répétable : chaque variable reçoit le total des semaines
 * rattachées à la période ; les semaines envoyées ne changent plus (trigger).
 */
@Injectable()
export class PayrollOvertimeService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly calculator: PayrollCalculator,
  ) {}

  private async load(tx: TenantTransaction, id: string) {
    const period = await tx.payrollPeriod.findUnique({ where: { id }, include: { company: true } });
    if (!period || !companyAllowed(MANAGE, period.company)) throw new ResourceNotFoundError();
    const actor = currentTenantActor();
    const [version, settings, employments] = await Promise.all([
      inForceVersion(tx, period.ruleSetId, period.period),
      tx.overtimeSettings.findUnique({ where: { tenantId: actor.tenantId } }),
      tx.employment.findMany({
        where: employmentsInPeriod(period.companyId, period.period).where,
        select: employmentSelect(),
      }),
    ]);
    const categories =
      (settings?.categories as OvertimeCategorySettings | undefined) ?? DEFAULT_OVERTIME_CATEGORIES;
    const codesByCategory = Object.fromEntries(
      OVERTIME_CATEGORIES.map((c) => [c, categories[c].variableCode]),
    ) as Record<OvertimeCategory, string>;
    const codes = [...new Set(Object.values(codesByCategory))];
    const declared = new Set(
      version
        ? storedContent(version.content)
            .inputs.filter((i) => i.source === 'VARIABLE')
            .map((i) => i.code)
        : [],
    );
    const ids = employments.map((e) => e.id);
    const [weeks, pendingValidation, readable] = await Promise.all([
      tx.overtimeWeek.findMany({
        where: {
          employmentId: { in: ids },
          period: period.period,
          status: 'APPROVED',
          compensation: 'PAY',
          OR: [{ payrollPeriodId: null }, { payrollPeriodId: period.id }],
        },
      }),
      tx.overtimeWeek.count({
        where: {
          employmentId: { in: ids },
          period: period.period,
          status: 'PENDING',
          complete: true,
          totalMinutes: { gt: 0 },
        },
      }),
      accessibleAmong(
        tx,
        RESTRICTED,
        employments.map((e) => e.employee.id),
      ),
    ]);
    return {
      period,
      version,
      codesByCategory,
      codes,
      missing: version ? codes.filter((c) => !declared.has(c)) : codes,
      employments,
      weeks,
      pendingValidation,
      readable,
    };
  }

  private static minutes(weeks: WeekRow[]) {
    const total = zeroOvertime();
    for (const w of weeks) {
      total.DAY += w.approvedDay ?? 0;
      total.NIGHT += w.approvedNight ?? 0;
      total.REST_DAY += w.approvedRestDay ?? 0;
      total.REST_NIGHT += w.approvedRestNight ?? 0;
    }
    return total;
  }

  summary(id: string): Promise<PayrollOvertime> {
    return this.db.run(async (tx) => {
      const ctx = await this.load(tx, id);
      const lines: PayrollOvertime['lines'] = [];
      for (const e of ctx.employments) {
        const weeks = ctx.weeks.filter((w) => w.employmentId === e.id);
        if (!weeks.length || !ctx.readable.has(e.employee.id)) continue;
        lines.push({
          person: toPerson(e),
          weeks: weeks.length,
          hours: hoursByVariable(PayrollOvertimeService.minutes(weeks), ctx.codesByCategory),
          transferred: weeks.every((w) => w.payrollPeriodId === ctx.period.id),
        });
      }
      return {
        period: ctx.period.period,
        codes: ctx.codes,
        missingCodes: ctx.missing,
        pendingValidation: ctx.pendingValidation,
        lines,
      };
    });
  }

  /** Envoi dans les variables de la période (préparateur de paie, jamais pour soi) */
  transfer(id: string): Promise<PayrollOvertimeImport> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const ctx = await this.load(tx, id);
      if (ctx.period.status === 'CLOSED')
        throw periodViolation('PERIOD_CLOSED', 'The payroll period is closed.');
      if (!ctx.version)
        throw periodViolation('NO_RULES_IN_FORCE', 'No published payroll rules for this month.');
      if (ctx.missing.length)
        throw periodViolation(
          'VARIABLE_NOT_ALLOWED',
          `Not a monthly variable of the payroll rules: ${ctx.missing.join(', ')}.`,
        );
      const result: PayrollOvertimeImport = { employments: 0, weeks: 0, skipped: [] };
      const now = new Date();
      for (const e of ctx.employments) {
        const weeks = ctx.weeks.filter((w) => w.employmentId === e.id);
        if (!weeks.length) continue;
        if (!ctx.readable.has(e.employee.id)) {
          result.skipped.push({ person: toPerson(e), reason: 'RESTRICTED' });
          continue;
        }
        if (e.employee.userId === actor.userId) {
          result.skipped.push({ person: toPerson(e), reason: 'OWN_PAYROLL' });
          continue;
        }
        const hours = hoursByVariable(PayrollOvertimeService.minutes(weeks), ctx.codesByCategory);
        for (const [code, value] of Object.entries(hours)) {
          const existing = await tx.payrollVariable.findUnique({
            where: {
              periodId_employmentId_code: { periodId: ctx.period.id, employmentId: e.id, code },
            },
          });
          const rowId = existing?.id ?? uuidv7();
          const valueEnc = await this.calculator.encrypt(tx, String(value), variableContext(rowId));
          if (existing)
            await tx.payrollVariable.update({
              where: { id: rowId },
              data: { valueEnc, updatedBy: actor.userId },
            });
          else
            await tx.payrollVariable.create({
              data: {
                id: rowId,
                tenantId: actor.tenantId,
                periodId: ctx.period.id,
                employmentId: e.id,
                code,
                valueEnc,
                createdBy: actor.userId,
              },
            });
        }
        await tx.overtimeWeek.updateMany({
          where: { id: { in: weeks.map((w) => w.id) } },
          data: { payrollPeriodId: ctx.period.id, transferredAt: now },
        });
        result.employments += 1;
        result.weeks += weeks.length;
      }
      if (result.employments) {
        await tx.payrollPeriod.update({
          where: { id: ctx.period.id },
          data: { variablesChangedAt: now, updatedBy: actor.userId },
        });
      }
      // Heures jamais journalisées par personne : seuls les volumes
      await recordUserAudit(tx, actor.tenantId, {
        module: 'payroll',
        action: 'payroll.overtime_transferred',
        entityType: 'payroll_period',
        entityId: ctx.period.id,
        after: {
          employments: result.employments,
          weeks: result.weeks,
          skipped: result.skipped.length,
          codes: ctx.codes,
        },
      });
      return result;
    });
  }
}
