import { z } from 'zod';

/**
 * Déclarations sociales et fiscales (6.21, ADR-076).
 *
 * - CNSS mensuelle (bordereau Damancom, rapprochement avec le fichier préétabli de la CNSS),
 *   IR mensuel (versement des retenues), état annuel des salaires 9421 (SIMPL-IR).
 * - Cycle : préparée → contrôlée (aucune anomalie bloquante) → déposée (référence, date) →
 *   payée ; échéances et relances ; rectificative quand une correction arrive après le dépôt.
 * - Fichiers produits par le moteur d'exports (modèles PARAMÉTRABLES, structures à vérifier).
 */
export const DECLARATION_TYPES = ['CNSS_MONTHLY', 'IR_MONTHLY', 'IR_ANNUAL'] as const;
export type DeclarationType = (typeof DECLARATION_TYPES)[number];
export const DECLARATION_STATUSES = ['DRAFT', 'CHECKED', 'FILED', 'PAID'] as const;
export type DeclarationStatus = (typeof DECLARATION_STATUSES)[number];
export const DECLARATION_ISSUES = [
  'EMPLOYER_NUMBER',
  'EMPLOYER_TAX_ID',
  'EMPLOYEE_NUMBER',
  'EMPLOYEE_ID_DOCUMENT',
  'NOT_LISTED',
  'NOT_PAID',
  'MISSING_MONTHS',
  'FILE',
] as const;
export type DeclarationIssueCode = (typeof DECLARATION_ISSUES)[number];
export const DECLARATION_RULES = [
  'PERIOD_NOT_CLOSED',
  'NOTHING_TO_DECLARE',
  'DECLARATION_LOCKED',
  'DECLARATION_HAS_ANOMALIES',
  'DECLARATION_NOT_FILED',
  'DECLARATION_NOT_OUTDATED',
  'PREESTABLISHED_INVALID',
] as const;
export type DeclarationRule = (typeof DECLARATION_RULES)[number];
/** Déclarations mensuelles (période AAAA-MM) ; annuelle : période AAAA */
export const isAnnual = (type: DeclarationType) => type === 'IR_ANNUAL';

// ---------------------------------------------------------------------------
// Échéances
// ---------------------------------------------------------------------------
export interface DueRule {
  /** Mois après celui de la période (décembre pour une déclaration annuelle) */
  monthOffset: number;
  /** Jour du mois (31 : dernier jour) */
  day: number;
}
/** Maroc (à vérifier) : CNSS avant le 10, IR mensuel avant la fin du mois suivant, 9421 avant le 1er mars */
export const DEFAULT_DUE_RULES: Record<DeclarationType, DueRule> = {
  CNSS_MONTHLY: { monthOffset: 1, day: 10 },
  IR_MONTHLY: { monthOffset: 1, day: 31 },
  IR_ANNUAL: { monthOffset: 2, day: 31 },
};

