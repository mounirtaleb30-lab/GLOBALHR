import { z } from 'zod';
import { HHMM, timePersonSchema } from './common.js';

/**
 * Heures supplémentaires (6.19, ADR-074).
 *
 * - Détection à la semaine : au-delà du seuil hebdomadaire (client, ou propre à l'horaire),
 *   plus TOUT le travail des jours de repos et des jours fériés.
 * - Catégories de majoration : jour, nuit (plage paramétrable, 21 h – 6 h par défaut), repos
 *   ou férié de jour, repos ou férié de nuit ; chacune a son taux et sa variable de paie.
 * - Demande préalable facultative ; les heures détectées non couvertes par une autorisation
 *   sont validées (ou ajustées, refusées) par le manager, semaine par semaine.
 * - Compensation par semaine validée : paiement (variables de la période de paie) ou repos
 *   compensateur (crédit d'un compteur de congés).
 * - Contrôles : contingent annuel avec alertes, durée maximale du jour et de la semaine,
 *   repos minimal entre deux journées.
 */
export const OVERTIME_CATEGORIES = ['DAY', 'NIGHT', 'REST_DAY', 'REST_NIGHT'] as const;
export type OvertimeCategory = (typeof OVERTIME_CATEGORIES)[number];
export const OVERTIME_WEEK_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type OvertimeWeekStatus = (typeof OVERTIME_WEEK_STATUSES)[number];
export const OVERTIME_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type OvertimeRequestStatus = (typeof OVERTIME_REQUEST_STATUSES)[number];
export const OVERTIME_COMPENSATIONS = ['PAY', 'REST'] as const;
export type OvertimeCompensation = (typeof OVERTIME_COMPENSATIONS)[number];
export const OVERTIME_ALERT_CODES = ['MAX_DAILY', 'MAX_WEEKLY', 'MIN_REST'] as const;
export type OvertimeAlertCode = (typeof OVERTIME_ALERT_CODES)[number];

export type OvertimeMinutes = Record<OvertimeCategory, number>;
export const zeroOvertime = (): OvertimeMinutes => ({
  DAY: 0,
  NIGHT: 0,
  REST_DAY: 0,
  REST_NIGHT: 0,
});
export const overtimeTotal = (m: OvertimeMinutes) =>
  OVERTIME_CATEGORIES.reduce((a, c) => a + m[c], 0);

// ---------------------------------------------------------------------------
// Calcul d'une semaine (partagé navigateur / serveur, testé)
// ---------------------------------------------------------------------------
export interface OvertimeDayInput {
  date: string;
  workedMinutes: number;
  /** Jour de repos (planifié, ou sans planning) ou férié : tout le travail est supplémentaire */
  restDay: boolean;
  /** Plages travaillées en minutes locales [début, fin[ ; null : feuille de temps (de jour) */
  intervals: readonly (readonly [number, number])[] | null;
}
export interface OvertimeControls {
  maxDailyMinutes: number | null;
  maxWeeklyMinutes: number | null;
  minRestMinutes: number | null;
}
export interface OvertimeWeekInput {
  /** Les 7 jours de la semaine, du lundi au dimanche */
  days: readonly OvertimeDayInput[];
  thresholdMinutes: number;
  /** Plage de nuit en minutes locales (début > fin : elle passe minuit) */
  night: { start: number; end: number };
  controls: OvertimeControls;
  /** Fin du travail de la veille du lundi (minutes locales de ce dimanche), si connue */
  previousEnd: number | null;
}
export interface OvertimeAlert {
  code: OvertimeAlertCode;
  date: string;
  minutes: number;
}
export interface OvertimeDayResult {
  date: string;
  workedMinutes: number;
  overtime: OvertimeMinutes;
}
export interface OvertimeWeekResult {
  days: OvertimeDayResult[];
  totals: OvertimeMinutes;
  workedMinutes: number;
  alerts: OvertimeAlert[];
}

const overlap = (a: number, b: number, from: number, to: number) =>
  Math.max(0, Math.min(b, to) - Math.max(a, from));

