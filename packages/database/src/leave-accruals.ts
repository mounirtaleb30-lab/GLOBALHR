import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { recordSystemAuditTx } from './system-audit.js';
import { type TenantTransaction, runInTenantContext } from './tenant-context.js';

/**
 * Acquisition automatique des droits à congé et clôture annuelle (T5-10, ADR-059).
 *
 * Partagé par le worker (passage périodique) et l'API (calcul à la demande des RH). Toutes
 * les écritures passent par le grand livre (ajout seul, solde tenu par le trigger) et sont
 * IDEMPOTENTES :
 * - acquisition : une écriture par solde et par mois (ou par année) couvert, garantie par
 *   l'index unique `ux_leave_ledger_accrual` ; un mois déjà crédité ne l'est jamais deux fois,
 *   même si la règle change ensuite (pas de rétroactivité) ;
 * - clôture et expiration : montants recalculés à chaque passage à partir de l'état du grand
 *   livre (un second passage ne trouve plus rien à reporter) ; passages d'un même tenant
 *   sérialisés par un verrou consultatif.
 * Les quantités sont manipulées en DEMI-JOURNÉES entières ; l'acquisition mensuelle arrondit le
 * CUMUL à la demi-journée inférieure, de sorte que le total annuel est exact (ex. 18 j / an =
 * 1,5 j par mois ; 25 j / an = 2 / 2 / 2,5 / 2 …).
 */

// ---------------------------------------------------------------------------
// Dates (jours civils UTC, chaînes ISO AAAA-MM-JJ)
// ---------------------------------------------------------------------------
const DAY_MS = 86_400_000;
const toTime = (iso: string) => Date.parse(`${iso}T00:00:00.000Z`);
const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);
export const isoOf = (d: Date) => d.toISOString().slice(0, 10);
const daysBetween = (fromIso: string, toIsoExclusive: string) =>
  Math.max(0, Math.round((toTime(toIsoExclusive) - toTime(fromIso)) / DAY_MS));
const maxIso = (...values: string[]) => values.reduce((a, b) => (a > b ? a : b));
const minIso = (...values: string[]) => values.reduce((a, b) => (a < b ? a : b));
const pad = (n: number) => String(n).padStart(2, '0');
const monthStart = (year: number, month: number) => `${year}-${pad(month)}-01`;
/** Premier jour du mois suivant (borne exclue du mois) */
const nextMonthStart = (year: number, month: number) =>
  month === 12 ? `${year + 1}-01-01` : monthStart(year, month + 1);
const lastDayOfMonth = (year: number, month: number) =>
  toIso(toTime(nextMonthStart(year, month)) - DAY_MS);

/** Années révolues entre deux dates (anniversaire du 29/02 au 28/02 les années non bissextiles) */
export function completedYears(fromIso: string, atIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number) as [number, number, number];
  const [ay, am, ad] = atIso.split('-').map(Number) as [number, number, number];
  const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const anniversaryDay = fm === 2 && fd === 29 && !leap(ay) ? 28 : fd;
  let years = ay - fy;
  if (am < fm || (am === fm && ad < anniversaryDay)) years--;
  return Math.max(0, years);
}

// ---------------------------------------------------------------------------
// Règles et calculs purs
// ---------------------------------------------------------------------------
export interface AccrualPolicy {
  method: 'MONTHLY' | 'ANNUAL';
  /** Droit annuel en demi-journées */
  annualHalves: number;
  accrualFrom: string;
  seniority: { stepYears: number; stepHalves: number; maxHalves: number } | null;
}

export interface EmploymentSpan {
  hireDate: string;
  seniorityDate: string;
  /** Premier jour hors emploi (null : en cours) */
  terminationDate: string | null;
}

export interface PlannedAccrual {
  /** Période couverte (1er du mois, ou 1er janvier pour l'acquisition annuelle) */
  period: string;
  effectiveDate: string;
  halves: number;
}

