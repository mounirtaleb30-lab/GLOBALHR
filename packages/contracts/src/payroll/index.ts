import { z } from 'zod';
import { PAYROLL_AGGREGATES, payrollLabelsSchema } from './base.js';

/**
 * Paie — socle (T5-15 / T5-17, ADR-062). Les règles sont des DONNÉES : jeux de règles par
 * pays, versions datées (brouillon → publiée → retirée), validées par un expert paie avant
 * toute paie réelle. Le calcul est fait par @ghr/payroll-engine (contrôle de fond : graphe,
 * expressions, barèmes) ; ces schémas n'en contrôlent que la FORME.
 *
 * Les listes ci-dessous reprennent celles du moteur (vérifié par un test de l'API).
 */
const isoDate = z.iso.date();
/** Les règles de paie prennent effet un 1er du mois (la version en vigueur d'un mois est unique) */
const monthStart = isoDate.refine((d) => d.endsWith('-01'), 'Date d’effet : le 1er du mois');
const varCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/, 'Code en MAJUSCULES (A-Z, 0-9, _)');
const decimal = z.string().regex(/^-?\d{1,15}(\.\d{1,10})?$/, 'Nombre décimal attendu');
const expression = z.string().trim().max(2000);
/** Expression facultative ; une chaîne vide vaut absence (le moteur l'ignore) */
const optionalExpression = expression.optional();
const reference = z.string().trim().max(500).optional();

export const PAYROLL_COMPONENT_KINDS = [
  'EARNING',
  'BENEFIT',
  'CONTRIBUTION',
  'TAX',
  'DEDUCTION',
  'INFO',
] as const;
export type PayrollComponentKind = (typeof PAYROLL_COMPONENT_KINDS)[number];

export { PAYROLL_AGGREGATES, type PayrollAggregate } from './base.js';

export const PAYROLL_INPUT_TYPES = ['number', 'boolean', 'string', 'date'] as const;
/**
 * EMPLOYEE : fourni par la plateforme (dossier) ; VARIABLE : saisi pour le mois ;
 * RECURRING : élément récurrent propre au collaborateur (prime de transport…), daté sur sa fiche
 */
export const PAYROLL_INPUT_SOURCES = ['EMPLOYEE', 'VARIABLE', 'RECURRING'] as const;
/** Entrées fournies par la plateforme depuis le dossier (source EMPLOYEE) */
export const PAYROLL_HOST_INPUTS = [
  'BASE_SALARY',
  'SENIORITY_YEARS',
  'DEPENDENTS',
  'CIMR_RATE',
  'PERIOD_DAYS',
  'EMPLOYED_DAYS',
  'LEAVE_UNPAID_DAYS',
] as const;
export type PayrollHostInput = (typeof PAYROLL_HOST_INPUTS)[number];

export const PAYROLL_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type PayrollVersionStatus = (typeof PAYROLL_VERSION_STATUSES)[number];
export const PAYROLL_VALIDATION_STATUSES = ['TO_VALIDATE', 'VALIDATED'] as const;
export type PayrollValidationStatus = (typeof PAYROLL_VALIDATION_STATUSES)[number];

/** Codes des anomalies de définition (moteur) — traduits par l'interface */
export const PAYROLL_ISSUE_CODES = [
  'INVALID_CODE',
  'DUPLICATE_CODE',
  'RESERVED_NAME',
  'INVALID_NUMBER',
  'INVALID_DEFAULT',
  'INVALID_PRECISION',
  'INVALID_SCALE',
  'UNKNOWN_SCALE',
  'EXPRESSION',
  'MISSING_BASE',
  'NO_AMOUNT',
  'NOT_ALLOWED',
  'CYCLE',
  /** Entrée EMPLOYEE que la plateforme ne sait pas fournir */
  'UNKNOWN_HOST_INPUT',
] as const;

/** Codes d'échec de calcul (moteur) */
export const PAYROLL_CALCULATION_CODES = [
  'MISSING_INPUT',
  'UNKNOWN_INPUT',
  'INVALID_INPUT',
  'NULL_RESULT',
  'EVALUATION',
  /** Pas d'éléments de paie au dossier pour la période */
  'NO_PAY_PROFILE',
  /** Contrat non actif sur la période */
  'EMPLOYMENT_INACTIVE',
  /** Devise des éléments de paie différente de celle des règles */
  'CURRENCY_MISMATCH',
  /** Règles d'un autre pays que celui de la société du contrat */
  'COUNTRY_MISMATCH',
] as const;

