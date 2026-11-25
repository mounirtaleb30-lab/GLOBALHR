import { z } from 'zod';
import { PAYROLL_AGGREGATES, payrollLabelsSchema } from './base.js';

/**
 * Coordonnées bancaires et moteur d'exports de paie (6.12, ADR-065).
 *
 * - Un changement de coordonnées bancaires est une DEMANDE, validée par une autre personne
 *   avant tout usage dans un virement.
 * - Un modèle d'export est une définition en DONNÉES : format (CSV, largeur fixe, XML),
 *   enregistrements d'en-tête / de ligne / de fin, champs calculés par le moteur
 *   d'expressions, mise en forme (montants, dates, cadrage). Les fichiers ne se produisent
 *   que pour une période CLÔTURÉE.
 */
const varCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/, 'Code en MAJUSCULES (A-Z, 0-9, _)');
const isoDate = z.iso.date();
const expression = z.string().trim().min(1).max(1000);

// ---------------------------------------------------------------------------
// Coordonnées bancaires
// ---------------------------------------------------------------------------
export const BANK_ACCOUNT_SCHEMES = ['IBAN', 'OTHER'] as const;
export type BankAccountScheme = (typeof BANK_ACCOUNT_SCHEMES)[number];
export const BANK_ACCOUNT_STATUSES = [
  'PENDING',
  'ACTIVE',
  'REJECTED',
  'CANCELLED',
  'SUPERSEDED',
] as const;
export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[number];

/** Longueur de l'IBAN par pays (ISO 13616, registre SWIFT) — pays usuels des clients */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  MA: 28,
  CI: 28,
  SN: 28,
  BJ: 28,
  BF: 28,
  ML: 28,
  NE: 28,
  TG: 28,
  GW: 25,
  CM: 27,
  GA: 27,
  CG: 27,
  CF: 27,
  TD: 27,
  GQ: 27,
  MR: 27,
  TN: 24,
  DZ: 26,
  EG: 29,
  LY: 25,
  FR: 27,
  BE: 16,
  LU: 20,
  CH: 21,
  DE: 22,
  ES: 24,
  IT: 27,
  PT: 25,
  NL: 18,
  GB: 22,
  IE: 22,
  AT: 20,
  MC: 27,
  AE: 23,
  SA: 24,
  QA: 29,
};

export const normalizeAccount = (value: string) => value.replace(/[\s-]+/g, '').toUpperCase();

/** Contrôle d'un IBAN normalisé : forme, longueur du pays (si connue), clé mod 97 */
export function ibanValid(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const length = IBAN_LENGTHS[iban.slice(0, 2)];
  if (length !== undefined && iban.length !== length) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

export const BIC_PATTERN = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

export const createBankAccountSchema = z
  .strictObject({
    scheme: z.enum(BANK_ACCOUNT_SCHEMES),
    identifier: z.string().trim().min(4).max(50).transform(normalizeAccount),
    bic: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v === '' || BIC_PATTERN.test(v), 'BIC invalide')
      .optional()
      .nullable(),
    holderName: z.string().trim().min(1).max(140),
    bankName: z.string().trim().max(140).optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.scheme === 'IBAN' && !ibanValid(value.identifier)) {
      ctx.addIssue({ code: 'custom', path: ['identifier'], message: 'IBAN invalide' });
    }
    if (value.scheme === 'OTHER' && !/^[A-Z0-9]{4,40}$/.test(value.identifier)) {
      ctx.addIssue({ code: 'custom', path: ['identifier'], message: 'Numéro de compte invalide' });
    }
  });
export type CreateBankAccountInput = z.input<typeof createBankAccountSchema>;

export const decideBankAccountSchema = z.strictObject({
  comment: z.string().trim().max(500).optional(),
});
export const rejectBankAccountSchema = z.strictObject({
  comment: z.string().trim().min(3).max(500),
});

const userRef = z.object({ id: z.uuid(), displayName: z.string() });