/** Bonus d'ancienneté (demi-journées) à une date */
export function seniorityHalves(policy: AccrualPolicy, span: EmploymentSpan, atIso: string) {
  if (!policy.seniority) return 0;
  const steps = Math.floor(completedYears(span.seniorityDate, atIso) / policy.seniority.stepYears);
  return Math.min(policy.seniority.maxHalves, steps * policy.seniority.stepHalves);
}

/**
 * Acquisitions dues pour une année, jusqu'à `today` exclu : mois TERMINÉS (mensuel) au prorata
 * des jours d'emploi du mois, ou droit de l'année au prorata de la période d'emploi connue
 * (annuel, crédité dès le premier jour). Les mois sans emploi ne produisent rien.
 */
export function planAccruals(
  policy: AccrualPolicy,
  span: EmploymentSpan,
  year: number,
  today: string,
): PlannedAccrual[] {
  const start = maxIso(`${year}-01-01`, policy.accrualFrom, span.hireDate);
  const end = minIso(`${year + 1}-01-01`, span.terminationDate ?? '9999-12-31');
  if (start >= end) return [];
  if (policy.method === 'ANNUAL') {
    if (today < start) return [];
    const total = policy.annualHalves + seniorityHalves(policy, span, start);
    const yearDays = daysBetween(`${year}-01-01`, `${year + 1}-01-01`);
    const halves = Math.floor((total * daysBetween(start, end)) / yearDays + 1e-9);
    return halves > 0 ? [{ period: `${year}-01-01`, effectiveDate: start, halves }] : [];
  }
  const plan: PlannedAccrual[] = [];
  let cumulative = 0;
  let posted = 0;
  for (let month = 1; month <= 12; month++) {
    const from = monthStart(year, month);
    const to = nextMonthStart(year, month);
    // Mois crédité une fois terminé (le lendemain de son dernier jour)
    if (today < to) break;
    const worked = daysBetween(maxIso(from, start), minIso(to, end));
    if (worked === 0) continue;
    const effectiveDate = lastDayOfMonth(year, month);
    const total = policy.annualHalves + seniorityHalves(policy, span, effectiveDate);
    cumulative += (total * worked) / daysBetween(from, to) / 12;
    const target = Math.floor(cumulative + 1e-9);
    if (target > posted) {
      plan.push({ period: from, effectiveDate, halves: target - posted });
      posted = target;
    }
  }
  return plan;
}

export interface ClosingInput {
  /** Disponible de l'année close (solde − demandes en attente), demi-journées */
  availableHalves: number;
  /** Déjà reporté sur l'année suivante par un passage précédent */
  carriedInHalves: number;
  carryOverMaxHalves: number;
}

/** Clôture : report plafonné, expiration du surplus ; un solde négatif est reporté en dette */
export function planClosing(input: ClosingInput): { carry: number; expire: number } {
  if (input.availableHalves < 0) return { carry: input.availableHalves, expire: 0 };
  if (input.availableHalves === 0) return { carry: 0, expire: 0 };
  const room = Math.max(0, input.carryOverMaxHalves - Math.max(0, input.carriedInHalves));
  const carry = Math.min(input.availableHalves, room);
  return { carry, expire: input.availableHalves - carry };
}

export interface CarryExpiryInput {
  carriedInHalves: number;
  /** Jours pris (nets des restitutions) et demandés jusqu'à l'échéance */
  consumedHalves: number;
  alreadyExpiredHalves: number;
  availableHalves: number;
}

/** Expiration des jours reportés non pris à l'échéance (pris en premier : FIFO) */
export function planCarryExpiry(input: CarryExpiryInput): number {
  const remaining =
    input.carriedInHalves - Math.max(0, input.consumedHalves) - input.alreadyExpiredHalves;
  return Math.max(0, Math.min(remaining, input.availableHalves));
}

// ---------------------------------------------------------------------------
// Exécution (transaction tenant)
// ---------------------------------------------------------------------------
export interface AccrualRunSummary {
  entries: number;
  accruedDays: number;
  carriedDays: number;
  expiredDays: number;
}

const toHalves = (value: Prisma.Decimal | number | null | undefined) =>
  Math.round(Number(value ?? 0) * 2);