const lastDay = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** Date limite (AAAA-MM-JJ) d'une déclaration */
export function dueDate(type: DeclarationType, period: string, rule: DueRule): string {
  const base = isAnnual(type) ? `${period}-12` : period;
  const total = Number(base.slice(0, 4)) * 12 + Number(base.slice(5, 7)) - 1 + rule.monthOffset;
  const month = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  return `${month}-${String(Math.min(rule.day, lastDay(month))).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Fichier préétabli de la CNSS (liste des assurés de l'employeur) et rapprochement
// ---------------------------------------------------------------------------
const position = z.strictObject({
  /** Premier caractère : 1 */
  start: z.int().min(1).max(500),
  length: z.int().min(1).max(200),
});
export const preestablishedLayoutSchema = z.strictObject({
  /** Enregistrement « assuré » : type lu à cette position */
  recordType: position.extend({ value: z.string().trim().min(1).max(10) }),
  number: position,
  name: position,
});
export type PreestablishedLayout = z.infer<typeof preestablishedLayoutSchema>;
/** Structure INDICATIVE (à vérifier contre le cahier des charges e-BDS en vigueur) */
export const DEFAULT_PREESTABLISHED_LAYOUT: PreestablishedLayout = {
  recordType: { start: 1, length: 3, value: 'B02' },
  number: { start: 17, length: 9 },
  name: { start: 26, length: 60 },
};

export interface PreestablishedEntry {
  number: string;
  name: string;
}
/** Lecture du fichier préétabli : lignes « assuré » selon la structure paramétrée */
export function parsePreestablished(
  text: string,
  layout: PreestablishedLayout,
): { entries: PreestablishedEntry[]; ignored: number } {
  const cut = (line: string, p: { start: number; length: number }) =>
    line.slice(p.start - 1, p.start - 1 + p.length).trim();
  const entries: PreestablishedEntry[] = [];
  let ignored = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (cut(raw, layout.recordType) !== layout.recordType.value) {
      ignored += 1;
      continue;
    }
    const number = cut(raw, layout.number).replace(/^0+(?=\d)/, '');
    if (!number) {
      ignored += 1;
      continue;
    }
    entries.push({ number, name: cut(raw, layout.name).replace(/\s+/g, ' ') });
  }
  return { entries, ignored };
}

export interface PaidPerson {
  employeeNumber: string;
  displayName: string;
  /** Numéro d'immatriculation connu au dossier (null : absent) */
  number: string | null;
}
const norm = (n: string) => n.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
/** Rapprochement des salariés payés et des assurés du préétabli */
export function reconcilePreestablished(
  entries: readonly PreestablishedEntry[],
  paid: readonly PaidPerson[],
) {
  const listed = new Map(entries.map((e) => [norm(e.number), e]));
  const seen = new Set<string>();
  const matched: PaidPerson[] = [];
  const notListed: PaidPerson[] = [];
  const missingNumber: PaidPerson[] = [];
  for (const p of paid) {
    if (!p.number) {
      missingNumber.push(p);
      continue;
    }
    const key = norm(p.number);
    if (listed.has(key)) {
      matched.push(p);
      seen.add(key);
    } else notListed.push(p);
  }
  const notPaid = entries.filter((e) => !seen.has(norm(e.number)));
  return { matched, notListed, missingNumber, notPaid };
}

// ---------------------------------------------------------------------------
// Schémas
// ---------------------------------------------------------------------------
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const year = z.string().regex(/^\d{4}$/);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const componentCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/);

export const declarationSettingsSchema = z.object({
  dueRules: z.record(z.enum(DECLARATION_TYPES), z.object({ monthOffset: z.int(), day: z.int() })),
  reminderDays: z.int(),
  /** Modèle d'export (déclaration) produisant le fichier de chaque type ; null : pas de fichier */
  templates: z.record(z.enum(DECLARATION_TYPES), z.uuid().nullable()),
  preestablishedLayout: preestablishedLayoutSchema,
  /** Rubriques déclarées à la CNSS, et rubriques d'impôt retenu */
  socialComponents: z.array(componentCode),
  taxComponents: z.array(componentCode),
});
export type DeclarationSettings = z.infer<typeof declarationSettingsSchema>;
const dueRuleInput = z.strictObject({
  monthOffset: z.int().min(0).max(12),
  day: z.int().min(1).max(31),
});
export const updateDeclarationSettingsSchema = z.strictObject({
  dueRules: z
    .strictObject({
      CNSS_MONTHLY: dueRuleInput,
      IR_MONTHLY: dueRuleInput,
      IR_ANNUAL: dueRuleInput,
    })
    .optional(),
  reminderDays: z.int().min(0).max(60).optional(),
  templates: z
    .strictObject({
      CNSS_MONTHLY: z.uuid().nullable(),
      IR_MONTHLY: z.uuid().nullable(),
      IR_ANNUAL: z.uuid().nullable(),
    })
    .optional(),
  preestablishedLayout: preestablishedLayoutSchema.optional(),
  socialComponents: z.array(componentCode).min(1).max(30).optional(),
  taxComponents: z.array(componentCode).min(1).max(10).optional(),
});

export const prepareDeclarationSchema = z
  .strictObject({
    companyId: z.uuid(),
    type: z.enum(DECLARATION_TYPES),
    period: z.string(),
  })
  .superRefine((v, ctx) => {
    if (!(isAnnual(v.type) ? year : month).safeParse(v.period).success)
      ctx.addIssue({
        code: 'custom',
        path: ['period'],
        message: isAnnual(v.type) ? 'Année AAAA' : 'Mois AAAA-MM',
      });
  });
export const fileDeclarationSchema = z.strictObject({
  reference: z.string().trim().min(2).max(100),
  filedOn: z.iso.date(),
  comment: optionalText(500),
});
export const payDeclarationSchema = z.strictObject({
  reference: z.string().trim().min(2).max(100),
  paidOn: z.iso.date(),
  amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Montant'),
});
export const preestablishedUploadSchema = z.strictObject({
  content: z.string().min(1).max(5_000_000),
});

const issue = z.object({
  code: z.enum(DECLARATION_ISSUES),
  blocking: z.boolean(),
  employee: z.string().nullable(),
  message: z.string(),
});
export type DeclarationIssue = z.infer<typeof issue>;
const paidPerson = z.object({
  employeeNumber: z.string(),
  displayName: z.string(),
  number: z.string().nullable(),
});
export const payrollDeclarationSchema = z.object({
  id: z.uuid(),
  type: z.enum(DECLARATION_TYPES),
  company: z.object({ id: z.uuid(), code: z.string(), legalName: z.string() }),
  period: z.string(),
  version: z.int(),
  /** Rectificative d'une déclaration précédente */
  amends: z.uuid().nullable(),
  status: z.enum(DECLARATION_STATUSES),
  dueDate: z.iso.date(),
  overdue: z.boolean(),
  /** Une correction a modifié les données après le dépôt : rectificative à déposer */
  outdated: z.boolean(),
  currency: z.string(),
  summary: z.object({
    employees: z.int(),
    /** Assiette (brut soumis à cotisations, brut imposable…) */
    base: z.string(),
    employee: z.string(),
    employer: z.string(),
    /** Montant à verser */
    total: z.string(),
    components: z.array(
      z.object({
        code: z.string(),
        base: z.string(),
        employee: z.string(),
        employer: z.string(),
      }),
    ),
    months: z.array(z.string()),
  }),
  issues: z.array(issue),
  file: z.object({ name: z.string(), sha256: z.string(), size: z.int(), rows: z.int() }).nullable(),
  preestablished: z
    .object({
      entries: z.int(),
      ignored: z.int(),
      matched: z.int(),
      notListed: z.array(paidPerson),
      missingNumber: z.array(paidPerson),
      notPaid: z.array(z.object({ number: z.string(), name: z.string() })),
    })
    .nullable(),
  preparedAt: z.iso.datetime(),
  preparedBy: z.string(),
  filedAt: z.iso.date().nullable(),
  filedBy: z.string().nullable(),
  filingReference: z.string().nullable(),
  filingComment: z.string().nullable(),
  paidAt: z.iso.date().nullable(),
  paidBy: z.string().nullable(),
  paymentReference: z.string().nullable(),
  paidAmount: z.string().nullable(),
});
export type PayrollDeclaration = z.infer<typeof payrollDeclarationSchema>;

/** Échéancier : déclarations attendues et leur état */
export const declarationCalendarSchema = z.array(
  z.object({
    type: z.enum(DECLARATION_TYPES),
    company: z.object({ id: z.uuid(), code: z.string(), legalName: z.string() }),
    period: z.string(),
    dueDate: z.iso.date(),
    overdue: z.boolean(),
    /** Période de paie clôturée (mensuelles) / cumuls disponibles (annuelle) */
    ready: z.boolean(),
    declaration: z
      .object({
        id: z.uuid(),
        status: z.enum(DECLARATION_STATUSES),
        version: z.int(),
        outdated: z.boolean(),
      })
      .nullable(),
  }),
);
export type DeclarationCalendar = z.infer<typeof declarationCalendarSchema>;
export const declarationsQuerySchema = z.object({
  companyId: z.uuid().optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});