export const bankAccountSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  scheme: z.enum(BANK_ACCOUNT_SCHEMES),
  holderName: z.string(),
  bankName: z.string().nullable(),
  /** « •••• 1234 » : le numéro complet ne se lit qu'à la demande (journalisée) */
  masked: z.string(),
  status: z.enum(BANK_ACCOUNT_STATUSES),
  requestedBy: userRef.nullable(),
  requestedAt: z.string(),
  decidedBy: userRef.nullable(),
  decidedAt: z.string().nullable(),
  decisionComment: z.string().nullable(),
  endedAt: z.string().nullable(),
  /** L'utilisateur peut valider / refuser cette demande (droit, périmètre, autre personne) */
  canDecide: z.boolean(),
  /** L'utilisateur peut retirer cette demande (son auteur) */
  canCancel: z.boolean(),
});
export type BankAccount = z.infer<typeof bankAccountSchema>;

export const bankAccountNumberSchema = z.object({
  identifier: z.string(),
  bic: z.string().nullable(),
});
export type BankAccountNumber = z.infer<typeof bankAccountNumberSchema>;

// ---------------------------------------------------------------------------
// Définition d'un modèle d'export
// ---------------------------------------------------------------------------
export const PAYROLL_EXPORT_KINDS = [
  'BANK_TRANSFER',
  'ACCOUNTING',
  'DECLARATION',
  'OTHER',
] as const;
export type PayrollExportKind = (typeof PAYROLL_EXPORT_KINDS)[number];
export const PAYROLL_EXPORT_FORMATS = ['CSV', 'FIXED', 'XML'] as const;
export type PayrollExportFormat = (typeof PAYROLL_EXPORT_FORMATS)[number];
/** Lignes du fichier : une par collaborateur payé, ou une par écriture comptable */
export const PAYROLL_EXPORT_ROWS = ['EMPLOYEES', 'ACCOUNTING_ENTRIES'] as const;
export type PayrollExportRows = (typeof PAYROLL_EXPORT_ROWS)[number];
export const EXPORT_FIELD_TYPES = ['TEXT', 'AMOUNT', 'INTEGER', 'DATE'] as const;
export const EXPORT_DATE_FORMATS = [
  'YYYY-MM-DD',
  'DD/MM/YYYY',
  'YYYYMMDD',
  'DDMMYYYY',
  'DDMMYY',
  'YYYYMM',
  'MMYYYY',
] as const;
export const EXPORT_ENCODINGS = ['UTF8', 'UTF8_BOM', 'LATIN1'] as const;
export const EXPORT_SEPARATORS = [';', ',', 'TAB', '|'] as const;

export const exportFieldSchema = z.strictObject({
  label: z.string().trim().min(1).max(60),
  /** Expression du moteur d'expressions (variables : voir exportVariables) */
  value: expression,
  type: z.enum(EXPORT_FIELD_TYPES),
  /** Montant : nombre de décimales (2 par défaut) */
  decimals: z.int().min(0).max(4).optional(),
  decimalSeparator: z.enum(['.', ',']).optional(),
  /** Montant sans séparateur, décimales implicites (12,34 → 1234) */
  impliedDecimals: z.boolean().optional(),
  dateFormat: z.enum(EXPORT_DATE_FORMATS).optional(),
  /** Largeur fixe (obligatoire en format FIXED ; facultative ailleurs : tronque / complète) */
  width: z.int().min(1).max(500).optional(),
  align: z.enum(['LEFT', 'RIGHT']).optional(),
  pad: z.enum([' ', '0']).optional(),
  uppercase: z.boolean().optional(),
  /** Retire les accents et les caractères hors ASCII */
  ascii: z.boolean().optional(),
  /** Valeur vide : anomalie bloquante */
  required: z.boolean().optional(),
});
export type ExportField = z.infer<typeof exportFieldSchema>;

export const exportRecordSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  fields: z.array(exportFieldSchema).min(1).max(80),
});
export type ExportRecord = z.infer<typeof exportRecordSchema>;

export const accountingLineSchema = z.strictObject({
  /** Code de rubrique des règles de paie, ou total (GROSS, NET_PAY…) */
  source: varCode,
  /** Montant salarial (ou valeur du total) / patronal de la rubrique */
  amount: z.enum(['EMPLOYEE', 'EMPLOYER']),
  side: z.enum(['DEBIT', 'CREDIT']),
  account: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,20}$/, 'Compte : 1 à 20 caractères'),
  label: z.string().trim().min(1).max(80),
});
export type AccountingLine = z.infer<typeof accountingLineSchema>;

