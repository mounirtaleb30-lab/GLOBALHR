import {
  ErrorCode,
  type FixedAmountRow,
  type FixedAmounts,
  type SaveFixedAmountsInput,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  DomainError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessibleAmong } from '../employee/index.js';
import { PayItemsService, payItemContext, recurringInputs } from './pay-items.service.js';
import { countryAllowed } from './payroll-access.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.profile:manage' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

/**
 * Éléments fixes de paie (ADR-079) : saisie EN MASSE des montants d'un élément pour les
 * collaborateurs d'une société, et usage d'un élément (contrats ayant une valeur en cours ou
 * à venir) avant sa suppression du catalogue. Chaque montant passe par PayItemsService
 * (chiffrement C3, séparation des tâches, chevauchements, journal) ; l'enregistrement est
 * tout ou rien.
 */
@Injectable()
export class FixedAmountsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly items: PayItemsService,
  ) {}

  /** Libellé de l'élément dans les règles du pays de la société (dernière version) */
  private async element(tx: TenantTransaction, companyId: string, code: string) {
    const company = await tx.company.findUnique({ where: { id: companyId } });
    if (!company) throw new ResourceNotFoundError();
    const set = await tx.payrollRuleSet.findFirst({
      where: { countryCode: company.countryCode },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
    });
    for (const version of set?.versions ?? []) {
      const input = recurringInputs(storedContent(version.content)).find((i) => i.code === code);
      if (input) return { company, label: input.label };
    }
    throw new BusinessRuleError(
      ErrorCode.VALIDATION_FAILED,
      'This pay item is not defined by the payroll rules of the country.',
      400,
    );
  }

  /** Contrats de la société en cours à la date, dans le périmètre (gestion ET lecture C3) */
  private async employments(tx: TenantTransaction, companyId: string, at: Date) {
    const rows = await tx.employment.findMany({
      where: {
        companyId,
        hireDate: { lte: at },
        OR: [{ terminationDate: null }, { terminationDate: { gte: at } }],
      },
      select: {
        id: true,
        employeeId: true,
        employeeNumber: true,
        employee: {
          select: {
            userId: true,
            personalInfo: {
              where: { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
              take: 1,
              select: { firstName: true, lastName: true, preferredName: true },
            },
          },
        },
        assignments: {
          where: { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] },
          take: 1,
          select: { orgUnit: { select: { code: true } } },
        },
      },
      orderBy: { employeeNumber: 'asc' },
    });
    const ids = rows.map((r) => r.employeeId);
    const [managed, restricted] = await Promise.all([
      accessibleAmong(tx, MANAGE, ids),
      accessibleAmong(tx, RESTRICTED, ids),
    ]);
    return rows.filter((r) => managed.has(r.employeeId) && restricted.has(r.employeeId));
  }

  /** Montants à la date (C3) : lecture JOURNALISÉE */
  async list(companyId: string, code: string, date: string): Promise<FixedAmounts> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const { company, label } = await this.element(tx, companyId, code);
      const at = day(date);
      const employments = await this.employments(tx, companyId, at);
      const values = await tx.employeePayItem.findMany({
        where: { code, employmentId: { in: employments.map((e) => e.id) } },
        orderBy: { validFrom: 'asc' },
      });
      const rows: FixedAmountRow[] = [];
      for (const e of employments) {
        const mine = values.filter((v) => v.employmentId === e.id);
        const current = mine.find((v) => v.validFrom <= at && (!v.validTo || v.validTo > at));
        const upcoming = mine.find((v) => v.validFrom > at);
        const decode = async (v: (typeof mine)[number] | undefined) =>
          v
            ? {
                amount: await this.cipher.decrypt(
                  tx,
                  actor.tenantId,
                  v.amountEnc,
                  payItemContext(v.id),
                ),
                validFrom: iso(v.validFrom),
                validTo: v.validTo ? iso(v.validTo) : null,
              }
            : null;
        const person = e.employee.personalInfo[0];
        rows.push({
          employmentId: e.id,
          employeeId: e.employeeId,
          employeeNumber: e.employeeNumber,
          displayName: person
            ? `${person.preferredName ?? person.firstName} ${person.lastName}`
            : '—',
          orgUnit: e.assignments[0]?.orgUnit?.code ?? null,
          current: await decode(current),
          upcoming: await decode(upcoming),
          canEdit: !e.employee.userId || e.employee.userId !== actor.userId,
        });
      }
      await recordUserAudit(tx, actor.tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'company',
        entityId: companyId,
        after: { field: 'pay_items', code, date, employments: rows.length },
      });
      return { code, label, currency: company.currencyCode, rows };
    });
  }

  /**
   * Enregistrement groupé : nouveau montant à la date (la valeur précédente est close), ou
   * arrêt (null). Une valeur identique à celle en vigueur est ignorée. Tout ou rien : la
   * première anomalie annule l'ensemble et cite le matricule concerné.
   */
  async save(input: SaveFixedAmountsInput): Promise<{ created: number; ended: number }> {
    return this.db.unitOfWork(
      async (tx) => {
        await this.element(tx, input.companyId, input.code);
        const at = day(input.effectiveDate);
        const employments = await tx.employment.findMany({
          where: { id: { in: input.changes.map((c) => c.employmentId) } },
          select: { id: true, companyId: true, employeeNumber: true },
        });
        const byId = new Map(employments.map((e) => [e.id, e]));
        let created = 0;
        let ended = 0;
        for (const [index, change] of input.changes.entries()) {
          const employment = byId.get(change.employmentId);
          if (!employment || employment.companyId !== input.companyId) {
            throw new ResourceNotFoundError();
          }
          try {
            const latest = await tx.employeePayItem.findFirst({
              where: { employmentId: employment.id, code: input.code },
              orderBy: { validFrom: 'desc' },
            });
            const running = latest && (latest.validTo === null || latest.validTo > at);
            if (change.amount === null) {
              if (!latest || !running) continue;
              await this.items.end(employment.id, latest.id, input.effectiveDate);
              ended++;
              continue;
            }
            if (latest && running && latest.validFrom <= at) {
              const amount = await this.cipher.decrypt(
                tx,
                currentTenantActor().tenantId,
                latest.amountEnc,
                payItemContext(latest.id),
              );
              if (Number(amount) === Number(change.amount)) continue;
            }
            await this.items.create(employment.id, {
              code: input.code,
              validFrom: input.effectiveDate,
              amount: Number(change.amount).toFixed(2),
              ...(input.reason ? { reason: input.reason } : {}),
            });
            created++;
          } catch (error) {
            if (error instanceof DomainError) {
              throw new DomainError(
                error.code,
                error.status,
                `${employment.employeeNumber}: ${error.detail ?? error.code}`,
                [
                  {
                    path: `changes.${index}`,
                    code: error.code,
                    message: `${employment.employeeNumber}: ${error.detail ?? error.code}`,
                  },
                ],
              );
            }
            throw error;
          }
        }
        return { created, ended };
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Contrats ayant une valeur en cours ou à venir, par élément (pays des règles) */
  async usage(countryCode: string): Promise<Record<string, number>> {
    return this.db.run(async (tx) => {
      if (!(await countryAllowed(tx, 'payroll.rules:read', countryCode))) {
        throw new ResourceNotFoundError();
      }
      const today = day(iso(new Date()));
      const rows = await tx.employeePayItem.groupBy({
        by: ['code', 'employmentId'],
        where: {
          OR: [{ validTo: null }, { validTo: { gt: today } }],
          employment: { company: { countryCode } },
        },
      });
      const out: Record<string, number> = {};
      for (const r of rows) out[r.code] = (out[r.code] ?? 0) + 1;
      return out;
    });
  }
}
