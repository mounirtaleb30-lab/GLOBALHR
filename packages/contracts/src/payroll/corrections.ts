import { z } from 'zod';
import { PAYROLL_AGGREGATES } from './base.js';

/**
 * Rappels et corrections de paie (6.20, ADR-075).
 *
 * - Rappel DIFFÉRENTIEL : un mois clôturé est recalculé avec les données corrigées (règles du
 *   mois d'origine) ; l'écart de chaque rubrique avec la référence (bulletin clôturé, ou dernier
 *   rappel ou bulletin rectificatif) s'ajoute au bulletin du mois en cours, en lignes « Rappel ».
 * - Bulletin RECTIFICATIF / ANNULATION : le bulletin d'un mois clôturé est remplacé ou annulé
 *   (double validation) ; l'écart de net est régularisé sur la paie suivante.
 * - RÉOUVERTURE d'une période clôturée (double validation), tant que rien n'en dépend.
 */
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

// ---------------------------------------------------------------------------
// Décimaux exacts (chaînes, 6 décimales au plus) : aucune erreur d'arrondi binaire
// ---------------------------------------------------------------------------
const SCALE = 6;
const FACTOR = 10n ** BigInt(SCALE);
export function toUnits(value: string | null | undefined): bigint {
  const v = (value ?? '0').trim() || '0';
  const negative = v.startsWith('-');
  const [int = '0', frac = ''] = (negative ? v.slice(1) : v).split('.');
  const units = BigInt(int || '0') * FACTOR + BigInt((frac + '0'.repeat(SCALE)).slice(0, SCALE));
  return negative ? -units : units;
}
export function fromUnits(units: bigint, decimals = 2): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const step = 10n ** BigInt(SCALE - decimals);
  // Arrondi au demi supérieur (en valeur absolue), comme le moteur de paie
  const rounded = (abs + step / 2n) / step;
  const div = 10n ** BigInt(decimals);
  const int = rounded / div;
  const frac = (rounded % div).toString().padStart(decimals, '0');
  const text = decimals ? `${int}.${frac}` : `${int}`;
  return negative && rounded !== 0n ? `-${text}` : text;
}
export const subtractAmounts = (a: string | null | undefined, b: string | null | undefined) =>
  fromUnits(toUnits(a) - toUnits(b));
export const addAmounts = (a: string | null | undefined, b: string | null | undefined) =>
  fromUnits(toUnits(a) + toUnits(b));

// ---------------------------------------------------------------------------
// Écart entre un recalcul et sa référence, lignes de rappel
// ---------------------------------------------------------------------------
type Labels = { fr: string; en: string; ar: string };
/** Ligne de bulletin (forme minimale utile aux rappels) */
export interface RetroSourceLine {
  code: string;
  kind: string;
  order: number;
  label: Labels;
  employeeAmount: string;
  employerAmount: string;
}
export interface RetroSourcePayload {
  lines: readonly RetroSourceLine[];
  totals: Readonly<Record<string, string>>;
}
export interface RetroDeltaLine {
  code: string;
  kind: string;
  order: number;
  label: Labels;
  employee: string;
  employer: string;
}
export interface RetroDelta {
  lines: RetroDeltaLine[];
  totals: Record<string, string>;
}

/**
 * Écart rubrique par rubrique (recalcul − référence ; référence absente : tout est dû). Les
 * rubriques d'information (sans effet sur le net) sont ignorées ; les écarts nuls aussi.
 */