export const exportParameterSchema = z.strictObject({
  code: varCode,
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().max(200),
});

export const payrollExportDefinitionSchema = z
  .strictObject({
    format: z.enum(PAYROLL_EXPORT_FORMATS),
    rows: z.enum(PAYROLL_EXPORT_ROWS),
    encoding: z.enum(EXPORT_ENCODINGS),
    lineEnding: z.enum(['CRLF', 'LF']),
    /** Nom du fichier : expression texte (ex. concat("virements-", PERIOD, ".csv")) */
    fileName: expression,
    csv: z
      .strictObject({
        separator: z.enum(EXPORT_SEPARATORS),
        /** Tous les champs entre guillemets (sinon : seulement si nécessaire) */
        quoteAll: z.boolean(),
        /** Première ligne : libellés des champs */
        headerRow: z.boolean(),
      })
      .optional(),
    /** Collaborateurs retenus (ex. NET_PAY > 0) */
    filter: z.string().trim().max(1000).optional(),
    headers: z.array(exportRecordSchema).max(10),
    rowRecords: z.array(exportRecordSchema).max(10),
    footers: z.array(exportRecordSchema).max(10),
    /** Format XML : document avec {{ expression }} et un bloc {{#rows}} … {{/rows}} */
    xml: z.string().max(20_000).optional(),
    accounting: z
      .strictObject({
        /** Écritures cumulées par compte, ou détaillées par collaborateur */
        groupBy: z.enum(['ACCOUNT', 'EMPLOYEE']),
        lines: z.array(accountingLineSchema).min(1).max(200),
      })
      .optional(),
    /** Valeurs propres au client (compte émetteur, n° d'affiliation…), utilisables par leur code */
    parameters: z.array(exportParameterSchema).max(30),
  })
  .superRefine((d, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (d.format === 'CSV') {
      if (!d.csv) issue(['csv'], 'Réglages CSV requis');
      if (d.rowRecords.length !== 1) issue(['rowRecords'], 'Un enregistrement de ligne en CSV');
    }
    if (d.format === 'FIXED') {
      if (!d.rowRecords.length) issue(['rowRecords'], 'Au moins un enregistrement de ligne');
      for (const [group, records] of [
        ['headers', d.headers],
        ['rowRecords', d.rowRecords],
        ['footers', d.footers],
      ] as const) {
        records.forEach((r, i) =>
          r.fields.forEach((f, j) => {
            if (f.width === undefined) {
              issue([group, i, 'fields', j, 'width'], 'Largeur requise en format fixe');
            }
          }),
        );
      }
    }
    if (d.format === 'XML') {
      if (!d.xml?.trim()) issue(['xml'], 'Document XML requis');
      if (d.rowRecords.length || d.headers.length || d.footers.length) {
        issue(['rowRecords'], 'En XML, les champs sont dans le document');
      }
    }
    if (d.rows === 'ACCOUNTING_ENTRIES' && !d.accounting) {
      issue(['accounting'], 'Schéma comptable requis');
    }
    if (d.rows !== 'EMPLOYEES' && d.filter) issue(['filter'], 'Filtre : lignes collaborateurs');
    const codes = new Set<string>();
    d.parameters.forEach((p, i) => {
      if (codes.has(p.code)) issue(['parameters', i, 'code'], 'Code déjà utilisé');
      codes.add(p.code);
    });
  });
export type PayrollExportDefinition = z.infer<typeof payrollExportDefinitionSchema>;

// ---------------------------------------------------------------------------
// Variables offertes aux expressions (aide à la saisie et contrôle du serveur)
// ---------------------------------------------------------------------------
type VarType = 'number' | 'string' | 'date';
export interface ExportVariable {
  name: string;
  type: VarType;
}
const v = (name: string, type: VarType): ExportVariable => ({ name, type });