const dateOf = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface PolicyType {
  id: string;
  code: string;
  countryCode: string | null;
  policy: AccrualPolicy;
  carryOverMaxHalves: number;
  carryOverExpiryMonths: number | null;
}

/** État d'un solde tenu à jour pendant le passage (préchargé, puis mis à jour à chaque écriture) */
interface BalanceState {
  id: string;
  balanceHalves: number;
  pendingHalves: number;
  /** Périodes déjà créditées automatiquement */
  accrued: Set<string>;
  /** Reports automatiques reçus ou émis, par période (signés) */
  carry: Map<string, number>;
  /** Expirations automatiques, par période (positives) */
  expired: Map<string, number>;
}

const keyOf = (employmentId: string, typeId: string, year: number) =>
  `${employmentId}|${typeId}|${year}`;

/**
 * Passage complet pour un tenant : acquisitions de l'année précédente (mois non encore
 * crédités) et de l'année en cours, clôture de l'année précédente, expiration des reports.
 * « Aujourd'hui » = date du serveur de base de données. Les soldes, écritures automatiques et
 * demandes en attente sont préchargés : seules les écritures dues coûtent une requête.
 */
export async function runLeaveAccrualsTx(
  tx: TenantTransaction,
  tenantId: string,
  options: { today?: string } = {},
): Promise<AccrualRunSummary> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ghr.leave_accruals'), hashtext(${tenantId}))`;
  const today =
    options.today ?? isoOf((await tx.$queryRaw<[{ d: Date }]>`SELECT current_date AS d`)[0].d);
  const year = Number(today.slice(0, 4));
  const summary: AccrualRunSummary = { entries: 0, accruedDays: 0, carriedDays: 0, expiredDays: 0 };

  const types: PolicyType[] = (
    await tx.leaveType.findMany({
      where: { isActive: true, tracksBalance: true, accrualMethod: { not: 'NONE' } },
    })
  ).map((t) => ({
    id: t.id,
    code: t.code,
    countryCode: t.countryCode,
    policy: {
      method: t.accrualMethod as 'MONTHLY' | 'ANNUAL',
      annualHalves: toHalves(t.annualEntitlement),
      accrualFrom: isoOf(t.accrualFrom!),
      seniority:
        t.seniorityStepYears && t.seniorityStepDays && t.seniorityMaxDays
          ? {
              stepYears: t.seniorityStepYears,
              stepHalves: toHalves(t.seniorityStepDays),
              maxHalves: toHalves(t.seniorityMaxDays),
            }
          : null,
    },
    carryOverMaxHalves: toHalves(t.carryOverMaxDays),
    carryOverExpiryMonths: t.carryOverExpiryMonths,
  }));
  if (types.length === 0) return summary;

  const employments = await tx.employment.findMany({
    where: {
      hireDate: { lte: dateOf(today) },
      OR: [{ terminationDate: null }, { terminationDate: { gt: dateOf(`${year - 1}-01-01`) } }],
    },
    select: {
      id: true,
      hireDate: true,
      seniorityDate: true,
      terminationDate: true,
      company: { select: { countryCode: true } },
    },
  });
  if (employments.length === 0) return summary;

  // Préchargement : soldes des deux années, écritures automatiques, demandes en attente
  const states = new Map<string, BalanceState>();
  const rows = await tx.leaveBalance.findMany({
    where: {
      leaveTypeId: { in: types.map((t) => t.id) },
      periodStart: { in: [dateOf(`${year - 1}-01-01`), dateOf(`${year}-01-01`)] },
    },
    select: {
      id: true,
      employmentId: true,
      leaveTypeId: true,
      periodStart: true,
      balance: true,
      entries: {
        where: { accrualPeriod: { not: null } },
        select: { entryType: true, accrualPeriod: true, quantity: true },
      },
    },
  });
  const pending = new Map(
    (
      await tx.leaveRequest.groupBy({
        by: ['balanceId'],
        where: { balanceId: { in: rows.map((r) => r.id) }, status: 'PENDING_APPROVAL' },
        _sum: { quantity: true },
      })
    ).map((p) => [p.balanceId, toHalves(p._sum.quantity)]),
  );
  for (const r of rows) {
    const state: BalanceState = {
      id: r.id,
      balanceHalves: toHalves(r.balance),
      pendingHalves: pending.get(r.id) ?? 0,
      accrued: new Set(),
      carry: new Map(),
      expired: new Map(),
    };
    for (const e of r.entries) {
      const period = isoOf(e.accrualPeriod!);
      const halves = toHalves(e.quantity);
      if (e.entryType === 'ACCRUAL') state.accrued.add(period);
      if (e.entryType === 'CARRY_OVER')
        state.carry.set(period, (state.carry.get(period) ?? 0) + halves);
      if (e.entryType === 'EXPIRY') {
        state.expired.set(period, (state.expired.get(period) ?? 0) - halves);
      }
    }
    states.set(
      keyOf(r.employmentId, r.leaveTypeId, Number(isoOf(r.periodStart).slice(0, 4))),
      state,
    );
  }

  const stateFor = async (employmentId: string, typeId: string, y: number) => {
    const key = keyOf(employmentId, typeId, y);
    const known = states.get(key);
    if (known) return known;
    const created = await tx.leaveBalance.upsert({
      where: {
        tenantId_employmentId_leaveTypeId_periodStart: {
          tenantId,
          employmentId,
          leaveTypeId: typeId,
          periodStart: dateOf(`${y}-01-01`),
        },
      },
      create: {
        tenantId,
        employmentId,
        leaveTypeId: typeId,
        periodStart: dateOf(`${y}-01-01`),
        periodEnd: dateOf(`${y + 1}-01-01`),
      },
      update: {},
      select: { id: true, balance: true },
    });
    const state: BalanceState = {
      id: created.id,
      balanceHalves: toHalves(created.balance),
      pendingHalves: 0,
      accrued: new Set(),
      carry: new Map(),
      expired: new Map(),
    };
    states.set(key, state);
    return state;
  };

  const post = async (
    state: BalanceState,
    entry: {
      entryType: 'ACCRUAL' | 'CARRY_OVER' | 'EXPIRY';
      halves: number;
      effectiveDate: string;
      period: string;
      comment: string;
    },
  ) => {
    await tx.leaveLedgerEntry.create({
      data: {
        tenantId,
        balanceId: state.id,
        entryType: entry.entryType,
        quantity: entry.halves / 2,
        effectiveDate: dateOf(entry.effectiveDate),
        accrualPeriod: dateOf(entry.period),
        comment: entry.comment,
      },
    });
    summary.entries++;
    state.balanceHalves += entry.halves;
    if (entry.entryType === 'ACCRUAL') state.accrued.add(entry.period);
    if (entry.entryType === 'CARRY_OVER') {
      state.carry.set(entry.period, (state.carry.get(entry.period) ?? 0) + entry.halves);
    }
    if (entry.entryType === 'EXPIRY') {
      state.expired.set(entry.period, (state.expired.get(entry.period) ?? 0) - entry.halves);
    }
  };

  for (const type of types) {
    for (const employment of employments) {
      if (type.countryCode && employment.company.countryCode !== type.countryCode) continue;
      const span: EmploymentSpan = {
        hireDate: isoOf(employment.hireDate),
        seniorityDate: isoOf(employment.seniorityDate),
        terminationDate: employment.terminationDate ? isoOf(employment.terminationDate) : null,
      };

      // 1. Acquisitions (année précédente puis année en cours)
      for (const y of [year - 1, year]) {
        const plan = planAccruals(type.policy, span, y, today).filter(
          (item) => !states.get(keyOf(employment.id, type.id, y))?.accrued.has(item.period),
        );
        if (plan.length === 0) continue;
        const state = await stateFor(employment.id, type.id, y);
        for (const item of plan) {
          await post(state, {
            entryType: 'ACCRUAL',
            halves: item.halves,
            effectiveDate: item.effectiveDate,
            period: item.period,
            comment: `Acquisition automatique (${type.code})`,
          });
          summary.accruedDays += item.halves / 2;
        }
      }

      // 2. Clôture de l'année précédente (emploi toujours en cours au 1er janvier)
      const closed = states.get(keyOf(employment.id, type.id, year - 1));
      if (closed && (!span.terminationDate || span.terminationDate > `${year}-01-01`)) {
        const available = closed.balanceHalves - closed.pendingHalves;
        if (available !== 0) {
          const opening = `${year}-01-01`;
          const next = await stateFor(employment.id, type.id, year);
          const { carry, expire } = planClosing({
            availableHalves: available,
            carriedInHalves: next.carry.get(opening) ?? 0,
            carryOverMaxHalves: type.carryOverMaxHalves,
          });
          const yearEnd = `${year - 1}-12-31`;
          if (carry !== 0) {
            await post(closed, {
              entryType: 'CARRY_OVER',
              halves: -carry,
              effectiveDate: yearEnd,
              period: opening,
              comment: `Report sur ${year}`,
            });
            await post(next, {
              entryType: 'CARRY_OVER',
              halves: carry,
              effectiveDate: opening,
              period: opening,
              comment: `Report de ${year - 1}`,
            });
            summary.carriedDays += carry / 2;
          }
          if (expire > 0) {
            await post(closed, {
              entryType: 'EXPIRY',
              halves: -expire,
              effectiveDate: yearEnd,
              period: opening,
              comment: `Au-delà du report autorisé (${type.carryOverMaxHalves / 2} j)`,
            });
            summary.expiredDays += expire / 2;
          }
        }
      }

      // 3. Expiration des jours reportés sur l'année en cours, après l'échéance
      const current = states.get(keyOf(employment.id, type.id, year));
      const carriedIn = current?.carry.get(`${year}-01-01`) ?? 0;
      if (current && type.carryOverExpiryMonths && carriedIn > 0) {
        const deadline = lastDayOfMonth(year, type.carryOverExpiryMonths);
        if (today > deadline) {
          const [consumed, pendingBefore] = await Promise.all([
            tx.leaveLedgerEntry.aggregate({
              where: {
                balanceId: current.id,
                entryType: { in: ['TAKEN', 'CANCELLED'] },
                effectiveDate: { lte: dateOf(deadline) },
              },
              _sum: { quantity: true },
            }),
            tx.leaveRequest.aggregate({
              where: {
                balanceId: current.id,
                status: 'PENDING_APPROVAL',
                startDate: { lte: dateOf(deadline) },
              },
              _sum: { quantity: true },
            }),
          ]);
          const expire = planCarryExpiry({
            carriedInHalves: carriedIn,
            consumedHalves:
              -toHalves(consumed._sum.quantity) + toHalves(pendingBefore._sum.quantity),
            alreadyExpiredHalves: current.expired.get(deadline) ?? 0,
            availableHalves: current.balanceHalves - current.pendingHalves,
          });
          if (expire > 0) {
            await post(current, {
              entryType: 'EXPIRY',
              halves: -expire,
              effectiveDate: deadline,
              period: deadline,
              comment: `Jours reportés non pris au ${deadline}`,
            });
            summary.expiredDays += expire / 2;
          }
        }
      }
    }
  }
  return summary;
}

/** Passage du worker pour un tenant (module « leave » activé), audité en SYSTEM */
export function runLeaveAccruals(
  client: PrismaClient,
  tenantId: string,
  options: { today?: string } = {},
): Promise<AccrualRunSummary> {
  return runInTenantContext(
    client,
    { tenantId },
    async (tx) => {
      const summary = await runLeaveAccrualsTx(tx, tenantId, options);
      if (summary.entries > 0) {
        await recordSystemAuditTx(tx, tenantId, {
          module: 'leave',
          action: 'leave.accruals_posted',
          entityType: 'tenant',
          entityId: tenantId,
          after: summary,
        });
      }
      return summary;
    },
    { timeoutMs: 120_000 },
  );
}