// ---------------------------------------------------------------------------
// Contenu d'une version (forme)
// ---------------------------------------------------------------------------
export { payrollLabelsSchema } from './base.js';

export const payrollInputDefSchema = z.strictObject({
  code: varCode,
  type: z.enum(PAYROLL_INPUT_TYPES),
  source: z.enum(PAYROLL_INPUT_SOURCES),
  default: z.union([z.string().max(200), z.boolean(), z.null()]).optional(),
  label: payrollLabelsSchema,
  legalReference: reference,
});

export const payrollConstantDefSchema = z.strictObject({
  code: varCode,
  value: decimal,
  label: payrollLabelsSchema,
  legalReference: reference,
});

export const payrollBracketSchema = z.strictObject({
  from: decimal,
  rate: decimal.optional(),
  deduction: decimal.optional(),
  value: decimal.optional(),
});

export const payrollScaleDefSchema = z.strictObject({
  code: varCode,
  mode: z.enum(['PROGRESSIVE', 'LOOKUP']),
  brackets: z.array(payrollBracketSchema).min(1).max(50),
  label: payrollLabelsSchema,
  legalReference: reference,
});

export const payrollComponentDefSchema = z.strictObject({
  code: varCode,
  kind: z.enum(PAYROLL_COMPONENT_KINDS),
  order: z.int().min(0).max(100_000),
  taxable: z.boolean().optional(),
  subjectToSocial: z.boolean().optional(),
  /** false : rubrique désactivée dans cette version (non calculée, vaut 0) */
  active: z.boolean().optional(),
  applicability: optionalExpression,
  base: optionalExpression,
  ceiling: optionalExpression,
  scale: varCode.optional(),
  scaleInput: optionalExpression,
  rateEmployee: optionalExpression,
  rateEmployer: optionalExpression,
  amount: optionalExpression,
  label: payrollLabelsSchema,
  legalReference: reference,
});
export type PayrollComponentDefDto = z.infer<typeof payrollComponentDefSchema>;

export const payrollContentSchema = z.strictObject({
  precision: z.int().min(0).max(6),
  legalReference: z.string().trim().max(2000),
  inputs: z.array(payrollInputDefSchema).max(100),
  constants: z.array(payrollConstantDefSchema).max(300),
  scales: z.array(payrollScaleDefSchema).max(50),
  components: z.array(payrollComponentDefSchema).max(300),
});
export type PayrollContent = z.infer<typeof payrollContentSchema>;

export const payrollIssueSchema = z.object({
  code: z.string(),
  path: z.string(),
  message: z.string(),
  detail: z.string().optional(),
  cycle: z.array(z.string()).optional(),
});
export type PayrollIssue = z.infer<typeof payrollIssueSchema>;

// ---------------------------------------------------------------------------
// Jeux de règles et versions
// ---------------------------------------------------------------------------
export const payrollPackSchema = z.object({
  code: z.string(),
  version: z.string(),
  country: z.string(),
  currency: z.string(),
  label: payrollLabelsSchema,
  effectiveFrom: isoDate,
  legalReference: z.string(),
  /** Déjà installé chez ce client */
  installed: z.boolean(),
  /** L'utilisateur peut installer ce pack (son périmètre couvre le pays) */
  canInstall: z.boolean(),
  /** Installé, mais aucune version du client ne provient de CETTE version du pack */
  updateAvailable: z.boolean(),
});
export type PayrollPackInfo = z.infer<typeof payrollPackSchema>;

export const installPayrollPackSchema = z.strictObject({
  packCode: z.string().regex(/^[A-Z]{2}$/),
  /** Date d'effet de la première version (défaut : celle du pack) */
  effectiveFrom: monthStart.optional(),
});

const userRef = z.object({ id: z.uuid(), displayName: z.string() }).nullable();