/** Variables du fichier (en-têtes, fins, nom du fichier, et aussi chaque ligne) */
export const EXPORT_FILE_VARIABLES: readonly ExportVariable[] = [
  v('PERIOD', 'string'),
  v('PERIOD_START', 'date'),
  v('PERIOD_END', 'date'),
  v('PAYMENT_DATE', 'date'),
  v('CREATION_DATE', 'date'),
  /** Horodatage ISO de la production (ex. 2026-11-12T10:15:00Z) */
  v('CREATED_AT', 'string'),
  /** Identifiant unique du fichier (référence de message SEPA…) */
  v('EXPORT_ID', 'string'),
  v('COMPANY_CODE', 'string'),
  v('COMPANY_NAME', 'string'),
  v('COMPANY_REGISTRATION', 'string'),
  v('COMPANY_TAX_ID', 'string'),
  v('COMPANY_SOCIAL_SECURITY', 'string'),
  v('CURRENCY', 'string'),
  v('ROW_COUNT', 'number'),
  ...PAYROLL_AGGREGATES.map((a) => v(`TOTAL_${a}`, 'number')),
  v('TOTAL_DEBIT', 'number'),
  v('TOTAL_CREDIT', 'number'),
];

/** Variables d'une ligne « collaborateur » (plus C_<RUBRIQUE>, C_<RUBRIQUE>_EMPLOYER, C_<RUBRIQUE>_BASE, IN_<ENTRÉE>) */
export const EXPORT_EMPLOYEE_VARIABLES: readonly ExportVariable[] = [
  v('ROW_NUMBER', 'number'),
  v('EMPLOYEE_NUMBER', 'string'),
  v('FIRST_NAME', 'string'),
  v('LAST_NAME', 'string'),
  v('FULL_NAME', 'string'),
  v('HIRE_DATE', 'date'),
  v('TERMINATION_DATE', 'date'),
  v('SOCIAL_SECURITY_NUMBER', 'string'),
  /** Pièce d'identité nationale (CIN), ADR-076 */
  v('NATIONAL_ID', 'string'),
  v('IBAN', 'string'),
  v('BIC', 'string'),
  /** Numéro de compte national (IBAN sans pays ni clé, ex. RIB marocain de 24 chiffres) */
  v('BANK_ACCOUNT', 'string'),
  v('BANK_NAME', 'string'),
  v('ACCOUNT_HOLDER', 'string'),
  ...PAYROLL_AGGREGATES.map((a) => v(a, 'number')),
];

/** Variables d'une ligne « écriture comptable » */
export const EXPORT_ENTRY_VARIABLES: readonly ExportVariable[] = [
  v('ROW_NUMBER', 'number'),
  v('ACCOUNT', 'string'),
  /** D (débit) ou C (crédit) */
  v('SIDE', 'string'),
  v('DEBIT', 'number'),
  v('CREDIT', 'number'),
  v('AMOUNT', 'number'),
  v('LABEL', 'string'),
  /** Vides si les écritures sont cumulées par compte */
  v('EMPLOYEE_NUMBER', 'string'),
  v('FULL_NAME', 'string'),
];

// ---------------------------------------------------------------------------
// Modèles, bibliothèque, contrôle, production, journal
// ---------------------------------------------------------------------------
const templateCode = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{1,39}$/, 'Code en MAJUSCULES (A-Z, 0-9, _), 2 à 40 caractères');

export const payrollExportTemplateSchema = z.object({
  id: z.uuid(),
  countryCode: z.string(),
  company: z.object({ id: z.uuid(), code: z.string(), legalName: z.string() }).nullable(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(PAYROLL_EXPORT_KINDS),
  definition: payrollExportDefinitionSchema,
  sourceLibrary: z.string().nullable(),
  active: z.boolean(),
  canManage: z.boolean(),
  updatedAt: z.string(),
  version: z.int(),
});
export type PayrollExportTemplate = z.infer<typeof payrollExportTemplateSchema>;

export const createPayrollExportTemplateSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  companyId: z.uuid().nullable().default(null),
  code: templateCode,
  name: z.string().trim().min(1).max(120),
  kind: z.enum(PAYROLL_EXPORT_KINDS),
  definition: payrollExportDefinitionSchema,
});
export const updatePayrollExportTemplateSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(PAYROLL_EXPORT_KINDS),
  definition: payrollExportDefinitionSchema,
  active: z.boolean(),
  version: z.int().positive(),
});
export const installPayrollExportSchema = z.strictObject({
  libraryCode: z.string().min(1).max(60),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  companyId: z.uuid().nullable().default(null),
  code: templateCode,
});