/** Minutes de nuit d'une plage [a, b[ de la journée */
export function nightMinutes(a: number, b: number, night: { start: number; end: number }) {
  if (night.start === night.end) return 0;
  return night.start > night.end
    ? overlap(a, b, night.start, 1440) + overlap(a, b, 0, night.end)
    : overlap(a, b, night.start, night.end);
}

/** Minutes de nuit parmi les `last` dernières minutes travaillées des plages */
function nightOfLast(
  intervals: readonly (readonly [number, number])[],
  last: number,
  night: { start: number; end: number },
) {
  let left = last;
  let out = 0;
  const sorted = [...intervals].sort((x, y) => x[0] - y[0]);
  for (let i = sorted.length - 1; i >= 0 && left > 0; i--) {
    const [a, b] = sorted[i]!;
    const take = Math.min(left, Math.max(0, b - a));
    out += nightMinutes(b - take, b, night);
    left -= take;
  }
  return out;
}

/**
 * Heures supplémentaires d'une semaine.
 *
 * Jours ordinaires, dans l'ordre : le travail cumulé au-delà du seuil hebdomadaire est
 * supplémentaire, à partir du jour où le seuil est franchi ; ce sont les DERNIÈRES minutes
 * travaillées de ce jour (leur part de nuit est majorée « nuit »). Jours de repos et fériés :
 * tout le travail est supplémentaire (catégories « repos »), sans entrer dans le seuil.
 * Feuilles de temps (sans plages horaires) : heures de jour.
 */
export function computeOvertimeWeek(input: OvertimeWeekInput): OvertimeWeekResult {
  const { night, controls } = input;
  const totals = zeroOvertime();
  const alerts: OvertimeAlert[] = [];
  let ordinary = 0;
  let counted = 0;
  let worked = 0;
  const days = input.days.map((d): OvertimeDayResult => {
    const overtime = zeroOvertime();
    const minutes = Math.max(0, d.workedMinutes);
    worked += minutes;
    if (d.restDay) {
      const nightPart = d.intervals
        ? Math.min(
            minutes,
            d.intervals.reduce((a, [s, e]) => a + nightMinutes(s, e, night), 0),
          )
        : 0;
      overtime.REST_NIGHT = nightPart;
      overtime.REST_DAY = minutes - nightPart;
    } else {
      ordinary += minutes;
      const excess = Math.max(0, ordinary - input.thresholdMinutes) - counted;
      if (excess > 0) {
        counted += excess;
        const nightPart = d.intervals
          ? Math.min(excess, nightOfLast(d.intervals, excess, night))
          : 0;
        overtime.NIGHT = nightPart;
        overtime.DAY = excess - nightPart;
      }
    }
    for (const c of OVERTIME_CATEGORIES) totals[c] += overtime[c];
    if (controls.maxDailyMinutes !== null && minutes > controls.maxDailyMinutes)
      alerts.push({ code: 'MAX_DAILY', date: d.date, minutes });
    return { date: d.date, workedMinutes: minutes, overtime };
  });

  // Repos entre deux journées consécutives travaillées (plages connues)
  if (controls.minRestMinutes !== null) {
    let previousEnd = input.previousEnd;
    for (const d of input.days) {
      const spans = d.intervals?.filter(([s, e]) => e > s) ?? [];
      if (!spans.length) {
        previousEnd = null;
        continue;
      }
      const start = Math.min(...spans.map(([s]) => s));
      if (previousEnd !== null) {
        const rest = 1440 - previousEnd + start;
        if (rest < controls.minRestMinutes)
          alerts.push({ code: 'MIN_REST', date: d.date, minutes: rest });
      }
      previousEnd = Math.max(...spans.map(([, e]) => e));
    }
  }
  if (controls.maxWeeklyMinutes !== null && worked > controls.maxWeeklyMinutes && days.length)
    alerts.push({ code: 'MAX_WEEKLY', date: days.at(-1)!.date, minutes: worked });
  alerts.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
  return { days, totals, workedMinutes: worked, alerts };
}