export const payrollVersionSummarySchema = z.object({
  id: z.uuid(),
  ruleSetId: z.uuid(),
  versionNumber: z.int(),
  status: z.enum(PAYROLL_VERSION_STATUSES),
  validationStatus: z.enum(PAYROLL_VALIDATION_STATUSES),
  effectiveFrom: isoDate,
  source: z.string(),
  notes: z.string().nullable(),
  publishedAt: z.string().nullable(),
  publishedBy: userRef,
  validatedAt: z.string().nullable(),
  validatedBy: userRef,
  validationComment: z.string().nullable(),
  contentUpdatedBy: userRef,
  updatedAt: z.string(),
  version: z.int(),
});
export type PayrollVersionSummary = z.infer<typeof payrollVersionSummarySchema>;

export const payrollRuleSetSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: payrollLabelsSchema,
  countryCode: z.string(),
  currency: z.string(),
  sourcePack: z.string().nullable(),
  /** Droits de l'utilisateur sur CE pays (périmètre) */
  canManage: z.boolean(),
  canValidate: z.boolean(),
  versions: z.array(payrollVersionSummarySchema),
});
export type PayrollRuleSet = z.infer<typeof payrollRuleSetSchema>;

export const payrollVersionDetailSchema = payrollVersionSummarySchema.extend({
  content: payrollContentSchema,
  /** Anomalies du contenu (vide : publiable) */
  issues: z.array(payrollIssueSchema),
});
export type PayrollVersionDetail = z.infer<typeof payrollVersionDetailSchema>;

export const createPayrollDraftSchema = z
  .strictObject({
    /** Version copiée (défaut : la dernière publiée) */
    fromVersionId: z.uuid().optional(),
    /** Contenu de la DERNIÈRE version du pack pays (mise à jour du pack) */
    fromPack: z.literal(true).optional(),
    effectiveFrom: monthStart,
  })
  .refine((v) => !(v.fromVersionId && v.fromPack), {
    message: 'Une version OU le pack',
    path: ['fromPack'],
  });

export const updatePayrollDraftSchema = z.strictObject({
  content: payrollContentSchema,
  effectiveFrom: monthStart,
  notes: z.string().trim().max(2000).nullable().optional(),
  version: z.int().positive(),
});

export const publishPayrollVersionSchema = z.strictObject({ version: z.int().positive() });
export const validatePayrollVersionSchema = z.strictObject({
  version: z.int().positive(),
  /** Attestation de l'expert (périmètre vérifié, références) */
  comment: z.string().trim().min(10).max(2000),
});

// ---------------------------------------------------------------------------
// Éléments de paie du dossier (salaire = C3, chiffré au repos)
// ---------------------------------------------------------------------------
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Montant positif, 2 décimales au plus')
  .refine((v) => Number(v) > 0, 'Montant positif');
const rate = z
  .string()
  .trim()
  .regex(/^0(\.\d{1,4})?$/, 'Taux entre 0 et 0,5 (4 décimales au plus)')
  .refine((v) => Number(v) <= 0.5, 'Taux entre 0 et 0,5');

export const createPayProfileSchema = z.strictObject({
  validFrom: isoDate,
  baseSalary: money,
  /** Défaut : devise de la société du contrat */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  dependents: z.int().min(0).max(30),
  /** Taux salarial CIMR (0,06 = 6 %) ; 0 = non affilié */
  pensionRate: rate,
  reason: z.string().trim().max(500).optional(),
});
export type CreatePayProfileInput = z.infer<typeof createPayProfileSchema>;

