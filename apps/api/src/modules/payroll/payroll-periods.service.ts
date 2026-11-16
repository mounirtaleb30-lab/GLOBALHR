import {
  ErrorCode,
  type PayrollCumulative,
  type PayrollPeriod,
  type PayrollPeriodEmployee,
  type PayrollPeriodRule,
  type PayrollResult,
  type PayrollResultDetail,
  type PayrollRun,
  type createPayrollPeriodSchema,
  type setPayrollVariablesSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { assertNotOwnPayroll } from './payroll-access.js';
import {
  PayrollCalculator,
  type ResultPayload,
  cumulativeContext,
  variableContext,
} from './payroll-calculator.js';
import { monthBounds } from './payroll-definition.js';
import { PayrollRunner } from './payroll-runner.js';
import { PayslipTemplatesService } from './payslip-templates.service.js';
import { PayslipsService } from './payslips.service.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.period:manage' as const;
const CLOSE = 'payroll.period:close' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const NUMBER = /^-?\d{1,12}(\.\d{1,6})?$/;

export const periodViolation = (rule: PayrollPeriodRule, message: string, status = 422) =>
  new DomainError(ErrorCode.PAYROLL_PERIOD_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

/** Nom affiché à date (version d'identité en vigueur ou prochaine) */
const namesAt = (at: Date) => ({
  where: { OR: [{ validTo: null }, { validTo: { gt: at } }] },
  orderBy: { validFrom: 'asc' as const },
  take: 1,
  select: { firstName: true, lastName: true, preferredName: true },
});
type NameRow = { firstName: string; lastName: string; preferredName: string | null };
const displayName = (p: NameRow | undefined) =>
  p ? `${p.preferredName ?? p.firstName} ${p.lastName}` : '—';

type PeriodRow = Prisma.PayrollPeriodGetPayload<{ include: { company: true } }>;
type RunRow = Prisma.PayrollRunGetPayload<{ include: { version: true } }>;

/** Contrats d'une société actifs à un moment du mois (ordre : matricule) */
export function employmentsInPeriod(companyId: string, period: string) {
  const { start, end } = monthBounds(period);
  return {
    where: {
      companyId,
      hireDate: { lte: day(end) },
      OR: [{ terminationDate: null }, { terminationDate: { gte: day(start) } }],
    },
    orderBy: { employeeNumber: 'asc' as const },
  };
}

/** Une période est celle d'une société : périmètre tenant, pays ou société (sinon : refus) */
export function companyAllowed(permission: string, company: { id: string; countryCode: string }) {
  return currentTenantActor()
    .capabilities.scopesFor(permission)
    .some(
      (s) =>
        s.type === 'TENANT' ||
        (s.type === 'COUNTRY' && s.refCode === company.countryCode) ||
        (s.type === 'COMPANY' && s.refId === company.id),
    );
}

/** Version publiée en vigueur pour un mois (effet au plus tard le dernier jour du mois) */
export function inForceVersion(tx: TenantTransaction, ruleSetId: string, period: string) {
  return tx.payrollRuleSetVersion.findFirst({
    where: {
      ruleSetId,
      status: 'PUBLISHED',
      effectiveFrom: { lte: day(monthBounds(period).end) },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/**
 * Paie réelle (ADR-063) : périodes par société et par mois, variables du mois (chiffrées),
 * calculs par lots (traités par l'API, sous bail), lecture des résultats (C3, journalisée),
 * clôture : dernier calcul complet, à jour, sur la version en vigueur, par une autre personne
 * que celle qui a lancé le calcul (validation des règles par un expert : facultative) ; les cumuls annuels sont alimentés à la clôture.
 */
@Injectable()
export class PayrollPeriodsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly calculator: PayrollCalculator,
    private readonly runner: PayrollRunner,
    private readonly templates: PayslipTemplatesService,
    private readonly payslips: PayslipsService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Bulletin PDF d'un résultat de la période (gestionnaires de paie) : lecture restreinte du
   * dossier ; « PROVISOIRE » tant que la période n'est pas clôturée ou que le calcul n'est
   * pas celui retenu à la clôture. Téléchargement journalisé.
   */
  async payslipPdf(id: string, resultId: string): Promise<{ pdf: Buffer; filename: string }> {
    return this.db.run(async (tx) => {
      const period = await this.load(tx, id);
      const row = await this.payslips.loadResult(tx, resultId);
      if (!row || row.run.periodId !== period.id || row.status !== 'OK') {
        throw new ResourceNotFoundError();
      }
      const employment = await tx.employment.findUniqueOrThrow({ where: { id: row.employmentId } });
      if (
        !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
      ) {
        throw new ResourceNotFoundError();
      }
      const final = period.status === 'CLOSED' && period.closedRunId === row.runId;
      const { settings } = await this.payslips.settingsFor(tx, period, period.company.countryCode);
      const watermark = final ? undefined : settings.language === 'fr' ? 'PROVISOIRE' : 'DRAFT';
      const pdf = await this.payslips.render(
        await this.payslips.document(tx, row, settings, watermark),
      );
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'payroll.payslip_downloaded',
        entityType: 'payroll_result',
        entityId: row.id,
        after: { period: period.period, final },
      });
      return { pdf, filename: `bulletin-${period.period}-${employment.employeeNumber}.pdf` };
    });
  }

  private audit(tx: TenantTransaction, action: string, entityId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType: 'payroll_period',
      entityId,
      after,
    });
  }

  /** Période lisible par l'acteur (préparation ou clôture), sinon « introuvable » */
  private async load(tx: TenantTransaction, id: string, permission?: string): Promise<PeriodRow> {
    if (!permission) this.assertPayrollActor();
    const row = await tx.payrollPeriod.findUnique({ where: { id }, include: { company: true } });
    const permissions = permission ? [permission] : [MANAGE, CLOSE];
    if (!row || !permissions.some((p) => companyAllowed(p, row.company))) {
      throw new ResourceNotFoundError();
    }
    return row;
  }

  private async users(tx: TenantTransaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    const rows = wanted.length
      ? await tx.user.findMany({
          where: { id: { in: wanted } },
          select: { id: true, displayName: true },
        })
      : [];
    const names = new Map(rows.map((u) => [u.id, u.displayName]));
    return (id: string | null) => (id ? { id, displayName: names.get(id) ?? '—' } : null);
  }

  private async toRun(tx: TenantTransaction, run: RunRow): Promise<PayrollRun> {
    const user = await this.users(tx, [run.createdBy]);
    return {
      id: run.id,
      periodId: run.periodId,
      version: {
        id: run.version.id,
        versionNumber: run.version.versionNumber,
        validationStatus: run.version.validationStatus,
      },
      status: run.status,
      requestedBy: user(run.createdBy),
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
      total: run.total,
      processed: run.processed,
      failed: run.failed,
      error: run.error,
    };
  }

  private lastRun(tx: TenantTransaction, periodId: string) {
    return tx.payrollRun.findFirst({
      where: { periodId },
      orderBy: { createdAt: 'desc' },
      include: { version: true },
    });
  }

  /**
   * Le dernier calcul reflète-t-il encore les données ? Variables du mois, éléments de paie et
   * absences des contrats de la société modifiés depuis son lancement : il faut recalculer.
   */
  private async isStale(tx: TenantTransaction, period: PeriodRow, run: RunRow | null) {
    if (!run) return false;
    if (period.variablesChangedAt && period.variablesChangedAt > run.createdAt) return true;
    const { start, end } = monthBounds(period.period);
    const [changes] = await tx.$queryRaw<{ profiles: Date | null; leave: Date | null }[]>`
      SELECT
        greatest(
          (SELECT max(greatest(p.created_at, p.updated_at))
             FROM employee_pay_profiles p
             JOIN employments e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
            WHERE e.company_id = ${period.companyId}::uuid),
          (SELECT max(greatest(i.created_at, i.updated_at))
             FROM employee_pay_items i
             JOIN employments e ON e.tenant_id = i.tenant_id AND e.id = i.employment_id
            WHERE e.company_id = ${period.companyId}::uuid)) AS profiles,
        (SELECT max(r.updated_at)
           FROM leave_requests r
           JOIN employments e ON e.tenant_id = r.tenant_id AND e.id = r.employment_id
          WHERE e.company_id = ${period.companyId}::uuid
            AND r.start_date <= ${end}::date AND r.end_date >= ${start}::date) AS leave`;
    return [changes?.profiles, changes?.leave].some((d) => d && d > run.createdAt);
  }

  private async toPeriod(tx: TenantTransaction, row: PeriodRow): Promise<PayrollPeriod> {
    const [inForce, last, set] = await Promise.all([
      inForceVersion(tx, row.ruleSetId, row.period),
      this.lastRun(tx, row.id),
      tx.payrollRuleSet.findUniqueOrThrow({ where: { id: row.ruleSetId } }),
    ]);
    const user = await this.users(tx, [row.closedBy]);
    return {
      id: row.id,
      company: {
        id: row.company.id,
        code: row.company.code,
        legalName: row.company.legalName,
        countryCode: row.company.countryCode,
      },
      period: row.period,
      status: row.status,
      currency: set.currency,
      inForce: inForce
        ? {
            id: inForce.id,
            versionNumber: inForce.versionNumber,
            validationStatus: inForce.validationStatus,
          }
        : null,
      lastRun: last ? await this.toRun(tx, last) : null,
      stale: row.status === 'OPEN' && (await this.isStale(tx, row, last)),
      closedAt: row.closedAt?.toISOString() ?? null,
      closedBy: user(row.closedBy),
      createdAt: row.createdAt.toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Périodes
  // -------------------------------------------------------------------------
  /** Lecture des périodes : préparateur ou valideur de paie (les deux droits sont filtrés) */
  private assertPayrollActor() {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(MANAGE) && !caps.has(CLOSE)) throw new ForbiddenError();
  }

  async list(): Promise<PayrollPeriod[]> {
    this.assertPayrollActor();
    return this.db.run(async (tx) => {
      const rows = await tx.payrollPeriod.findMany({
        include: { company: true },
        orderBy: [{ period: 'desc' }, { createdAt: 'asc' }],
        take: 200,
      });
      const out: PayrollPeriod[] = [];
      for (const row of rows) {
        if (companyAllowed(MANAGE, row.company) || companyAllowed(CLOSE, row.company)) {
          out.push(await this.toPeriod(tx, row));
        }
      }
      return out;
    });
  }

  async detail(id: string): Promise<PayrollPeriod> {
    return this.db.run(async (tx) => this.toPeriod(tx, await this.load(tx, id)));
  }

  async create(input: z.infer<typeof createPayrollPeriodSchema>): Promise<PayrollPeriod> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: input.companyId } });
      if (!company || !companyAllowed(MANAGE, company)) throw new ResourceNotFoundError();
      const set = await tx.payrollRuleSet.findFirst({
        where: { countryCode: company.countryCode },
      });
      if (!set) {
        throw periodViolation('NO_RULE_SET', 'No payroll rules are installed for this country.');
      }
      try {
        const row = await tx.payrollPeriod.create({
          data: {
            tenantId: actor.tenantId,
            companyId: company.id,
            ruleSetId: set.id,
            period: input.period,
            createdBy: actor.userId,
          },
          include: { company: true },
        });
        await this.audit(tx, 'payroll.period_created', row.id, {
          companyId: company.id,
          period: input.period,
        });
        return this.toPeriod(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('This payroll period already exists for the company.');
        }
        throw error;
      }
    });
  }

  // -------------------------------------------------------------------------
  // Salariés et variables du mois
  // -------------------------------------------------------------------------
  async employees(id: string): Promise<PayrollPeriodEmployee[]> {
    return this.db.run(async (tx) => {
      const period = await this.load(tx, id);
      const { end } = monthBounds(period.period);
      const employments = await tx.employment.findMany({
        ...employmentsInPeriod(period.companyId, period.period),
        include: { employee: { select: { id: true, personalInfo: namesAt(day(end)) } } },
      });
      const readable = await accessibleAmong(
        tx,
        RESTRICTED,
        employments.map((e) => e.employeeId),
      );
      const variables = await this.calculator.variables(
        tx,
        period.id,
        employments.filter((e) => readable.has(e.employeeId)).map((e) => e.id),
      );
      const last = await this.lastRun(tx, period.id);
      const results = last
        ? await tx.payrollResult.findMany({
            where: { runId: last.id },
            select: { employmentId: true, status: true, errorCode: true, errorSubject: true },
          })
        : [];
      const resultOf = new Map(results.map((r) => [r.employmentId, r]));
      return employments.map((e) => {
        const result = resultOf.get(e.id);
        return {
          employmentId: e.id,
          employeeId: e.employeeId,
          displayName: displayName(e.employee.personalInfo[0]),
          employeeNumber: e.employeeNumber,
          hireDate: iso(e.hireDate),
          terminationDate: e.terminationDate ? iso(e.terminationDate) : null,
          variables: readable.has(e.employeeId) ? (variables.get(e.id) ?? {}) : null,
          result: result
            ? {
                status: result.status,
                errorCode: result.errorCode,
                errorSubject: result.errorSubject,
              }
            : null,
        };
      });
    });
  }

  async setVariables(
    id: string,
    input: z.infer<typeof setPayrollVariablesSchema>,
  ): Promise<Record<string, string>> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const period = await this.load(tx, id, MANAGE);
      if (period.status === 'CLOSED') {
        throw periodViolation('PERIOD_CLOSED', 'The payroll period is closed.');
      }
      const version = await inForceVersion(tx, period.ruleSetId, period.period);
      if (!version) {
        throw periodViolation('NO_RULES_IN_FORCE', 'No published payroll rules for this month.');
      }
      const employment = await tx.employment.findFirst({
        where: {
          AND: [
            { id: input.employmentId },
            employmentsInPeriod(period.companyId, period.period).where,
          ],
        },
      });
      if (!employment) {
        throw periodViolation(
          'EMPLOYMENT_NOT_IN_PERIOD',
          'The employment does not belong to this payroll period.',
        );
      }
      // Valeurs C3 : lecture restreinte exigée sur CE dossier
      if (
        !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
      ) {
        throw new ResourceNotFoundError();
      }
      // Séparation des tâches : pas de saisie de ses propres variables de paie
      await assertNotOwnPayroll(tx, employment.employeeId);
      const declared = new Map(storedContent(version.content).inputs.map((i) => [i.code, i]));
      const invalid: { path: string; code: string; message: string }[] = [];
      for (const [code, value] of Object.entries(input.values)) {
        const definition = declared.get(code);
        if (definition?.source !== 'VARIABLE') {
          throw periodViolation(
            'VARIABLE_NOT_ALLOWED',
            `${code} is not a monthly variable of the payroll rules.`,
          );
        }
        if (value === null) continue;
        const ok =
          definition.type === 'number'
            ? NUMBER.test(value)
            : definition.type === 'boolean'
              ? value === 'true' || value === 'false'
              : definition.type === 'date'
                ? /^\d{4}-\d{2}-\d{2}$/.test(value)
                : true;
        if (!ok) invalid.push({ path: `values.${code}`, code: 'invalid_value', message: code });
      }
      if (invalid.length) throw new ValidationFailedError(invalid);

      for (const [code, value] of Object.entries(input.values)) {
        const existing = await tx.payrollVariable.findUnique({
          where: {
            periodId_employmentId_code: { periodId: period.id, employmentId: employment.id, code },
          },
        });
        if (value === null) {
          if (existing) await tx.payrollVariable.delete({ where: { id: existing.id } });
          continue;
        }
        const rowId = existing?.id ?? uuidv7();
        const valueEnc = await this.calculator.encrypt(tx, value, variableContext(rowId));
        if (existing) {
          await tx.payrollVariable.update({
            where: { id: rowId },
            data: { valueEnc, updatedBy: actor.userId },
          });
        } else {
          await tx.payrollVariable.create({
            data: {
              id: rowId,
              tenantId: actor.tenantId,
              periodId: period.id,
              employmentId: employment.id,
              code,
              valueEnc,
              createdBy: actor.userId,
            },
          });
        }
      }
      await tx.payrollPeriod.update({
        where: { id: period.id },
        data: { variablesChangedAt: new Date(), updatedBy: actor.userId },
      });
      // Montants jamais journalisés : seuls les codes modifiés
      await this.audit(tx, 'payroll.variables_changed', period.id, {
        employmentId: employment.id,
        codes: Object.keys(input.values),
      });
      return (
        (await this.calculator.variables(tx, period.id, [employment.id])).get(employment.id) ?? {}
      );
    });
  }

  // -------------------------------------------------------------------------
  // Calculs
  // -------------------------------------------------------------------------
  async launch(id: string): Promise<PayrollRun> {
    const actor = currentTenantActor();
    const run = await this.db.run(async (tx) => {
      const period = await this.load(tx, id, MANAGE);
      if (period.status === 'CLOSED') {
        throw periodViolation('PERIOD_CLOSED', 'The payroll period is closed.');
      }
      const version = await inForceVersion(tx, period.ruleSetId, period.period);
      if (!version) {
        throw periodViolation('NO_RULES_IN_FORCE', 'No published payroll rules for this month.');
      }
      const employments = await tx.employment.count({
        where: employmentsInPeriod(period.companyId, period.period).where,
      });
      if (!employments) {
        throw periodViolation(
          'NO_EMPLOYMENTS',
          'No employment of this company is active during this month.',
        );
      }
      try {
        const row = await tx.payrollRun.create({
          data: {
            tenantId: actor.tenantId,
            periodId: period.id,
            versionId: version.id,
            createdBy: actor.userId,
          },
          include: { version: true },
        });
        await this.audit(tx, 'payroll.run_requested', period.id, {
          runId: row.id,
          versionId: version.id,
        });
        return this.toRun(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw periodViolation('RUN_IN_PROGRESS', 'A calculation is already in progress.');
        }
        throw error;
      }
    });
    this.runner.schedule(actor.tenantId, run.id);
    return run;
  }

  async runs(id: string): Promise<PayrollRun[]> {
    return this.db.run(async (tx) => {
      await this.load(tx, id);
      const rows = await tx.payrollRun.findMany({
        where: { periodId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { version: true },
      });
      const out: PayrollRun[] = [];
      for (const row of rows) out.push(await this.toRun(tx, row));
      return out;
    });
  }

  /** Résultats du dernier calcul (montants C3 : seulement pour les dossiers lisibles) */
  async results(id: string): Promise<PayrollResult[]> {
    return this.db.run(async (tx) => {
      const period = await this.load(tx, id);
      const last = await this.lastRun(tx, period.id);
      if (!last) return [];
      const { end } = monthBounds(period.period);
      const rows = await tx.payrollResult.findMany({
        where: { runId: last.id },
        include: {
          employment: {
            include: { employee: { select: { id: true, personalInfo: namesAt(day(end)) } } },
          },
        },
        orderBy: { employment: { employeeNumber: 'asc' } },
      });
      const readable = await accessibleAmong(
        tx,
        RESTRICTED,
        rows.map((r) => r.employment.employeeId),
      );
      const out: PayrollResult[] = [];
      for (const r of rows) {
        const visible = readable.has(r.employment.employeeId) && r.payloadEnc;
        out.push({
          id: r.id,
          runId: r.runId,
          employmentId: r.employmentId,
          employeeId: r.employment.employeeId,
          displayName: displayName(r.employment.employee.personalInfo[0]),
          employeeNumber: r.employment.employeeNumber,
          status: r.status,
          errorCode: r.errorCode,
          errorSubject: r.errorSubject,
          totals: visible
            ? (await this.calculator.readPayload(tx, r.id, r.payloadEnc as string)).totals
            : null,
        });
      }
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'payroll_period',
        entityId: period.id,
        after: { field: 'payroll_results', runId: last.id, count: readable.size },
      });
      return out;
    });
  }

  async result(id: string, resultId: string): Promise<PayrollResultDetail> {
    return this.db.run(async (tx) => {
      const period = await this.load(tx, id);
      const { end } = monthBounds(period.period);
      const r = await tx.payrollResult.findFirst({
        where: { id: resultId, run: { periodId: period.id } },
        include: {
          employment: {
            include: { employee: { select: { id: true, personalInfo: namesAt(day(end)) } } },
          },
        },
      });
      if (!r) throw new ResourceNotFoundError();
      const employeeId = r.employment.employeeId;
      if (!(await accessibleAmong(tx, RESTRICTED, [employeeId])).has(employeeId)) {
        throw new ResourceNotFoundError();
      }
      const payload: ResultPayload | null = r.payloadEnc
        ? await this.calculator.readPayload(tx, r.id, r.payloadEnc)
        : null;
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'employee',
        entityId: employeeId,
        after: { field: 'payroll_result', resultId: r.id, period: period.period },
      });
      const set = await tx.payrollRuleSet.findUniqueOrThrow({ where: { id: period.ruleSetId } });
      return {
        id: r.id,
        runId: r.runId,
        employmentId: r.employmentId,
        employeeId,
        displayName: displayName(r.employment.employee.personalInfo[0]),
        employeeNumber: r.employment.employeeNumber,
        status: r.status,
        errorCode: r.errorCode,
        errorSubject: r.errorSubject,
        totals: payload?.totals ?? null,
        currency: payload?.currency ?? set.currency,
        lines: payload?.lines ?? [],
        skipped: payload?.skipped ?? [],
        inactive: payload?.inactive ?? [],
        inputs: payload?.inputs ?? {},
        origins: payload?.origins ?? {},
      };
    });
  }

  // -------------------------------------------------------------------------
  // Clôture
  // -------------------------------------------------------------------------
  async close(id: string, runId: string): Promise<PayrollPeriod> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      // Une clôture à la fois par période (deux validateurs simultanés)
      await tx.$queryRaw`SELECT id FROM payroll_periods WHERE id = ${id}::uuid FOR UPDATE`;
      const period = await this.load(tx, id, CLOSE);
      if (period.status === 'CLOSED') {
        throw periodViolation('PERIOD_CLOSED', 'The payroll period is already closed.');
      }
      const last = await this.lastRun(tx, period.id);
      if (!last) throw periodViolation('RUN_REQUIRED', 'Run the calculation first.');
      if (last.id !== runId) {
        throw periodViolation('RUN_STALE', 'A more recent calculation exists: review it first.');
      }
      if (last.status === 'QUEUED' || last.status === 'RUNNING') {
        throw periodViolation('RUN_IN_PROGRESS', 'The calculation is still in progress.');
      }
      if (last.status === 'FAILED') {
        throw periodViolation('RUN_REQUIRED', 'The last calculation failed: run it again.');
      }
      if (last.status === 'COMPLETED_WITH_ERRORS') {
        throw periodViolation(
          'RUN_HAS_ERRORS',
          'Some employees could not be calculated: fix them and run again.',
        );
      }
      const inForce = await inForceVersion(tx, period.ruleSetId, period.period);
      if (inForce?.id !== last.versionId) {
        throw periodViolation(
          'VERSION_CHANGED',
          'The payroll rules in force changed since the calculation: run it again.',
        );
      }
      if (await this.isStale(tx, period, last)) {
        throw periodViolation(
          'RUN_STALE',
          'Data changed since the calculation (variables, pay data, absences): run it again.',
        );
      }
      if (last.createdBy === actor.userId) {
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'The payroll period must be closed by someone other than the person who ran the calculation.',
        );
      }

      await this.postCumulatives(tx, last.id, period.period);
      // Modèle de bulletin figé : les bulletins de la période s'éditeront toujours avec lui
      const snapshot = await this.templates.resolve(
        tx,
        period.companyId,
        period.company.countryCode,
      );
      await tx.payrollPeriod.update({
        where: { id: period.id },
        data: {
          status: 'CLOSED',
          closedAt: new Date(),
          closedBy: actor.userId,
          closedRunId: last.id,
          payslipSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          updatedBy: actor.userId,
        },
      });
      await this.audit(tx, 'payroll.period_closed', period.id, {
        runId: last.id,
        versionId: last.versionId,
        employees: last.processed,
      });
      // Bulletins disponibles : chaque collaborateur payé qui a un compte est prévenu (ADR-066)
      const paid = await tx.payrollResult.findMany({
        where: { runId: last.id, status: 'OK' },
        select: { employment: { select: { employee: { select: { userId: true } } } } },
      });
      await this.notifications.notify(tx, {
        eventType: 'payroll.payslip_available',
        recipients: paid.map((r) => r.employment.employee.userId),
        values: {
          companyName: period.company.tradeName ?? period.company.legalName,
          period: { month: period.period },
        },
        link: '/app/payslips',
        entity: { type: 'payroll_period', id: period.id },
        dedupKey: `payroll.payslip_available:${period.id}`,
      });
      return this.toPeriod(tx, await this.load(tx, id));
    });
  }

  /** Cumuls annuels d'un contrat (C3) : lecture restreinte du dossier, journalisée */
  async cumulatives(employmentId: string): Promise<PayrollCumulative[]> {
    return this.db.run(async (tx) => {
      const employment = await tx.employment.findUnique({ where: { id: employmentId } });
      if (
        !employment ||
        !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
      ) {
        throw new ResourceNotFoundError();
      }
      const rows = await tx.payrollCumulative.findMany({
        where: { employmentId },
        orderBy: { year: 'desc' },
      });
      await recordUserAudit(tx, currentTenantActor().tenantId, {
        module: 'payroll',
        action: 'employee.sensitive_read',
        entityType: 'employee',
        entityId: employment.employeeId,
        after: { field: 'payroll_cumulatives', employmentId },
      });
      const out: PayrollCumulative[] = [];
      for (const row of rows) {
        const payload = JSON.parse(
          await this.calculator.decrypt(tx, row.payloadEnc, cumulativeContext(row.id)),
        ) as CumulativePayload;
        out.push({ year: row.year, ...payload });
      }
      return out;
    });
  }

  /** Cumuls annuels (totaux et rubriques) : chaque période n'y entre qu'une fois */
  private async postCumulatives(tx: TenantTransaction, runId: string, period: string) {
    const actor = currentTenantActor();
    const year = Number(period.slice(0, 4));
    const results = await tx.payrollResult.findMany({ where: { runId, status: 'OK' } });
    const add = (a: string | undefined, b: string) =>
      new Prisma.Decimal(a ?? '0').plus(b).toFixed(2);
    for (const result of results) {
      const payload = await this.calculator.readPayload(tx, result.id, result.payloadEnc as string);
      const existing = await tx.payrollCumulative.findUnique({
        where: { employmentId_year: { employmentId: result.employmentId, year } },
      });
      const current: CumulativePayload = existing
        ? JSON.parse(
            await this.calculator.decrypt(tx, existing.payloadEnc, cumulativeContext(existing.id)),
          )
        : { periods: [], totals: {}, components: {} };
      if (current.periods.includes(period)) continue;
      current.periods = [...current.periods, period].sort();
      for (const [key, value] of Object.entries(payload.totals)) {
        current.totals[key] = add(current.totals[key], value);
      }
      for (const line of payload.lines) {
        const previous = current.components[line.code] ?? { employee: '0', employer: '0' };
        current.components[line.code] = {
          employee: add(previous.employee, line.employeeAmount),
          employer: add(previous.employer, line.employerAmount),
        };
      }
      const id = existing?.id ?? uuidv7();
      const payloadEnc = await this.calculator.encrypt(
        tx,
        JSON.stringify(current),
        cumulativeContext(id),
      );
      if (existing) {
        await tx.payrollCumulative.update({ where: { id }, data: { payloadEnc } });
      } else {
        await tx.payrollCumulative.create({
          data: {
            id,
            tenantId: actor.tenantId,
            employmentId: result.employmentId,
            year,
            payloadEnc,
          },
        });
      }
    }
  }
}

interface CumulativePayload {
  periods: string[];
  totals: Record<string, string>;
  components: Record<string, { employee: string; employer: string }>;
}