/** Mois de paie d'une semaine : celui de son dimanche (AAAA-MM) */
export function overtimePeriodOf(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 7);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Heures majorées équivalentes (heures × (1 + taux)) */
export function weightedHours(minutes: OvertimeMinutes, rates: Record<OvertimeCategory, number>) {
  return round2(
    OVERTIME_CATEGORIES.reduce((a, c) => a + (minutes[c] / 60) * (1 + rates[c] / 100), 0),
  );
}

/** Minutes de repos compensateur dues pour des heures validées (majorées ou heure pour heure) */
export function restCreditMinutes(
  minutes: OvertimeMinutes,
  rates: Record<OvertimeCategory, number>,
  withPremium: boolean,
) {
  return withPremium ? Math.round(weightedHours(minutes, rates) * 60) : overtimeTotal(minutes);
}

/**
 * Repos crédité au compteur de congés : des demi-journées entières seulement (règle du grand
 * livre des congés) ; le reliquat reste en réserve pour les semaines suivantes.
 */
export function restHalfDays(availableMinutes: number, minutesPerDay: number) {
  const half = minutesPerDay / 2;
  return Math.floor(Math.max(0, availableMinutes) / half) / 2;
}

/** Heures (2 décimales) par variable de paie, à partir des minutes par catégorie */
export function hoursByVariable(
  minutes: OvertimeMinutes,
  codes: Record<OvertimeCategory, string>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of OVERTIME_CATEGORIES) {
    if (!minutes[c]) continue;
    out[codes[c]] = (out[codes[c]] ?? 0) + minutes[c];
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, round2(v / 60)]));
}

/** Niveau d'alerte du contingent annuel */
export function capLevel(
  used: number,
  cap: number | null,
  alertPercent: number,
): 'OK' | 'WARNING' | 'EXCEEDED' {
  if (!cap) return 'OK';
  if (used > cap) return 'EXCEEDED';
  return used >= (cap * alertPercent) / 100 ? 'WARNING' : 'OK';
}

// ---------------------------------------------------------------------------
// Schémas
// ---------------------------------------------------------------------------
const day = z.iso.date();
const hhmm = z.string().regex(HHMM, { message: 'Heure HH:MM' });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const minutesSchema = z.object({
  DAY: z.number(),
  NIGHT: z.number(),
  REST_DAY: z.number(),
  REST_NIGHT: z.number(),
});
const variableCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,59}$/, { message: 'Code de variable : lettres, chiffres, _' });
export const overtimeCategorySettingSchema = z.strictObject({
  ratePercent: z.number().min(0).max(300),
  variableCode,
});
const categoriesSchema = z.strictObject({
  DAY: overtimeCategorySettingSchema,
  NIGHT: overtimeCategorySettingSchema,
  REST_DAY: overtimeCategorySettingSchema,
  REST_NIGHT: overtimeCategorySettingSchema,
});
export type OvertimeCategorySettings = z.infer<typeof categoriesSchema>;

/** Valeurs par défaut (Code du travail marocain, art. 201 ; contingent à vérifier) */
export const DEFAULT_OVERTIME_CATEGORIES: OvertimeCategorySettings = {
  DAY: { ratePercent: 25, variableCode: 'OVERTIME_HOURS_25' },
  NIGHT: { ratePercent: 50, variableCode: 'OVERTIME_HOURS_50' },
  REST_DAY: { ratePercent: 50, variableCode: 'OVERTIME_HOURS_50' },
  REST_NIGHT: { ratePercent: 100, variableCode: 'OVERTIME_HOURS_100' },
};