export const payProfileSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  validFrom: isoDate,
  validTo: isoDate.nullable(),
  baseSalary: z.string(),
  currency: z.string(),
  dependents: z.int(),
  pensionRate: z.string(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type PayProfile = z.infer<typeof payProfileSchema>;

/**
 * Élément récurrent propre au collaborateur (prime de transport, de panier…) : montant
 * mensuel (C3, chiffré), daté ; le code est une entrée RECURRING des règles de son pays.
 */
export const createPayItemSchema = z.strictObject({
  code: varCode,
  validFrom: isoDate,
  amount: money,
  reason: z.string().trim().max(500).optional(),
});
export type CreatePayItemInput = z.infer<typeof createPayItemSchema>;

export const endPayItemSchema = z.strictObject({
  /** Premier jour sans l'élément */
  validTo: isoDate,
});

export const payItemSchema = z.object({
  id: z.uuid(),
  employmentId: z.uuid(),
  code: z.string(),
  label: payrollLabelsSchema,
  validFrom: isoDate,
  validTo: isoDate.nullable(),
  amount: z.string(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type PayItem = z.infer<typeof payItemSchema>;

export const payItemsSchema = z.object({
  items: z.array(payItemSchema),
  /** Éléments que les règles de paie du pays permettent de saisir */
  available: z.array(z.object({ code: z.string(), label: payrollLabelsSchema })),
});
export type PayItems = z.infer<typeof payItemsSchema>;

// ---------------------------------------------------------------------------
// Simulation d'un bulletin
// ---------------------------------------------------------------------------
export const payrollSimulationSchema = z.strictObject({
  versionId: z.uuid(),
  /** Mois simulé `AAAA-MM` */
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  /** Contrat dont le dossier fournit les entrées EMPLOYEE ; sinon tout est saisi */
  employmentId: z.uuid().optional(),
  inputs: z.record(varCode, z.union([z.string().max(200), z.boolean(), z.null()])).default({}),
  /** Trace détaillée de chaque sous-expression */
  trace: z.boolean().default(false),
});
export type PayrollSimulationInput = z.input<typeof payrollSimulationSchema>;

const traceEntry = z.object({
  expression: z.string(),
  value: z.union([z.string(), z.boolean(), z.null()]),
});

export const payrollLineSchema = z.object({
  code: z.string(),
  label: payrollLabelsSchema,
  kind: z.enum(PAYROLL_COMPONENT_KINDS),
  order: z.int(),
  base: z.string().nullable(),
  baseBeforeCeiling: z.string().nullable(),
  rateEmployee: z.string().nullable(),
  rateEmployer: z.string().nullable(),
  employeeAmount: z.string(),
  employerAmount: z.string(),
  legalReference: z.string().nullable(),
  /** Ligne de rappel d'un mois clôturé (AAAA-MM), ADR-075 */
  retroOrigin: z.string().optional(),
  /** Régularisation du net d'un bulletin rectifié ou annulé (mois d'origine) */
  correctionOrigin: z.string().optional(),
  explanation: z.object({
    steps: z.array(
      z.object({
        field: z.string(),
        expression: z.string(),
        value: z.union([z.string(), z.boolean(), z.null()]),
        trace: z.array(traceEntry).optional(),
      }),
    ),
    scale: z
      .object({
        code: z.string(),
        mode: z.string(),
        input: z.string(),
        bracket: payrollBracketSchema.nullable(),
        value: z.string(),
      })
      .optional(),
  }),
});
export type PayrollLine = z.infer<typeof payrollLineSchema>;

export const PAYROLL_SIMULATION_WARNINGS = [
  /** Brouillon : contenu susceptible de changer */
  'DRAFT',
  /** La version n'est pas en vigueur pour la période simulée */
  'NOT_EFFECTIVE',
] as const;

export const payrollSimulationResultSchema = z.object({
  versionId: z.uuid(),
  period: z.string(),
  employmentId: z.uuid().nullable(),
  currency: z.string(),
  lines: z.array(payrollLineSchema),
  skipped: z.array(z.string()),
  /** Rubriques désactivées dans la version */
  inactive: z.array(z.string()).default([]),
  totals: z.record(z.enum(PAYROLL_AGGREGATES), z.string()),
  inputs: z.record(z.string(), z.union([z.string(), z.boolean(), z.null()])),
  warnings: z.array(z.enum(PAYROLL_SIMULATION_WARNINGS)),
});
export type PayrollSimulationResult = z.infer<typeof payrollSimulationResultSchema>;

// ---------------------------------------------------------------------------
// Paie réelle (6.10) : périodes, variables du mois, calculs par lots, clôture
// ---------------------------------------------------------------------------
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const PAYROLL_PERIOD_STATUSES = ['OPEN', 'CLOSED'] as const;
export type PayrollPeriodStatus = (typeof PAYROLL_PERIOD_STATUSES)[number];
export const PAYROLL_RUN_STATUSES = [
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'FAILED',
] as const;
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];

/** Règles de période (code dans `errors[0].code` d'une erreur PAYROLL_PERIOD_VIOLATION) */
export const PAYROLL_PERIOD_RULES = [
  /** Période clôturée : plus aucune modification */
  'PERIOD_CLOSED',
  /** Aucune version de règles publiée en vigueur pour ce mois */
  'NO_RULES_IN_FORCE',
  /** Aucun calcul terminé pour la période */
  'RUN_REQUIRED',
  /** Un calcul est déjà en cours */
  'RUN_IN_PROGRESS',
  /** Le dernier calcul comporte des salariés en erreur */
  'RUN_HAS_ERRORS',
  /** Variables, éléments de paie ou absences modifiés depuis le dernier calcul */
  'RUN_STALE',
  /** La version en vigueur a changé depuis le dernier calcul */
  'VERSION_CHANGED',
  /** Pas de règles de paie installées pour le pays de la société */
  'NO_RULE_SET',
  /** Code de variable inconnu, ou fourni par le dossier (non saisissable) */
  'VARIABLE_NOT_ALLOWED',
  /** Contrat hors de la société ou inactif sur le mois */
  'EMPLOYMENT_NOT_IN_PERIOD',
  /** Aucun contrat actif dans la société pour ce mois */
  'NO_EMPLOYMENTS',
  // ---- Rappels et corrections (ADR-075) ----
  /** Des rappels détectés attendent une décision (inclure ou écarter) */
  'RETRO_PENDING',
  /** Rappel déjà payé : plus de décision possible */
  'RETRO_LOCKED',
  /** Opération réservée à une période clôturée */
  'PERIOD_NOT_CLOSED',
  /** Aucun bulletin de ce salarié pour ce mois */
  'NO_PAYSLIP',
  /** Une correction de ce bulletin est déjà en attente */
  'CORRECTION_PENDING',
  /** La correction n'attend pas de décision */
  'CORRECTION_NOT_PENDING',
  /** Le bulletin a changé depuis la demande : refaire la demande */
  'CORRECTION_STALE',
  /** Le recalcul du mois a échoué (données ou règles) */
  'CORRECTION_FAILED',
  /** Réouverture impossible : fichiers produits, période ultérieure clôturée ou corrections */
  'REOPEN_BLOCKED',
  /** Une demande de réouverture est déjà en attente */
  'REOPEN_PENDING',
  /** La demande de réouverture n'attend pas de décision */
  'REOPEN_NOT_PENDING',
] as const;
export type PayrollPeriodRule = (typeof PAYROLL_PERIOD_RULES)[number];

export const createPayrollPeriodSchema = z.strictObject({ companyId: z.uuid(), period: month });

const versionRef = z
  .object({
    id: z.uuid(),
    versionNumber: z.int(),
    validationStatus: z.enum(PAYROLL_VALIDATION_STATUSES),
  })
  .nullable();

export const payrollRunSchema = z.object({
  id: z.uuid(),
  periodId: z.uuid(),
  version: versionRef,
  status: z.enum(PAYROLL_RUN_STATUSES),
  requestedBy: userRef,
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  total: z.int(),
  processed: z.int(),
  failed: z.int(),
  error: z.string().nullable(),
});
export type PayrollRun = z.infer<typeof payrollRunSchema>;

export const payrollPeriodSchema = z.object({
  id: z.uuid(),
  company: z.object({
    id: z.uuid(),
    code: z.string(),
    legalName: z.string(),
    countryCode: z.string(),
  }),
  period: z.string(),
  status: z.enum(PAYROLL_PERIOD_STATUSES),
  currency: z.string(),
  /** Version de règles en vigueur pour le mois (null : aucune publiée) */
  inForce: versionRef,
  lastRun: payrollRunSchema.nullable(),
  /** Le dernier calcul ne reflète plus les données (variables, dossiers, absences) */
  stale: z.boolean(),
  closedAt: z.string().nullable(),
  closedBy: userRef,
  createdAt: z.string(),
});
export type PayrollPeriod = z.infer<typeof payrollPeriodSchema>;

/** Variables saisies d'un contrat pour le mois : null efface la valeur */
export const setPayrollVariablesSchema = z.strictObject({
  employmentId: z.uuid(),
  values: z.record(varCode, z.string().trim().max(200).nullable()),
});

/** Salariés de la période (aucun montant : voir les résultats, lecture C3 journalisée) */
export const payrollPeriodEmployeeSchema = z.object({
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
  hireDate: isoDate,
  terminationDate: isoDate.nullable(),
  /** Variables saisies (null : non lisibles — lecture C3 du dossier requise) */
  variables: z.record(z.string(), z.string()).nullable(),
  result: z
    .object({
      status: z.enum(['OK', 'ERROR']),
      errorCode: z.string().nullable(),
      errorSubject: z.string().nullable(),
    })
    .nullable(),
});
export type PayrollPeriodEmployee = z.infer<typeof payrollPeriodEmployeeSchema>;

/** Origine d'une entrée du calcul : dossier, module Congés, saisie du mois, valeur par défaut */
export const PAYROLL_INPUT_ORIGINS = ['RECORD', 'LEAVE', 'VARIABLE', 'DEFAULT'] as const;

export const payrollResultSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
  status: z.enum(['OK', 'ERROR']),
  errorCode: z.string().nullable(),
  errorSubject: z.string().nullable(),
  totals: z.record(z.enum(PAYROLL_AGGREGATES), z.string()).nullable(),
});
export type PayrollResult = z.infer<typeof payrollResultSchema>;

export const payrollResultDetailSchema = payrollResultSchema.extend({
  currency: z.string(),
  lines: z.array(payrollLineSchema),
  skipped: z.array(z.string()),
  inactive: z.array(z.string()).default([]),
  inputs: z.record(z.string(), z.union([z.string(), z.boolean(), z.null()])),
  origins: z.record(z.string(), z.enum(PAYROLL_INPUT_ORIGINS)),
});
export type PayrollResultDetail = z.infer<typeof payrollResultDetailSchema>;

export const closePayrollPeriodSchema = z.strictObject({ runId: z.uuid() });

/** Cumuls annuels d'un contrat (périodes clôturées) — C3 */
export const payrollCumulativeSchema = z.object({
  year: z.int(),
  periods: z.array(z.string()),
  totals: z.record(z.string(), z.string()),
  components: z.record(z.string(), z.object({ employee: z.string(), employer: z.string() })),
});
export type PayrollCumulative = z.infer<typeof payrollCumulativeSchema>;

// ---------------------------------------------------------------------------
// Jeu de règles créé par le client (sans pack) : vide, copie d'une version, fichier importé
// ---------------------------------------------------------------------------
export const PAYROLL_RULES_FILE_FORMAT = 'ghr-payroll-rules' as const;

/** Fichier d'échange d'un jeu de règles (export / import) */
export const payrollRulesFileSchema = z.object({
  format: z.literal(PAYROLL_RULES_FILE_FORMAT),
  formatVersion: z.literal(1),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  labels: payrollLabelsSchema,
  /** Origine de la version exportée (traçabilité) */
  source: z.string(),
  exportedAt: z.string(),
  content: payrollContentSchema,
});
export type PayrollRulesFile = z.infer<typeof payrollRulesFileSchema>;

export const createPayrollRuleSetSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  /** Défaut : devise du pays */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  labels: payrollLabelsSchema,
  effectiveFrom: monthStart,
  start: z.discriminatedUnion('type', [
    /** Socle minimal : données du dossier et salaire de base ; le reste est à construire */
    z.strictObject({ type: z.literal('EMPTY') }),
    /** Copie d'une version existante (autre pays, par exemple) à adapter */
    z.strictObject({ type: z.literal('COPY'), versionId: z.uuid() }),
    /** Contenu d'un fichier exporté */
    z.strictObject({ type: z.literal('IMPORT'), content: payrollContentSchema }),
  ]),
});
export type CreatePayrollRuleSetInput = z.infer<typeof createPayrollRuleSetSchema>;