/** Modèle de la bibliothèque (pré-rempli, À VÉRIFIER avant usage réel) */
export const payrollExportLibraryItemSchema = z.object({
  code: z.string(),
  version: z.string(),
  labels: payrollLabelsSchema,
  description: payrollLabelsSchema,
  kind: z.enum(PAYROLL_EXPORT_KINDS),
  format: z.enum(PAYROLL_EXPORT_FORMATS),
  /** null : utilisable pour tout pays */
  countryCode: z.string().nullable(),
  /** Points à vérifier avant usage (structure, positions…) */
  toVerify: payrollLabelsSchema,
});
export type PayrollExportLibraryItem = z.infer<typeof payrollExportLibraryItemSchema>;

export const previewPayrollExportSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  definition: payrollExportDefinitionSchema,
});

export const runPayrollExportSchema = z.strictObject({
  templateId: z.uuid(),
  /** Date de paiement (virement) ; par défaut : dernier jour du mois */
  paymentDate: isoDate.optional(),
});
export type RunPayrollExportInput = z.infer<typeof runPayrollExportSchema>;

export const PAYROLL_EXPORT_ANOMALIES = [
  /** Champ obligatoire vide (ex. IBAN manquant : aucun compte validé) */
  'REQUIRED_MISSING',
  /** Valeur trop longue pour sa largeur fixe (montant, nombre, date : jamais tronqués) */
  'VALUE_TOO_LONG',
  'EVALUATION_FAILED',
  /** Écritures comptables déséquilibrées (débit ≠ crédit) */
  'UNBALANCED',
  /** Rubrique du schéma comptable absente des règles appliquées */
  'UNKNOWN_SOURCE',
  'NO_ROWS',
] as const;
export const PAYROLL_EXPORT_WARNINGS = [
  /** Un changement de coordonnées bancaires attend sa validation : l'ancien compte est utilisé */
  'PENDING_BANK_CHANGE',
  /** Collaborateurs écartés par le filtre du modèle */
  'ROWS_FILTERED',
  /** Caractères non représentables dans l'encodage (remplacés par « ? ») */
  'NOT_ENCODABLE',
] as const;

export const exportIssueSchema = z.object({
  rule: z.string(),
  employee: z.object({ employeeNumber: z.string(), displayName: z.string() }).nullable(),
  field: z.string().nullable(),
  message: z.string(),
});
export type ExportIssue = z.infer<typeof exportIssueSchema>;

export const payrollExportCheckSchema = z.object({
  fileName: z.string(),
  rowCount: z.int(),
  anomalies: z.array(exportIssueSchema),
  warnings: z.array(exportIssueSchema),
});
export type PayrollExportCheck = z.infer<typeof payrollExportCheckSchema>;

export const PAYROLL_EXPORT_RULES = [
  'PERIOD_NOT_CLOSED',
  'TEMPLATE_INACTIVE',
  'TEMPLATE_NOT_APPLICABLE',
  'HAS_ANOMALIES',
  'RESTRICTED_EMPLOYEES',
] as const;
export type PayrollExportRule = (typeof PAYROLL_EXPORT_RULES)[number];

export const payrollExportLogSchema = z.object({
  id: z.uuid(),
  template: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    kind: z.enum(PAYROLL_EXPORT_KINDS),
  }),
  templateVersion: z.int(),
  fileName: z.string(),
  sha256: z.string(),
  byteSize: z.int(),
  rowCount: z.int(),
  paymentDate: z.string().nullable(),
  createdAt: z.string(),
  createdBy: userRef.nullable(),
});
export type PayrollExportLog = z.infer<typeof payrollExportLogSchema>;