export const overtimeSettingsSchema = z.object({
  weeklyThresholdMinutes: z.number().int(),
  nightStart: z.string(),
  nightEnd: z.string(),
  categories: categoriesSchema,
  autoApproveAuthorized: z.boolean(),
  defaultCompensation: z.enum(OVERTIME_COMPENSATIONS),
  restLeaveType: z
    .object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) })
    .nullable(),
  restMinutesPerDay: z.number().int(),
  restWithPremium: z.boolean(),
  annualCapMinutes: z.number().int().nullable(),
  capAlertPercent: z.number().int(),
  maxDailyMinutes: z.number().int().nullable(),
  maxWeeklyMinutes: z.number().int().nullable(),
  minRestMinutes: z.number().int().nullable(),
});
export type OvertimeSettings = z.infer<typeof overtimeSettingsSchema>;
export const updateOvertimeSettingsSchema = z
  .strictObject({
    weeklyThresholdMinutes: z.number().int().min(60).max(4800).optional(),
    nightStart: hhmm.optional(),
    nightEnd: hhmm.optional(),
    categories: categoriesSchema.optional(),
    autoApproveAuthorized: z.boolean().optional(),
    defaultCompensation: z.enum(OVERTIME_COMPENSATIONS).optional(),
    restLeaveTypeId: z.uuid().nullable().optional(),
    restMinutesPerDay: z.number().int().min(60).max(1440).optional(),
    restWithPremium: z.boolean().optional(),
    annualCapMinutes: z.number().int().min(60).max(200_000).nullable().optional(),
    capAlertPercent: z.number().int().min(10).max(100).optional(),
    maxDailyMinutes: z.number().int().min(60).max(1440).nullable().optional(),
    maxWeeklyMinutes: z.number().int().min(60).max(10_080).nullable().optional(),
    minRestMinutes: z.number().int().min(60).max(1440).nullable().optional(),
  })
  .refine((v) => v.nightStart === undefined || v.nightStart !== v.nightEnd, {
    message: 'La plage de nuit est vide',
    path: ['nightEnd'],
  });

// ---- Demandes préalables ----------------------------------------------------------------
export const overtimeRequestInputSchema = z.strictObject({
  /** Absent : pour soi-même ; présent : un manager autorise pour un membre de son équipe */
  employmentId: z.uuid().optional(),
  date: day,
  minutes: z.number().int().min(15).max(720),
  reason: z.string().trim().min(3).max(500),
});
export const overtimeRequestSchema = z.object({
  id: z.uuid(),
  person: timePersonSchema,
  date: day,
  minutes: z.number(),
  reason: z.string(),
  status: z.enum(OVERTIME_REQUEST_STATUSES),
  requestedBy: z.string(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: z.string().nullable(),
  decisionComment: z.string().nullable(),
  canDecide: z.boolean(),
  canCancel: z.boolean(),
});
export type OvertimeRequest = z.infer<typeof overtimeRequestSchema>;
export const decideOvertimeRequestSchema = z
  .strictObject({ decision: z.enum(['APPROVE', 'REJECT']), comment: optionalText(1000) })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif du refus requis' });
  });
export const overtimeRequestsQuerySchema = z.object({
  status: z.enum(OVERTIME_REQUEST_STATUSES).optional(),
});

// ---- Semaines détectées -------------------------------------------------------------------
export const overtimeAlertSchema = z.object({
  code: z.enum(OVERTIME_ALERT_CODES),
  date: day,
  minutes: z.number(),
});
export const overtimeWeekSchema = z.object({
  id: z.uuid(),
  person: timePersonSchema,
  weekStart: day,
  /** Mois de paie (celui du dimanche) */
  period: z.string(),
  /** Semaine terminée : elle peut être validée */
  complete: z.boolean(),
  days: z.array(z.object({ date: day, workedMinutes: z.number(), overtime: minutesSchema })),
  workedMinutes: z.number(),
  detected: minutesSchema,
  detectedTotal: z.number(),
  approved: minutesSchema.nullable(),
  approvedTotal: z.number(),
  /** Minutes autorisées par des demandes préalables validées */
  authorizedMinutes: z.number(),
  alerts: z.array(overtimeAlertSchema),
  status: z.enum(OVERTIME_WEEK_STATUSES),
  autoApproved: z.boolean(),
  compensation: z.enum(OVERTIME_COMPENSATIONS).nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: z.string().nullable(),
  decisionComment: z.string().nullable(),
  /** Envoyée en paie (période AAAA-MM) */
  transferredPeriod: z.string().nullable(),
  transferredAt: z.iso.datetime().nullable(),
  /** Repos compensateur dû pour la semaine (minutes) et jours crédités à sa validation */
  restMinutes: z.number().nullable(),
  restDays: z.number().nullable(),
  canDecide: z.boolean(),
  canReopen: z.boolean(),
});
export type OvertimeWeek = z.infer<typeof overtimeWeekSchema>;
export const overtimeWeeksQuerySchema = z.object({
  status: z.enum(OVERTIME_WEEK_STATUSES).optional(),
  from: day.optional(),
  to: day.optional(),
  employmentId: z.uuid().optional(),
});
const approvedInput = z.strictObject({
  DAY: z.number().int().min(0).max(10_080),
  NIGHT: z.number().int().min(0).max(10_080),
  REST_DAY: z.number().int().min(0).max(10_080),
  REST_NIGHT: z.number().int().min(0).max(10_080),
});
export const decideOvertimeWeekSchema = z
  .strictObject({
    decision: z.enum(['APPROVE', 'REJECT']),
    compensation: z.enum(OVERTIME_COMPENSATIONS).optional(),
    /** Minutes retenues par catégorie (au plus les minutes détectées) ; absent : toutes */
    approved: approvedInput.optional(),
    comment: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif du refus requis' });
  });