// ---------------------------------------------------------------------------
// Bulletins de paie (6.11, ADR-064) : modèle paramétrable par pays ou par société
// ---------------------------------------------------------------------------
export const PAYSLIP_LANGUAGES = ['fr', 'en'] as const;
/** Informations du collaborateur que le modèle peut afficher */
export const PAYSLIP_EMPLOYEE_FIELDS = [
  'employeeNumber',
  'hireDate',
  'seniority',
  'jobTitle',
  'orgUnit',
  'dependents',
  'baseSalary',
  /** N° de sécurité sociale (pièce SOCIAL_SECURITY) : masqué, 4 derniers chiffres */
  'socialSecurityNumber',
] as const;
export type PayslipEmployeeField = (typeof PAYSLIP_EMPLOYEE_FIELDS)[number];

export const payslipTemplateSettingsSchema = z.strictObject({
  language: z.enum(PAYSLIP_LANGUAGES),
  showLogo: z.boolean(),
  /** Base et taux de chaque ligne */
  showBases: z.boolean(),
  showZeroLines: z.boolean(),
  /** Lignes d'information (net imposable, impôt brut…) */
  showInformationLines: z.boolean(),
  showEmployerContributions: z.boolean(),
  showCumulatives: z.boolean(),
  /** Identifiants de l'employeur (N° CNSS, ICE, IF, RC, CNPS…) */
  employerIdentifiers: z
    .array(
      z.strictObject({
        label: z.string().trim().min(1).max(60),
        value: z.string().trim().min(1).max(120),
      }),
    )
    .max(8),
  employeeFields: z.array(z.enum(PAYSLIP_EMPLOYEE_FIELDS)).max(8),
  /** Rubriques jamais affichées (codes des règles de paie) */
  hiddenComponents: z.array(varCode).max(100),
  legalMentions: z.string().trim().max(1500),
  footer: z.string().trim().max(300),
});
export type PayslipTemplateSettings = z.infer<typeof payslipTemplateSettingsSchema>;