export function retroDelta(
  reference: RetroSourcePayload | null,
  recomputed: RetroSourcePayload | null,
): RetroDelta {
  const ref = new Map((reference?.lines ?? []).map((l) => [l.code, l]));
  const now = new Map((recomputed?.lines ?? []).map((l) => [l.code, l]));
  const lines: RetroDeltaLine[] = [];
  for (const code of new Set([...ref.keys(), ...now.keys()])) {
    const a = ref.get(code);
    const b = now.get(code);
    const meta = (b ?? a)!;
    if (meta.kind === 'INFO') continue;
    const employee = subtractAmounts(b?.employeeAmount, a?.employeeAmount);
    const employer = subtractAmounts(b?.employerAmount, a?.employerAmount);
    if (toUnits(employee) === 0n && toUnits(employer) === 0n) continue;
    lines.push({ code, kind: meta.kind, order: meta.order, label: meta.label, employee, employer });
  }
  lines.sort((x, y) => x.order - y.order || x.code.localeCompare(y.code));
  const totals: Record<string, string> = {};
  for (const key of PAYROLL_AGGREGATES)
    totals[key] = subtractAmounts(recomputed?.totals[key], reference?.totals[key]);
  return { lines, totals };
}

export const isZeroDelta = (delta: RetroDelta) =>
  delta.lines.length === 0 && Object.values(delta.totals).every((v) => toUnits(v) === 0n);

const RETRO_PREFIX = { fr: 'Rappel', en: 'Back pay', ar: 'استدراك' } as const;
const monthLabel = (period: string) => `${period.slice(5, 7)}/${period.slice(0, 4)}`;

/** Lignes ajoutées au bulletin du mois en cours pour un rappel (après les rubriques du mois) */
export function retroLines(delta: RetroDelta, origin: string) {
  const rank = Number(origin.replace('-', '')) % 10_000;
  return delta.lines.map((l) => ({
    code: l.code,
    kind: l.kind,
    order: 100_000 + rank * 100 + (l.order % 100),
    label: {
      fr: `${RETRO_PREFIX.fr} ${monthLabel(origin)} — ${l.label.fr}`,
      en: `${RETRO_PREFIX.en} ${monthLabel(origin)} — ${l.label.en}`,
      ar: `${RETRO_PREFIX.ar} ${monthLabel(origin)} — ${l.label.ar}`,
    },
    base: null,
    baseBeforeCeiling: null,
    rateEmployee: null,
    rateEmployer: null,
    employeeAmount: l.employee,
    employerAmount: l.employer,
    legalReference: null,
    explanation: { steps: [] },
    retroOrigin: origin,
  }));
}

/**
 * Régularisation du net d'un bulletin rectifié ou annulé : retenue NÉGATIVE (somme à verser)
 * ou positive (trop-perçu à récupérer) ; sans effet sur le brut et les cotisations du mois.
 */
export function netAdjustmentLine(netDelta: string, origin: string, kind: 'RECTIFY' | 'CANCEL') {
  const what =
    kind === 'RECTIFY'
      ? { fr: 'bulletin rectificatif', en: 'corrected payslip', ar: 'ورقة أجر مصححة' }
      : { fr: 'bulletin annulé', en: 'cancelled payslip', ar: 'ورقة أجر ملغاة' };
  return {
    code: 'NET_ADJUSTMENT',
    kind: 'DEDUCTION',
    order: 200_000,
    label: {
      fr: `Régularisation ${what.fr} ${monthLabel(origin)}`,
      en: `Adjustment, ${what.en} ${monthLabel(origin)}`,
      ar: `تسوية ${what.ar} ${monthLabel(origin)}`,
    },
    base: null,
    baseBeforeCeiling: null,
    rateEmployee: null,
    rateEmployer: null,
    employeeAmount: fromUnits(-toUnits(netDelta)),
    employerAmount: '0.00',
    legalReference: null,
    explanation: { steps: [] },
    correctionOrigin: origin,
  };
}

/** Ajoute des écarts aux totaux d'un bulletin */
export function addTotals(
  totals: Record<string, string>,
  delta: Readonly<Record<string, string>>,
): Record<string, string> {
  const out = { ...totals };
  for (const [k, v] of Object.entries(delta)) out[k] = addAmounts(out[k], v);
  return out;
}

