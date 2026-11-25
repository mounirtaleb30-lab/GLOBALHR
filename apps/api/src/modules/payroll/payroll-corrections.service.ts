import {
  type DetectRetrosResult,
  ErrorCode,
  type PayrollCorrection,
  type PayrollReopening,
  type PayrollRetro,
  type PayrollSettings,
  REOPEN_BLOCKERS,
  type RetroChange,
  type RetroDelta,
  addAmounts,
  addTotals,
  type decideCorrectionSchema,
  type decideReopeningSchema,
  type decideRetroSchema,
  fromUnits,
  isZeroDelta,
  netAdjustmentLine,
  type requestCorrectionSchema,
  retroDelta,
  retroLines,
  shiftMonth,
  subtractAmounts,
  toUnits,
  type updatePayrollSettingsSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { employmentSelect, toPerson } from '../time/index.js';
import { assertNotOwnPayroll } from './payroll-access.js';
import {
  type Computed,
  PayrollCalculator,
  type ResultPayload,
  type RunContext,
  cumulativeContext,
} from './payroll-calculator.js';
import { monthBounds } from './payroll-definition.js';
import type { EmploymentRef } from './payroll-inputs.js';
import {
  companyAllowed,
  employmentsInPeriod,
  inForceVersion,
  periodViolation,
} from './payroll-period-helpers.js';
import { storedContent } from './payroll-rules.service.js';

const MANAGE = 'payroll.period:manage' as const;
const CLOSE = 'payroll.period:close' as const;
const RULES = 'payroll.rules:manage' as const;
const RESTRICTED = 'employee.record:read_restricted' as const;
export const retroContext = (id: string) => `payroll-retro:${id}`;
export const correctionContext = (id: string) => `payroll-correction:${id}`;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

type PeriodRow = Prisma.PayrollPeriodGetPayload<{ include: { company: true } }>;
type EmploymentRow = Prisma.EmploymentGetPayload<{ select: ReturnType<typeof employmentSelect> }>;
interface Reference {
  /** Bulletin qui fait foi (null : aucun, ou bulletin annulé) */
  payload: ResultPayload | null;
  /** Date à laquelle il fait foi : clôture, rappel payé ou correction approuvée */
  at: Date;
  /** Un bulletin a existé pour ce mois (sinon : rappel d'un mois entier) */
  found: boolean;
}
interface CorrectionDelta {
  totals: Record<string, string>;
  components: Record<string, { employee: string; employer: string }>;
  before: Record<string, string> | null;
  after: Record<string, string> | null;
}
interface CumulativePayload {
  periods: string[];
  totals: Record<string, string>;
  components: Record<string, { employee: string; employer: string }>;
}

const summary = (totals: Record<string, string> | null | undefined) =>
  totals
    ? {
        gross: totals['GROSS'] ?? '0.00',
        net: totals['NET_PAY'] ?? '0.00',
        employerCost: totals['EMPLOYER_COST'] ?? '0.00',
      }
    : null;

/**
 * Rappels et corrections de paie (ADR-075).
 * - Rappels DIFFÉRENTIELS : détection des mois clôturés (profondeur paramétrable) dont les données
 *   ont changé depuis la référence ; recalcul avec les règles en vigueur pour le mois d'origine ;
 *   le gestionnaire inclut ou écarte ; les rappels inclus s'ajoutent au calcul de la période.
 * - Bulletins RECTIFICATIFS et ANNULATIONS : demandés par le préparateur, décidés par une autre
 *   personne (valideur) ; cumuls de l'année corrigés ; écart de net régularisé sur la paie suivante.
 * - RÉOUVERTURE d'une période : même double validation, tant qu'aucun fichier n'est produit,
 *   qu'aucune période ultérieure n'est clôturée et qu'aucune correction ne la vise.
 */
@Injectable()
export class PayrollCorrectionsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly calculator: PayrollCalculator,
  ) {}

  // ---- Paramètres ------------------------------------------------------------------------
  private async retroMonths(tx: TenantTransaction) {
    const row = await tx.payrollSettings.findUnique({
      where: { tenantId: currentTenantActor().tenantId },
    });
    return row?.retroMonths ?? 12;
  }

  settings(): Promise<PayrollSettings> {
    return this.db.run(async (tx) => ({ retroMonths: await this.retroMonths(tx) }));
  }

  updateSettings(input: z.output<typeof updatePayrollSettingsSchema>): Promise<PayrollSettings> {
    const actor = currentTenantActor();
    if (!actor.capabilities.has(RULES)) throw new ForbiddenError();
    return this.db.run(async (tx) => {
      await tx.payrollSettings.upsert({
        where: { tenantId: actor.tenantId },
        create: {
          tenantId: actor.tenantId,
          retroMonths: input.retroMonths,
          updatedBy: actor.userId,
        },
        update: { retroMonths: input.retroMonths, updatedBy: actor.userId },
      });
      await this.audit(tx, 'payroll.settings_updated', 'payroll_settings', actor.tenantId, input);
      return { retroMonths: input.retroMonths };
    });
  }

  // ---- Briques communes ------------------------------------------------------------------
  private async loadPeriod(tx: TenantTransaction, id: string, permission: string) {
    const row = await tx.payrollPeriod.findUnique({ where: { id }, include: { company: true } });
    if (!row || !companyAllowed(permission, row.company)) throw new ResourceNotFoundError();
    return row;
  }

  private async encrypt(tx: TenantTransaction, value: unknown, context: string) {
    return this.calculator.encrypt(tx, JSON.stringify(value), context);
  }

  private async decrypt<T>(tx: TenantTransaction, value: string, context: string): Promise<T> {
    return JSON.parse(await this.calculator.decrypt(tx, value, context)) as T;
  }

  /** Bulletin qui fait foi pour un contrat et un mois clôturé (le plus récent l'emporte) */
  async reference(
    tx: TenantTransaction,
    employmentId: string,
    origin: { id: string; closedRunId: string | null; closedAt: Date | null },
  ): Promise<Reference> {
    const result = origin.closedRunId
      ? await tx.payrollResult.findUnique({
          where: { runId_employmentId: { runId: origin.closedRunId, employmentId } },
        })
      : null;
    let ref: Reference = {
      payload:
        result?.status === 'OK' && result.payloadEnc
          ? await this.calculator.readPayload(tx, result.id, result.payloadEnc)
          : null,
      at: origin.closedAt ?? new Date(0),
      found: result?.status === 'OK',
    };
    const [retro, correction] = await Promise.all([
      tx.payrollRetro.findFirst({
        where: { employmentId, originPeriodId: origin.id, status: 'POSTED' },
        orderBy: { postedAt: 'desc' },
      }),
      tx.payrollCorrection.findFirst({
        where: { employmentId, originPeriodId: origin.id, status: { in: ['APPROVED', 'SETTLED'] } },
        orderBy: { decidedAt: 'desc' },
      }),
    ]);
    const candidates: { at: Date; load: () => Promise<Reference> }[] = [];
    if (retro?.postedAt && retro.recomputedEnc) {
      const enc = retro.recomputedEnc;
      candidates.push({
        at: retro.postedAt,
        load: async () => ({
          payload: await this.decrypt<ResultPayload>(tx, enc, retroContext(retro.id)),
          at: retro.postedAt!,
          found: true,
        }),
      });
    }
    if (correction?.decidedAt) {
      candidates.push({
        at: correction.decidedAt,
        load: async () => ({
          payload:
            correction.kind === 'RECTIFY' && correction.payloadEnc
              ? await this.decrypt<ResultPayload>(
                  tx,
                  correction.payloadEnc,
                  correctionContext(correction.id),
                )
              : null,
          at: correction.decidedAt!,
          found: true,
        }),
      });
    }
    const latest = candidates.filter((c) => c.at > ref.at).sort((a, b) => +b.at - +a.at)[0];
    if (latest) ref = await latest.load();
    return ref;
  }

  /** Recalcul d'un mois clôturé pour un contrat : règles en vigueur et variables de ce mois */
  async recompute(
    tx: TenantTransaction,
    origin: { id: string; period: string; ruleSetId: string },
    employment: EmploymentRef,
  ): Promise<Computed> {
    const version = await inForceVersion(tx, origin.ruleSetId, origin.period);
    if (!version) return { status: 'ERROR', code: 'NO_RULES_IN_FORCE', subject: origin.period };
    const set = await tx.payrollRuleSet.findUniqueOrThrow({ where: { id: origin.ruleSetId } });
    const content = storedContent(version.content);
    const ctx: RunContext = {
      versionId: version.id,
      revision: version.version,
      content,
      prepared: this.calculator.prepared(version.id, version.version, content),
      currency: set.currency,
      period: origin.period,
      variables: await this.calculator.variables(tx, origin.id, [employment.id]),
    };
    return this.calculator.compute(tx, ctx, employment);
  }

  private async employmentRef(tx: TenantTransaction, id: string): Promise<EmploymentRef> {
    return tx.employment.findUniqueOrThrow({
      where: { id },
      select: { id: true, hireDate: true, seniorityDate: true, terminationDate: true },
    });
  }

  /** Données d'un mois modifiées depuis la référence */
  private async changesSince(
    tx: TenantTransaction,
    employmentId: string,
    period: string,
    at: Date,
  ): Promise<RetroChange[]> {
    const { start, end } = monthBounds(period);
    const after = { OR: [{ createdAt: { gt: at } }, { updatedAt: { gt: at } }] };
    const [profiles, items, leave, employment] = await Promise.all([
      tx.employeePayProfile.count({
        where: { employmentId, validFrom: { lte: day(end) }, ...after },
      }),
      tx.employeePayItem.count({ where: { employmentId, validFrom: { lte: day(end) }, ...after } }),
      tx.leaveRequest.count({
        where: {
          employmentId,
          startDate: { lte: day(end) },
          endDate: { gte: day(start) },
          updatedAt: { gt: at },
        },
      }),
      tx.employment.count({ where: { id: employmentId, updatedAt: { gt: at } } }),
    ]);
    const out: RetroChange[] = [];
    if (profiles) out.push('PAY_PROFILE');
    if (items) out.push('PAY_ITEM');
    if (leave) out.push('LEAVE');
    if (employment) out.push('EMPLOYMENT');
    return out;
  }

  private async persons(tx: TenantTransaction, ids: string[]) {
    const rows = ids.length
      ? await tx.employment.findMany({ where: { id: { in: ids } }, select: employmentSelect() })
      : [];
    return new Map(rows.map((e) => [e.id, e]));
  }

  private person(e: EmploymentRow) {
    const p = toPerson(e);
    return {
      employmentId: p.employmentId,
      employeeId: p.employeeId,
      displayName: p.displayName,
      employeeNumber: p.employeeNumber,
    };
  }

  private async users(tx: TenantTransaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    const rows = wanted.length
      ? await tx.user.findMany({
          where: { id: { in: wanted } },
          select: { id: true, displayName: true },
        })
      : [];
    return (id: string | null) => rows.find((u) => u.id === id)?.displayName ?? null;
  }

  // ---- Rappels -----------------------------------------------------------------------------
  /** Détection des rappels de la période ouverte (mois clôturés de la profondeur paramétrée) */
  detect(periodId: string): Promise<DetectRetrosResult> {
    return this.db.run(
      async (tx) => {
        const period = await this.loadPeriod(tx, periodId, MANAGE);
        if (period.status === 'CLOSED')
          throw periodViolation('PERIOD_CLOSED', 'The payroll period is closed.');
        const months = await this.retroMonths(tx);
        const origins = await tx.payrollPeriod.findMany({
          where: {
            companyId: period.companyId,
            status: 'CLOSED',
            period: { gte: shiftMonth(period.period, -months), lt: period.period },
          },
          include: { company: true },
          orderBy: { period: 'asc' },
        });
        const employments = await tx.employment.findMany({
          where: employmentsInPeriod(period.companyId, period.period).where,
          select: { id: true, hireDate: true, seniorityDate: true, terminationDate: true },
        });
        let examined = 0;
        let detected = 0;
        let changed = false;
        for (const origin of origins) {
          const { start, end } = monthBounds(origin.period);
          const [version, closedRun] = await Promise.all([
            inForceVersion(tx, origin.ruleSetId, origin.period),
            tx.payrollRun.findUnique({ where: { id: origin.closedRunId! } }),
          ]);
          for (const e of employments) {
            if (e.hireDate > day(end) || (e.terminationDate && e.terminationDate < day(start)))
              continue;
            examined += 1;
            const ref = await this.reference(tx, e.id, origin);
            const changes: RetroChange[] = [];
            if (
              version &&
              closedRun &&
              version.id !== closedRun.versionId &&
              (version.publishedAt ?? version.createdAt) > ref.at
            )
              changes.push('RULES');
            if (!ref.found) changes.push('EMPLOYMENT');
            for (const c of await this.changesSince(tx, e.id, origin.period, ref.at))
              if (!changes.includes(c)) changes.push(c);
            const key = {
              periodId_employmentId_originPeriodId: {
                periodId: period.id,
                employmentId: e.id,
                originPeriodId: origin.id,
              },
            };
            const existing = await tx.payrollRetro.findUnique({ where: key });
            if (!changes.length && !existing) continue;
            const computed = await this.recompute(tx, origin, e);
            const id = existing?.id ?? uuidv7();
            if (computed.status === 'ERROR') {
              const data = {
                changes: changes.length ? changes : (existing?.changes ?? []),
                recomputedEnc: null,
                deltaEnc: null,
                errorCode: computed.code,
                detectedAt: new Date(),
                ...(existing?.status === 'INCLUDED' && {
                  status: 'DETECTED' as const,
                  decidedAt: null,
                  decidedBy: null,
                }),
              };
              if (existing) await tx.payrollRetro.update({ where: { id }, data });
              else
                await tx.payrollRetro.create({
                  data: {
                    id,
                    tenantId: period.tenantId,
                    periodId: period.id,
                    employmentId: e.id,
                    originPeriodId: origin.id,
                    ...data,
                  },
                });
              detected += 1;
              changed = true;
              continue;
            }
            const delta = retroDelta(ref.payload, computed.payload);
            if (isZeroDelta(delta)) {
              if (existing) {
                await tx.payrollRetro.delete({ where: { id } });
                changed = true;
              }
              continue;
            }
            const data = {
              changes: changes.length ? changes : (existing?.changes ?? []),
              recomputedEnc: await this.encrypt(tx, computed.payload, retroContext(id)),
              deltaEnc: await this.encrypt(tx, delta, retroContext(id)),
              errorCode: null,
              detectedAt: new Date(),
            };
            if (existing) await tx.payrollRetro.update({ where: { id }, data });
            else
              await tx.payrollRetro.create({
                data: {
                  id,
                  tenantId: period.tenantId,
                  periodId: period.id,
                  employmentId: e.id,
                  originPeriodId: origin.id,
                  ...data,
                },
              });
            detected += 1;
            changed = true;
          }
        }
        if (changed)
          await tx.payrollPeriod.update({
            where: { id: period.id },
            data: { variablesChangedAt: new Date() },
          });
        await this.audit(tx, 'payroll.retros_detected', 'payroll_period', period.id, {
          origins: origins.map((o) => o.period),
          examined,
          detected,
        });
        return { examined, detected, retros: await this.toRetros(tx, period.id) };
      },
      { timeoutMs: 120_000 },
    );
  }

  private async toRetros(tx: TenantTransaction, periodId: string): Promise<PayrollRetro[]> {
    const rows = await tx.payrollRetro.findMany({
      where: { periodId },
      include: { origin: true },
    });
    rows.sort(
      (a, b) =>
        a.origin.period.localeCompare(b.origin.period) ||
        a.employmentId.localeCompare(b.employmentId),
    );
    const [people, user, lastRun] = await Promise.all([
      this.persons(
        tx,
        rows.map((r) => r.employmentId),
      ),
      this.users(
        tx,
        rows.map((r) => r.decidedBy),
      ),
      tx.payrollRun.findFirst({ where: { periodId }, orderBy: { createdAt: 'desc' } }),
    ]);
    const readable = await accessibleAmong(
      tx,
      RESTRICTED,
      [...people.values()].map((e) => e.employee.id),
    );
    const out: PayrollRetro[] = [];
    for (const r of rows) {
      const e = people.get(r.employmentId)!;
      const visible = readable.has(e.employee.id) && r.deltaEnc;
      const delta = visible
        ? await this.decrypt<RetroDelta>(tx, r.deltaEnc!, retroContext(r.id))
        : null;
      out.push({
        id: r.id,
        person: this.person(e),
        origin: r.origin.period,
        status: r.status,
        changes: r.changes as RetroChange[],
        delta: delta ? summary(delta.totals) : null,
        lines: delta
          ? delta.lines.map((l) => ({ code: l.code, label: l.label, employee: l.employee }))
          : null,
        error: r.errorCode,
        applied: !!lastRun && r.appliedRunId === lastRun.id,
        detectedAt: r.detectedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: user(r.decidedBy),
        comment: r.comment,
      });
    }
    return out;
  }

  retros(periodId: string): Promise<PayrollRetro[]> {
    return this.db.run(async (tx) => {
      await this.loadPeriod(tx, periodId, MANAGE);
      return this.toRetros(tx, periodId);
    });
  }

  decideRetro(id: string, input: z.output<typeof decideRetroSchema>): Promise<PayrollRetro[]> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const retro = await tx.payrollRetro.findUnique({ where: { id } });
      if (!retro) throw new ResourceNotFoundError();
      const period = await this.loadPeriod(tx, retro.periodId, MANAGE);
      if (period.status === 'CLOSED' || retro.status === 'POSTED')
        throw periodViolation('RETRO_LOCKED', 'This back pay was already paid.', 409);
      const employment = await tx.employment.findUniqueOrThrow({
        where: { id: retro.employmentId },
      });
      if (
        !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
      )
        throw new ResourceNotFoundError();
      await assertNotOwnPayroll(tx, employment.employeeId);
      if (input.include && retro.errorCode)
        throw periodViolation(
          'CORRECTION_FAILED',
          `The month could not be recalculated (${retro.errorCode}).`,
        );
      await tx.payrollRetro.update({
        where: { id },
        data: {
          status: input.include ? 'INCLUDED' : 'EXCLUDED',
          decidedAt: new Date(),
          decidedBy: actor.userId,
          comment: input.comment,
        },
      });
      await tx.payrollPeriod.update({
        where: { id: period.id },
        data: { variablesChangedAt: new Date(), updatedBy: actor.userId },
      });
      await this.audit(tx, 'payroll.retro_decided', 'payroll_period', period.id, {
        retroId: id,
        employmentId: retro.employmentId,
        include: input.include,
      });
      return this.toRetros(tx, period.id);
    });
  }

  /**
   * Calcul d'une période (lancé par le traitement par lots, même transaction que le bulletin) :
   * rappels inclus recalculés à jour et ajoutés ; écarts de net des corrections approuvées.
   */
  async applyAdjustments(
    tx: TenantTransaction,
    period: { id: string; period: string; companyId: string },
    runId: string,
    employment: EmploymentRef,
    payload: ResultPayload,
  ): Promise<Computed> {
    let out: ResultPayload = {
      ...payload,
      lines: [...payload.lines],
      totals: { ...payload.totals },
    };
    const retros = await tx.payrollRetro.findMany({
      where: { periodId: period.id, employmentId: employment.id, status: 'INCLUDED' },
      include: { origin: true },
    });
    retros.sort((a, b) => a.origin.period.localeCompare(b.origin.period));
    for (const r of retros) {
      const computed = await this.recompute(tx, r.origin, employment);
      if (computed.status === 'ERROR')
        return { status: 'ERROR', code: computed.code, subject: `retro:${r.origin.period}` };
      const ref = await this.reference(tx, employment.id, r.origin);
      const delta = retroDelta(ref.payload, computed.payload);
      await tx.payrollRetro.update({
        where: { id: r.id },
        data: {
          recomputedEnc: await this.encrypt(tx, computed.payload, retroContext(r.id)),
          deltaEnc: await this.encrypt(tx, delta, retroContext(r.id)),
          appliedRunId: runId,
        },
      });
      out = {
        ...out,
        lines: [...out.lines, ...(retroLines(delta, r.origin.period) as ResultPayload['lines'])],
        totals: addTotals(out.totals, delta.totals) as ResultPayload['totals'],
      };
    }
    const corrections = await tx.payrollCorrection.findMany({
      where: {
        employmentId: employment.id,
        status: 'APPROVED',
        OR: [{ settlementPeriodId: null }, { settlementPeriodId: period.id }],
        origin: { companyId: period.companyId, period: { lt: period.period } },
      },
      include: { origin: true },
    });
    for (const c of corrections) {
      const delta = await this.decrypt<CorrectionDelta>(tx, c.deltaEnc, correctionContext(c.id));
      const net = delta.totals['NET_PAY'] ?? '0.00';
      if (toUnits(net) !== 0n) {
        out = {
          ...out,
          lines: [
            ...out.lines,
            netAdjustmentLine(net, c.origin.period, c.kind) as ResultPayload['lines'][number],
          ],
          totals: addTotals(out.totals, {
            NET_PAY: net,
            DEDUCTIONS: fromUnits(-toUnits(net)),
          }) as ResultPayload['totals'],
        };
      }
      await tx.payrollCorrection.update({
        where: { id: c.id },
        data: { settlementPeriodId: period.id, appliedRunId: runId },
      });
    }
    return { status: 'OK', payload: out };
  }

  /** Avant la clôture : rappels décidés et intégrés au calcul retenu */
  async assertReadyToClose(tx: TenantTransaction, periodId: string, runId: string) {
    const [pending, staleRetros, staleCorrections] = await Promise.all([
      tx.payrollRetro.count({ where: { periodId, status: 'DETECTED' } }),
      tx.payrollRetro.count({
        where: {
          periodId,
          status: 'INCLUDED',
          OR: [{ appliedRunId: null }, { appliedRunId: { not: runId } }],
        },
      }),
      tx.payrollCorrection.count({
        where: {
          settlementPeriodId: periodId,
          status: 'APPROVED',
          OR: [{ appliedRunId: null }, { appliedRunId: { not: runId } }],
        },
      }),
    ]);
    if (pending)
      throw periodViolation(
        'RETRO_PENDING',
        `${pending} detected back pay item(s) await a decision (include or set aside).`,
      );
    if (staleRetros || staleCorrections)
      throw periodViolation('RUN_STALE', 'Back pay changed since the calculation: run it again.');
  }

  /** À la clôture : rappels payés (nouvelle référence), corrections régularisées */
  async postOnClose(tx: TenantTransaction, periodId: string) {
    const now = new Date();
    await tx.payrollRetro.updateMany({
      where: { periodId, status: 'INCLUDED' },
      data: { status: 'POSTED', postedAt: now },
    });
    await tx.payrollCorrection.updateMany({
      where: { settlementPeriodId: periodId, status: 'APPROVED' },
      data: { status: 'SETTLED', settledAt: now },
    });
  }

  // ---- Cumuls annuels --------------------------------------------------------------------------
  private async adjustCumulative(
    tx: TenantTransaction,
    employmentId: string,
    year: number,
    totals: Record<string, string>,
    components: Record<string, { employee: string; employer: string }>,
    removePeriod?: string,
  ) {
    const existing = await tx.payrollCumulative.findUnique({
      where: { employmentId_year: { employmentId, year } },
    });
    const current: CumulativePayload = existing
      ? await this.decrypt(tx, existing.payloadEnc, cumulativeContext(existing.id))
      : { periods: [], totals: {}, components: {} };
    if (removePeriod) current.periods = current.periods.filter((p) => p !== removePeriod);
    for (const [k, v] of Object.entries(totals))
      current.totals[k] = addAmounts(current.totals[k], v);
    for (const [code, v] of Object.entries(components)) {
      const prev = current.components[code] ?? { employee: '0.00', employer: '0.00' };
      current.components[code] = {
        employee: addAmounts(prev.employee, v.employee),
        employer: addAmounts(prev.employer, v.employer),
      };
    }
    const id = existing?.id ?? uuidv7();
    const payloadEnc = await this.encrypt(tx, current, cumulativeContext(id));
    if (existing) await tx.payrollCumulative.update({ where: { id }, data: { payloadEnc } });
    else
      await tx.payrollCumulative.create({
        data: { id, tenantId: currentTenantActor().tenantId, employmentId, year, payloadEnc },
      });
  }

  // ---- Bulletins rectificatifs et annulations ------------------------------------------------
  requestCorrection(
    originPeriodId: string,
    input: z.output<typeof requestCorrectionSchema>,
  ): Promise<PayrollCorrection> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const origin = await this.loadPeriod(tx, originPeriodId, MANAGE);
      if (origin.status !== 'CLOSED')
        throw periodViolation('PERIOD_NOT_CLOSED', 'Only a closed month can be corrected.');
      const employment = await tx.employment.findUnique({ where: { id: input.employmentId } });
      if (!employment || employment.companyId !== origin.companyId)
        throw new ResourceNotFoundError();
      if (
        !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
      )
        throw new ResourceNotFoundError();
      await assertNotOwnPayroll(tx, employment.employeeId);
      const ref = await this.reference(tx, employment.id, origin);
      if (!ref.found || (input.kind === 'CANCEL' && !ref.payload))
        throw periodViolation('NO_PAYSLIP', 'This employee has no payslip for this month.');
      let after: ResultPayload | null = null;
      if (input.kind === 'RECTIFY') {
        const computed = await this.recompute(
          tx,
          origin,
          await this.employmentRef(tx, employment.id),
        );
        if (computed.status === 'ERROR')
          throw periodViolation(
            'CORRECTION_FAILED',
            `The month could not be recalculated (${computed.code}).`,
          );
        after = computed.payload;
      }
      const id = uuidv7();
      const delta = this.correctionDelta(ref.payload, after);
      try {
        await tx.payrollCorrection.create({
          data: {
            id,
            tenantId: actor.tenantId,
            originPeriodId: origin.id,
            employmentId: employment.id,
            kind: input.kind,
            reason: input.reason,
            payloadEnc: after ? await this.encrypt(tx, after, correctionContext(id)) : null,
            deltaEnc: await this.encrypt(tx, delta, correctionContext(id)),
            referenceAt: ref.at,
            requestedBy: actor.userId,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw periodViolation(
            'CORRECTION_PENDING',
            'A correction of this payslip already awaits a decision.',
            409,
          );
        throw error;
      }
      await this.audit(tx, 'payroll.correction_requested', 'payroll_period', origin.id, {
        correctionId: id,
        employmentId: employment.id,
        kind: input.kind,
      });
      return (await this.toCorrections(tx, { id }))[0]!;
    });
  }

  /** Écarts complets (rubriques d'information comprises, pour les cumuls) */
  private correctionDelta(
    before: ResultPayload | null,
    after: ResultPayload | null,
  ): CorrectionDelta {
    const totals: Record<string, string> = {};
    for (const k of new Set([
      ...Object.keys(before?.totals ?? {}),
      ...Object.keys(after?.totals ?? {}),
    ]))
      totals[k] = subtractAmounts(
        (after?.totals as Record<string, string> | undefined)?.[k],
        (before?.totals as Record<string, string> | undefined)?.[k],
      );
    const components: CorrectionDelta['components'] = {};
    const a = new Map((before?.lines ?? []).map((l) => [l.code, l]));
    const b = new Map((after?.lines ?? []).map((l) => [l.code, l]));
    for (const code of new Set([...a.keys(), ...b.keys()]))
      components[code] = {
        employee: subtractAmounts(b.get(code)?.employeeAmount, a.get(code)?.employeeAmount),
        employer: subtractAmounts(b.get(code)?.employerAmount, a.get(code)?.employerAmount),
      };
    return { totals, components, before: before?.totals ?? null, after: after?.totals ?? null };
  }

  decideCorrection(
    id: string,
    input: z.output<typeof decideCorrectionSchema>,
  ): Promise<PayrollCorrection> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await tx.payrollCorrection.findUnique({ where: { id } });
      if (!c) throw new ResourceNotFoundError();
      const origin = await this.loadPeriod(tx, c.originPeriodId, CLOSE);
      if (c.status !== 'PENDING')
        throw periodViolation(
          'CORRECTION_NOT_PENDING',
          'This correction was already decided.',
          409,
        );
      if (c.requestedBy === actor.userId)
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'A correction is decided by someone other than the person who requested it.',
        );
      const employment = await tx.employment.findUniqueOrThrow({ where: { id: c.employmentId } });
      await assertNotOwnPayroll(tx, employment.employeeId);
      if (input.decision === 'APPROVE') {
        const ref = await this.reference(tx, c.employmentId, origin);
        if (ref.at > c.referenceAt)
          throw periodViolation(
            'CORRECTION_STALE',
            'The payslip changed since the request (back pay or another correction): request it again.',
            409,
          );
        const delta = await this.decrypt<CorrectionDelta>(tx, c.deltaEnc, correctionContext(c.id));
        await this.adjustCumulative(
          tx,
          c.employmentId,
          Number(origin.period.slice(0, 4)),
          delta.totals,
          delta.components,
        );
      }
      await tx.payrollCorrection.update({
        where: { id },
        data: {
          status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: actor.userId,
          decisionComment: input.comment,
        },
      });
      if (input.decision === 'APPROVE')
        // Les calculs des périodes ouvertes suivantes doivent reprendre la régularisation
        await tx.payrollPeriod.updateMany({
          where: { companyId: origin.companyId, status: 'OPEN', period: { gt: origin.period } },
          data: { variablesChangedAt: new Date() },
        });
      await this.audit(tx, 'payroll.correction_decided', 'payroll_period', origin.id, {
        correctionId: id,
        decision: input.decision,
      });
      return (await this.toCorrections(tx, { id }))[0]!;
    });
  }

  private async toCorrections(
    tx: TenantTransaction,
    where: Prisma.PayrollCorrectionWhereInput,
  ): Promise<PayrollCorrection[]> {
    const actor = currentTenantActor();
    const rows = await tx.payrollCorrection.findMany({
      where,
      include: { origin: { include: { company: true } }, settlementPeriod: true },
      orderBy: { requestedAt: 'desc' },
      take: 300,
    });
    const visible = rows.filter(
      (r) => companyAllowed(MANAGE, r.origin.company) || companyAllowed(CLOSE, r.origin.company),
    );
    const [people, user] = await Promise.all([
      this.persons(
        tx,
        visible.map((r) => r.employmentId),
      ),
      this.users(
        tx,
        visible.flatMap((r) => [r.requestedBy, r.decidedBy]),
      ),
    ]);
    const readable = await accessibleAmong(
      tx,
      RESTRICTED,
      [...people.values()].map((e) => e.employee.id),
    );
    const out: PayrollCorrection[] = [];
    for (const r of visible) {
      const e = people.get(r.employmentId)!;
      const delta = readable.has(e.employee.id)
        ? await this.decrypt<CorrectionDelta>(tx, r.deltaEnc, correctionContext(r.id))
        : null;
      out.push({
        id: r.id,
        person: this.person(e),
        origin: r.origin.period,
        companyCode: r.origin.company.code,
        kind: r.kind,
        status: r.status,
        reason: r.reason,
        before: delta ? summary(delta.before) : null,
        after: delta ? summary(delta.after) : null,
        netDelta: delta ? (delta.totals['NET_PAY'] ?? '0.00') : null,
        requestedBy: user(r.requestedBy) ?? '',
        requestedAt: r.requestedAt.toISOString(),
        decidedBy: user(r.decidedBy),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decisionComment: r.decisionComment,
        settlementPeriod: r.settlementPeriod?.period ?? null,
        canDecide:
          r.status === 'PENDING' &&
          r.requestedBy !== actor.userId &&
          companyAllowed(CLOSE, r.origin.company),
      });
    }
    return out;
  }

  corrections(q: { status?: string | undefined; periodId?: string | undefined }) {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(MANAGE) && !caps.has(CLOSE)) throw new ForbiddenError();
    return this.db.run((tx) =>
      this.toCorrections(tx, {
        ...(q.status && { status: q.status as PayrollCorrection['status'] }),
        ...(q.periodId && { originPeriodId: q.periodId }),
      }),
    );
  }

  /** Bulletin rectifié (charge utile) pour l'édition du PDF : contrôle d'accès compris */
  async correctedPayload(tx: TenantTransaction, id: string, own: boolean) {
    const c = await tx.payrollCorrection.findUnique({
      where: { id },
      include: { origin: { include: { company: true } } },
    });
    if (!c || c.kind !== 'RECTIFY' || !c.payloadEnc) throw new ResourceNotFoundError();
    const employment = await tx.employment.findUniqueOrThrow({ where: { id: c.employmentId } });
    if (own) {
      if (!['APPROVED', 'SETTLED'].includes(c.status)) throw new ResourceNotFoundError();
    } else if (
      !(companyAllowed(MANAGE, c.origin.company) || companyAllowed(CLOSE, c.origin.company)) ||
      !(await accessibleAmong(tx, RESTRICTED, [employment.employeeId])).has(employment.employeeId)
    )
      throw new ResourceNotFoundError();
    return {
      correction: c,
      payload: await this.decrypt<ResultPayload>(tx, c.payloadEnc, correctionContext(c.id)),
    };
  }

  // ---- Réouverture -----------------------------------------------------------------------------
  private async blockers(tx: TenantTransaction, period: PeriodRow) {
    const [exports, later, corrections] = await Promise.all([
      tx.payrollExport.count({ where: { periodId: period.id } }),
      tx.payrollPeriod.count({
        where: { companyId: period.companyId, status: 'CLOSED', period: { gt: period.period } },
      }),
      tx.payrollCorrection.count({
        where: { originPeriodId: period.id, status: { in: ['PENDING', 'APPROVED', 'SETTLED'] } },
      }),
    ]);
    const out: (typeof REOPEN_BLOCKERS)[number][] = [];
    if (exports) out.push('EXPORTS');
    if (later) out.push('LATER_CLOSED');
    if (corrections) out.push('CORRECTIONS');
    return out;
  }

  requestReopening(periodId: string, reason: string): Promise<PayrollReopening> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const period = await this.loadPeriod(tx, periodId, MANAGE);
      if (period.status !== 'CLOSED')
        throw periodViolation('PERIOD_NOT_CLOSED', 'The payroll period is not closed.');
      const blockers = await this.blockers(tx, period);
      if (blockers.length)
        throw periodViolation(
          'REOPEN_BLOCKED',
          `The period cannot be reopened: ${blockers.join(', ')}.`,
        );
      const id = uuidv7();
      try {
        await tx.payrollReopening.create({
          data: { id, tenantId: actor.tenantId, periodId, reason, requestedBy: actor.userId },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw periodViolation(
            'REOPEN_PENDING',
            'A reopening request already awaits a decision.',
            409,
          );
        throw error;
      }
      await this.audit(tx, 'payroll.reopening_requested', 'payroll_period', periodId, { reason });
      return (await this.toReopenings(tx, { id }))[0]!;
    });
  }

  decideReopening(
    id: string,
    input: z.output<typeof decideReopeningSchema>,
  ): Promise<PayrollReopening> {
    const actor = currentTenantActor();
    return this.db.run(
      async (tx) => {
        const r = await tx.payrollReopening.findUnique({ where: { id } });
        if (!r) throw new ResourceNotFoundError();
        // Une décision à la fois sur la période
        await tx.$queryRaw`SELECT id FROM payroll_periods WHERE id = ${r.periodId}::uuid FOR UPDATE`;
        const period = await this.loadPeriod(tx, r.periodId, CLOSE);
        if (r.status !== 'PENDING')
          throw periodViolation('REOPEN_NOT_PENDING', 'This request was already decided.', 409);
        if (r.requestedBy === actor.userId)
          throw new DomainError(
            ErrorCode.SOD_VIOLATION,
            403,
            'A reopening is decided by someone other than the person who requested it.',
          );
        if (input.decision === 'APPROVE') {
          const blockers = await this.blockers(tx, period);
          if (blockers.length)
            throw periodViolation(
              'REOPEN_BLOCKED',
              `The period cannot be reopened: ${blockers.join(', ')}.`,
            );
        }
        await tx.payrollReopening.update({
          where: { id },
          data: {
            status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            decidedAt: new Date(),
            decidedBy: actor.userId,
            decisionComment: input.comment,
          },
        });
        if (input.decision === 'APPROVE') await this.reopen(tx, period);
        await this.audit(tx, 'payroll.reopening_decided', 'payroll_period', period.id, {
          reopeningId: id,
          decision: input.decision,
        });
        return (await this.toReopenings(tx, { id }))[0]!;
      },
      { timeoutMs: 120_000 },
    );
  }

  /** Réouverture : cumuls de la période retirés, rappels et régularisations remis en cours */
  private async reopen(tx: TenantTransaction, period: PeriodRow) {
    if (period.closedRunId) {
      const results = await tx.payrollResult.findMany({
        where: { runId: period.closedRunId, status: 'OK' },
      });
      const negate = (v: string) => fromUnits(-toUnits(v));
      for (const result of results) {
        const payload = await this.calculator.readPayload(tx, result.id, result.payloadEnc!);
        const components: Record<string, { employee: string; employer: string }> = {};
        for (const line of payload.lines) {
          const prev = components[line.code] ?? { employee: '0.00', employer: '0.00' };
          components[line.code] = {
            employee: addAmounts(prev.employee, negate(line.employeeAmount)),
            employer: addAmounts(prev.employer, negate(line.employerAmount)),
          };
        }
        await this.adjustCumulative(
          tx,
          result.employmentId,
          Number(period.period.slice(0, 4)),
          Object.fromEntries(
            Object.entries(payload.totals as Record<string, string>).map(([k, v]) => [
              k,
              negate(v),
            ]),
          ),
          components,
          period.period,
        );
      }
    }
    await tx.payrollPeriod.update({
      where: { id: period.id },
      data: {
        status: 'OPEN',
        closedAt: null,
        closedBy: null,
        closedRunId: null,
        payslipSnapshot: Prisma.DbNull,
        variablesChangedAt: new Date(),
        updatedBy: currentTenantActor().userId,
      },
    });
    await tx.payrollRetro.updateMany({
      where: { periodId: period.id, status: 'POSTED' },
      data: { status: 'INCLUDED', postedAt: null },
    });
    await tx.payrollCorrection.updateMany({
      where: { settlementPeriodId: period.id, status: 'SETTLED' },
      data: { status: 'APPROVED', settledAt: null },
    });
    // Rappels en cours d'autres périodes calculés sur l'ancienne clôture : à redétecter
    await tx.payrollRetro.deleteMany({
      where: { originPeriodId: period.id, status: { not: 'POSTED' } },
    });
  }

  private async toReopenings(
    tx: TenantTransaction,
    where: Prisma.PayrollReopeningWhereInput,
  ): Promise<PayrollReopening[]> {
    const actor = currentTenantActor();
    const rows = await tx.payrollReopening.findMany({
      where,
      include: { period: { include: { company: true } } },
      orderBy: { requestedAt: 'desc' },
      take: 200,
    });
    const visible = rows.filter(
      (r) => companyAllowed(MANAGE, r.period.company) || companyAllowed(CLOSE, r.period.company),
    );
    const user = await this.users(
      tx,
      visible.flatMap((r) => [r.requestedBy, r.decidedBy]),
    );
    const out: PayrollReopening[] = [];
    for (const r of visible)
      out.push({
        id: r.id,
        periodId: r.periodId,
        period: r.period.period,
        companyCode: r.period.company.code,
        status: r.status,
        reason: r.reason,
        requestedBy: user(r.requestedBy) ?? '',
        requestedAt: r.requestedAt.toISOString(),
        decidedBy: user(r.decidedBy),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decisionComment: r.decisionComment,
        blockers:
          r.status === 'PENDING' && r.period.status === 'CLOSED'
            ? await this.blockers(tx, r.period)
            : [],
        canDecide:
          r.status === 'PENDING' &&
          r.requestedBy !== actor.userId &&
          companyAllowed(CLOSE, r.period.company),
      });
    return out;
  }

  reopenings(q: { status?: string | undefined; periodId?: string | undefined }) {
    const caps = currentTenantActor().capabilities;
    if (!caps.has(MANAGE) && !caps.has(CLOSE)) throw new ForbiddenError();
    return this.db.run((tx) =>
      this.toReopenings(tx, {
        ...(q.status && { status: q.status as PayrollReopening['status'] }),
        ...(q.periodId && { periodId: q.periodId }),
      }),
    );
  }

  // ---- Commun ----------------------------------------------------------------------------------
  private audit(
    tx: TenantTransaction,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
  ) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType,
      entityId,
      after,
    });
  }
}