// ---- Compteurs et tableau de bord ----------------------------------------------------------
export const overtimeCounterSchema = z.object({
  person: timePersonSchema,
  approved: minutesSchema,
  approvedTotal: z.number(),
  /** Semaines terminées en attente de validation */
  pendingMinutes: z.number(),
  /** Semaine en cours (non terminée) */
  inProgressMinutes: z.number(),
  weightedHours: z.number(),
  restDays: z.number(),
  /** Repos dû pas encore crédité (moins d'une demi-journée) */
  restReserveMinutes: z.number(),
  paidMinutes: z.number(),
  /** Consommation du contingent annuel (validé + en attente), en % ; null : pas de contingent */
  capPercent: z.number().nullable(),
  capLevel: z.enum(['OK', 'WARNING', 'EXCEEDED']),
  alerts: z.number(),
});
export type OvertimeCounter = z.infer<typeof overtimeCounterSchema>;
export const overtimeDashboardSchema = z.object({
  year: z.number(),
  capMinutes: z.number().nullable(),
  rows: z.array(overtimeCounterSchema),
  months: z.array(
    z.object({ period: z.string(), approved: minutesSchema, pendingMinutes: z.number() }),
  ),
  totals: z.object({
    approvedMinutes: z.number(),
    pendingMinutes: z.number(),
    weightedHours: z.number(),
    restDays: z.number(),
    overCap: z.number(),
    nearCap: z.number(),
    alerts: z.number(),
  }),
});
export type OvertimeDashboard = z.infer<typeof overtimeDashboardSchema>;
export const overtimeYearQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});
export const myOvertimeSchema = z.object({
  counter: overtimeCounterSchema.nullable(),
  weeks: z.array(overtimeWeekSchema),
  requests: z.array(overtimeRequestSchema),
});
export type MyOvertime = z.infer<typeof myOvertimeSchema>;

// ---- Lien avec la paie --------------------------------------------------------------------
export const payrollOvertimeSchema = z.object({
  period: z.string(),
  /** Variables de la période alimentées par les heures supplémentaires */
  codes: z.array(z.string()),
  /** Variables paramétrées absentes des règles de paie de ce mois */
  missingCodes: z.array(z.string()),
  pendingValidation: z.number(),
  lines: z.array(
    z.object({
      person: timePersonSchema,
      weeks: z.number(),
      hours: z.record(z.string(), z.number()),
      transferred: z.boolean(),
    }),
  ),
});
export type PayrollOvertime = z.infer<typeof payrollOvertimeSchema>;
export const payrollOvertimeImportSchema = z.object({
  employments: z.number(),
  weeks: z.number(),
  skipped: z.array(z.object({ person: timePersonSchema, reason: z.string() })),
});
export type PayrollOvertimeImport = z.infer<typeof payrollOvertimeImportSchema>;