/** Mois de AAAA-MM décalé de n mois */
export function shiftMonth(period: string, n: number): string {
  const total = Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Schémas
// ---------------------------------------------------------------------------
export const RETRO_STATUSES = ['DETECTED', 'INCLUDED', 'EXCLUDED', 'POSTED'] as const;
export type RetroStatus = (typeof RETRO_STATUSES)[number];
export const RETRO_CHANGES = ['RULES', 'PAY_PROFILE', 'PAY_ITEM', 'LEAVE', 'EMPLOYMENT'] as const;
export type RetroChange = (typeof RETRO_CHANGES)[number];
export const CORRECTION_KINDS = ['RECTIFY', 'CANCEL'] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];
export const CORRECTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'SETTLED'] as const;
export const REOPENING_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
/** Ce qui empêche de rouvrir une période */
export const REOPEN_BLOCKERS = ['EXPORTS', 'LATER_CLOSED', 'CORRECTIONS'] as const;

const person = z.object({
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
});
const amounts = z.object({ gross: z.string(), net: z.string(), employerCost: z.string() });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const decision = z
  .strictObject({ decision: z.enum(['APPROVE', 'REJECT']), comment: optionalText(1000) })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif du refus requis' });
  });

export const payrollSettingsSchema = z.object({ retroMonths: z.int() });
export type PayrollSettings = z.infer<typeof payrollSettingsSchema>;
export const updatePayrollSettingsSchema = z.strictObject({
  retroMonths: z.int().min(1).max(36),
});

export const payrollRetroSchema = z.object({
  id: z.uuid(),
  person,
  origin: month,
  status: z.enum(RETRO_STATUSES),
  changes: z.array(z.enum(RETRO_CHANGES)),
  /** Écart (C3) : null sans lecture restreinte du dossier */
  delta: amounts.nullable(),
  lines: z
    .array(
      z.object({ code: z.string(), label: z.record(z.string(), z.string()), employee: z.string() }),
    )
    .nullable(),
  error: z.string().nullable(),
  /** Pris en compte dans le dernier calcul */
  applied: z.boolean(),
  detectedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: z.string().nullable(),
  comment: z.string().nullable(),
});
export type PayrollRetro = z.infer<typeof payrollRetroSchema>;
export const decideRetroSchema = z
  .strictObject({ include: z.boolean(), comment: optionalText(1000) })
  .superRefine((v, ctx) => {
    if (!v.include && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif requis pour écarter' });
  });
export const detectRetrosResultSchema = z.object({
  examined: z.int(),
  detected: z.int(),
  retros: z.array(payrollRetroSchema),
});
export type DetectRetrosResult = z.infer<typeof detectRetrosResultSchema>;

export const requestCorrectionSchema = z.strictObject({
  employmentId: z.uuid(),
  kind: z.enum(CORRECTION_KINDS),
  reason: z.string().trim().min(5).max(1000),
});
export const decideCorrectionSchema = decision;
export const payrollCorrectionSchema = z.object({
  id: z.uuid(),
  person,
  origin: month,
  companyCode: z.string(),
  kind: z.enum(CORRECTION_KINDS),
  status: z.enum(CORRECTION_STATUSES),
  reason: z.string(),
  /** Bulletin remplacé et bulletin rectifié (C3) */
  before: amounts.nullable(),
  after: amounts.nullable(),
  /** Écart de net à régulariser (positif : à verser) */
  netDelta: z.string().nullable(),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  decidedBy: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionComment: z.string().nullable(),
  /** Période où l'écart est régularisé (AAAA-MM), une fois calculée */
  settlementPeriod: month.nullable(),
  canDecide: z.boolean(),
});
export type PayrollCorrection = z.infer<typeof payrollCorrectionSchema>;

export const requestReopeningSchema = z.strictObject({
  reason: z.string().trim().min(5).max(1000),
});
export const decideReopeningSchema = decision;
export const payrollReopeningSchema = z.object({
  id: z.uuid(),
  periodId: z.uuid(),
  period: month,
  companyCode: z.string(),
  status: z.enum(REOPENING_STATUSES),
  reason: z.string(),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  decidedBy: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionComment: z.string().nullable(),
  blockers: z.array(z.enum(REOPEN_BLOCKERS)),
  canDecide: z.boolean(),
});
export type PayrollReopening = z.infer<typeof payrollReopeningSchema>;