/** Réglages appliqués quand aucun modèle n'est défini pour le pays ou la société */
export const DEFAULT_PAYSLIP_SETTINGS: PayslipTemplateSettings = {
  language: 'fr',
  showLogo: true,
  showBases: true,
  showZeroLines: false,
  showInformationLines: true,
  showEmployerContributions: true,
  showCumulatives: true,
  employerIdentifiers: [],
  employeeFields: ['employeeNumber', 'hireDate', 'seniority', 'jobTitle'],
  hiddenComponents: [],
  legalMentions: '',
  footer: '',
};

export const payslipTemplateSchema = z.object({
  id: z.uuid(),
  countryCode: z.string(),
  /** null : modèle du pays (toutes ses sociétés sans modèle propre) */
  company: z.object({ id: z.uuid(), code: z.string(), legalName: z.string() }).nullable(),
  name: z.string(),
  settings: payslipTemplateSettingsSchema,
  canManage: z.boolean(),
  updatedAt: z.string(),
  version: z.int(),
});
export type PayslipTemplate = z.infer<typeof payslipTemplateSchema>;

export const createPayslipTemplateSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  companyId: z.uuid().nullable().default(null),
  name: z.string().trim().min(1).max(120),
  settings: payslipTemplateSettingsSchema,
});
export const updatePayslipTemplateSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  settings: payslipTemplateSettingsSchema,
  version: z.int().positive(),
});
export const previewPayslipSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  companyId: z.uuid().nullable().default(null),
  settings: payslipTemplateSettingsSchema,
});

/** Bulletin disponible dans l'espace du collaborateur (périodes clôturées) */
export const myPayslipSchema = z.object({
  resultId: z.uuid(),
  period: z.string(),
  company: z.object({ code: z.string(), legalName: z.string() }),
  currency: z.string(),
  netPay: z.string(),
  closedAt: z.string(),
  /** Bulletin de la paie, ou bulletin rectificatif (ADR-075) */
  kind: z.enum(['PAYSLIP', 'CORRECTED']).default('PAYSLIP'),
  /** Bulletin remplacé par un rectificatif, ou annulé */
  status: z.enum(['VALID', 'REPLACED', 'CANCELLED']).default('VALID'),
});
export type MyPayslip = z.infer<typeof myPayslipSchema>;
export * from './corrections.js';
export * from './declarations.js';
export * from './exports.js';
export * from './fixed-elements.js';
