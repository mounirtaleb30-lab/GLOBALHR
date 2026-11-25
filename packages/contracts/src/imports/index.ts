import { z } from 'zod';

/**
 * Imports de masse (T5-05 / EXF-10, ADR-056) : fichier CSV ou Excel → lignes stockées →
 * SIMULATION (vraies règles, rien n'est conservé) → exécution ligne par ligne, rapport
 * d'anomalies, reprise après interruption et relance des lignes en échec.
 */
export const IMPORT_KINDS = [
  'EMPLOYEES',
  'ASSIGNMENT_CHANGES',
  'ORG_UNITS',
  'JOBS',
  'CONTRACT_TYPES',
  'TERMINATION_REASONS',
  'DOCUMENT_TYPES',
  'LEAVE_BALANCES',
  /** Dossier complet (ADR-079) : création OU mise à jour par matricule, paie, banque, pièces… */
  'EMPLOYEE_RECORDS',
  'TRAINING_DOMAINS',
  'TRAINING_PROVIDERS',
  'TRAINING_REASONS',
  'SKILL_CATEGORIES',
  'SKILLS',
  'TRAINING_COURSES',
  /** Reprise des formations suivies (sessions passées, résultats, compétences acquises) */
  'TRAINING_HISTORY',
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_COLUMN_GROUPS = [
  'IDENTITY',
  'EMPLOYMENT',
  'CONTRACT',
  'PAY',
  'FIXED_ELEMENTS',
  'BANK',
  'IDENTITY_DOCUMENT',
  'CUSTOM',
] as const;
export type ImportColumnGroup = (typeof IMPORT_COLUMN_GROUPS)[number];

export interface ImportColumn {
  /** En-tête attendu (insensible à la casse et aux espaces) */
  key: string;
  required: boolean;
  /** Valeur d'exemple du modèle */
  example: string;
  /** Rubrique du guide (dossier complet) */
  group?: ImportColumnGroup | undefined;
  /** Colonne propre au client (élément fixe, champ personnalisé) : libellés affichés */
  labels?: Record<string, string> | undefined;
}

const col = (
  key: string,
  required: boolean,
  example: string,
  group?: ImportColumnGroup,
): ImportColumn => ({ key, required, example, ...(group ? { group } : {}) });
const labelColumns = (fr: string, en: string, ar: string) => [
  col('label_fr', true, fr),
  col('label_en', false, en),
  col('label_ar', false, ar),
];

/**
 * Dossier complet : une ligne par personne. Matricule connu dans la société → mise à jour
 * (seules les colonnes renseignées changent, à la date d'effet) ; sinon → embauche. Colonnes
 * propres au client ajoutées par l'API : `item_<code>` (éléments fixes de paie) et
 * `custom_<clé>` (champs personnalisés du dossier).
 */
const recordColumns: ImportColumn[] = [
  col('company_code', true, 'MA01', 'EMPLOYMENT'),
  col('employee_number', false, '000123', 'EMPLOYMENT'),
  col('effective_date', false, '2026-01-01', 'EMPLOYMENT'),
  col('first_name', false, 'Salma', 'IDENTITY'),
  col('last_name', false, 'Bennani', 'IDENTITY'),
  col('preferred_name', false, '', 'IDENTITY'),
  col('birth_last_name', false, '', 'IDENTITY'),
  col('nationality_code', false, 'MA', 'IDENTITY'),
  col('birth_date', false, '1990-04-12', 'IDENTITY'),
  col('gender', false, 'FEMALE', 'IDENTITY'),
  col('marital_status', false, 'MARRIED', 'IDENTITY'),
  col('personal_email', false, 'salma@example.com', 'IDENTITY'),
  col('personal_phone', false, '+212600000000', 'IDENTITY'),
  col('hire_date', false, '2024-01-15', 'EMPLOYMENT'),
  col('seniority_date', false, '', 'EMPLOYMENT'),
  col('unit_code', false, 'RH', 'EMPLOYMENT'),
  col('establishment_code', false, 'CASA', 'EMPLOYMENT'),
  col('manager_employee_number', false, '000045', 'EMPLOYMENT'),
  col('cost_center_code', false, '', 'EMPLOYMENT'),
  col('job_code', false, 'CHARGE_RH', 'EMPLOYMENT'),
  col('fte', false, '1', 'EMPLOYMENT'),
  col('contract_type_code', false, 'CDI', 'CONTRACT'),
  col('contract_end_date', false, '', 'CONTRACT'),
  col('probation_end_date', false, '2024-04-15', 'CONTRACT'),
  col('base_salary', false, '9500.00', 'PAY'),
  col('currency', false, 'MAD', 'PAY'),
  col('dependents', false, '2', 'PAY'),
  col('pension_rate', false, '0.06', 'PAY'),
  col('bank_scheme', false, 'IBAN', 'BANK'),
  col('bank_account', false, 'MA64011519000001205000534921', 'BANK'),
  col('bank_bic', false, 'BCMAMAMC', 'BANK'),
  col('bank_holder_name', false, 'Salma Bennani', 'BANK'),
  col('bank_name', false, 'Banque exemple', 'BANK'),
  col('id_type', false, 'NATIONAL_ID', 'IDENTITY_DOCUMENT'),
  col('id_number', false, 'AB123456', 'IDENTITY_DOCUMENT'),
  col('id_country', false, 'MA', 'IDENTITY_DOCUMENT'),
  col('id_expiry_date', false, '2030-05-31', 'IDENTITY_DOCUMENT'),
];

/**
 * Colonnes de chaque import (modèle téléchargeable). Références par CODE (société, unité,
 * poste…) et par MATRICULE (manager, collaborateur) — jamais par identifiant technique.
 * Données restreintes (C3 : pièces d'identité) exclues des imports.
 */
export const IMPORT_COLUMNS: Record<ImportKind, ImportColumn[]> = {
  EMPLOYEES: [
    col('company_code', true, 'MA01'),
    col('employee_number', false, '000123'),
    col('first_name', true, 'Salma'),
    col('last_name', true, 'Bennani'),
    col('preferred_name', false, ''),
    col('birth_last_name', false, ''),
    col('nationality_code', false, 'MA'),
    col('birth_date', false, '1990-04-12'),
    col('gender', false, 'FEMALE'),
    col('marital_status', false, 'MARRIED'),
    col('personal_email', false, 'salma@example.com'),
    col('personal_phone', false, '+212600000000'),
    col('hire_date', true, '2024-01-15'),
    col('seniority_date', false, ''),
    col('unit_code', false, 'RH'),
    col('establishment_code', false, 'CASA'),
    col('manager_employee_number', false, '000045'),
    col('cost_center_code', false, ''),
    col('job_code', false, 'CHARGE_RH'),
    col('fte', false, '1'),
    col('contract_type_code', false, 'CDI'),
    col('contract_end_date', false, ''),
    col('probation_end_date', false, '2024-04-15'),
  ],
  ASSIGNMENT_CHANGES: [
    col('company_code', true, 'MA01'),
    col('employee_number', true, '000123'),
    col('effective_date', true, '2026-01-01'),
    col('unit_code', false, 'FIN'),
    col('establishment_code', false, ''),
    col('manager_employee_number', false, '000045'),
    col('cost_center_code', false, ''),
    col('job_code', false, ''),
    col('fte', false, '0.8'),
  ],
  ORG_UNITS: [
    col('company_code', true, 'MA01'),
    col('code', true, 'RH'),
    ...labelColumns('Ressources humaines', 'Human resources', 'الموارد البشرية'),
    col('unit_type_code', true, 'DEP'),
    col('parent_code', false, 'DG'),
    col('cost_center_code', false, ''),
    col('valid_from', true, '2024-01-01'),
  ],
  JOBS: [
    col('code', true, 'CHARGE_RH'),
    ...labelColumns('Chargé RH', 'HR officer', 'مكلف بالموارد البشرية'),
  ],
  CONTRACT_TYPES: [
    col('code', true, 'CDD'),
    ...labelColumns('Contrat à durée déterminée', 'Fixed-term contract', 'عقد محدد المدة'),
    col('fixed_term', true, 'oui'),
  ],
  TERMINATION_REASONS: [
    col('code', true, 'DEMISSION'),
    ...labelColumns('Démission', 'Resignation', 'استقالة'),
    col('country_code', false, ''),
  ],
  DOCUMENT_TYPES: [
    col('code', true, 'CONTRAT_SIGNE'),
    ...labelColumns('Contrat signé', 'Signed contract', 'عقد موقع'),
    col('default_confidentiality', true, 'C1'),
    col('requires_expiry', false, 'non'),
  ],
  /** Reprise des soldes : une écriture justifiée par ligne (acquisition, report, régularisation) */
  LEAVE_BALANCES: [
    col('company_code', true, 'MA01'),
    col('employee_number', true, '000123'),
    col('leave_type_code', true, 'CP'),
    col('year', true, '2026'),
    col('entry_type', true, 'CARRY_OVER'),
    col('days', true, '4.5'),
    col('effective_date', true, '2026-01-01'),
    col('comment', true, 'Reprise du solde au 31/12/2025'),
  ],
  EMPLOYEE_RECORDS: recordColumns,
  TRAINING_DOMAINS: [
    col('code', true, 'INFORMATIQUE'),
    ...labelColumns('Informatique', 'IT', 'المعلوميات'),
  ],
  TRAINING_PROVIDERS: [
    col('name', true, 'Institut Atlas'),
    col('type', true, 'EXTERNAL'),
    col('email', false, 'contact@atlas.example'),
    col('phone', false, '+212522000000'),
    col('registration_number', false, 'OF-2024-118'),
    col('notes', false, ''),
  ],
  TRAINING_REASONS: [
    col('code', true, 'REGLEMENTAIRE'),
    ...labelColumns('Obligation réglementaire', 'Regulatory requirement', 'التزام تنظيمي'),
    col('requires_details', false, 'non'),
  ],
  SKILL_CATEGORIES: [
    col('code', true, 'BUREAUTIQUE'),
    ...labelColumns('Bureautique', 'Office tools', 'المكتبيات'),
    col('kind', true, 'TECHNICAL'),
  ],
  SKILLS: [
    col('code', true, 'EXCEL'),
    ...labelColumns('Excel', 'Excel', 'إكسل'),
    col('category_code', true, 'BUREAUTIQUE'),
    col('description', false, ''),
  ],
  /** Compétences visées : « CODE:niveau » séparés par « ; » (niveau 1 à 4) */
  TRAINING_COURSES: [
    col('code', true, 'EXCEL_AVANCE'),
    col('title', true, 'Excel avancé'),
    col('description', false, ''),
    col('objectives', false, 'Tableaux croisés, formules'),
    col('domain_code', false, 'INFORMATIQUE'),
    col('provider_name', false, 'Institut Atlas'),
    col('modality', true, 'IN_PERSON'),
    col('duration_hours', true, '14'),
    col('indicative_cost', false, '3500'),
    col('currency_code', false, 'MAD'),
    col('skills', false, 'EXCEL:3'),
  ],
  /** Une ligne par participant ; les lignes d'une même session (formation, société, dates) sont regroupées */
  TRAINING_HISTORY: [
    col('company_code', true, 'MA01'),
    col('employee_number', true, '000123'),
    col('course_code', true, 'EXCEL_AVANCE'),
    col('start_date', true, '2025-03-10'),
    col('end_date', true, '2025-03-11'),
    col('hours_attended', false, '14'),
    col('result', false, 'PASSED'),
    col('cost', false, '3500'),
    col('trainer_name', false, ''),
    col('location', false, 'Casablanca'),
  ],
};

/** Colonnes propres au client du dossier complet */
export const IMPORT_ITEM_PREFIX = 'item_';
export const IMPORT_CUSTOM_PREFIX = 'custom_';

/**
 * Types dont les lignes stockées contiennent des données restreintes (salaire, banque, pièce
 * d'identité) : valeurs CHIFFRÉES au repos dans la file d'import
 */
export const IMPORT_ENCRYPTED_KINDS: readonly ImportKind[] = ['EMPLOYEE_RECORDS'];

export type ImportPermission = 'employee.import:manage' | 'training.import:manage';

/** Permission exigée pour déposer, suivre et exécuter chaque type d'import */
export const IMPORT_KIND_PERMISSIONS: Record<ImportKind, ImportPermission> = {
  EMPLOYEES: 'employee.import:manage',
  ASSIGNMENT_CHANGES: 'employee.import:manage',
  ORG_UNITS: 'employee.import:manage',
  JOBS: 'employee.import:manage',
  CONTRACT_TYPES: 'employee.import:manage',
  TERMINATION_REASONS: 'employee.import:manage',
  DOCUMENT_TYPES: 'employee.import:manage',
  LEAVE_BALANCES: 'employee.import:manage',
  EMPLOYEE_RECORDS: 'employee.import:manage',
  TRAINING_DOMAINS: 'training.import:manage',
  TRAINING_PROVIDERS: 'training.import:manage',
  TRAINING_REASONS: 'training.import:manage',
  SKILL_CATEGORIES: 'training.import:manage',
  SKILLS: 'training.import:manage',
  TRAINING_COURSES: 'training.import:manage',
  TRAINING_HISTORY: 'training.import:manage',
};

/** Familles d'imports (sélecteur), dans l'ordre d'affichage */
export const IMPORT_FAMILIES: { code: 'HR' | 'TRAINING'; kinds: ImportKind[] }[] = [
  {
    code: 'HR',
    kinds: [
      'EMPLOYEE_RECORDS',
      'EMPLOYEES',
      'ASSIGNMENT_CHANGES',
      'ORG_UNITS',
      'JOBS',
      'CONTRACT_TYPES',
      'TERMINATION_REASONS',
      'DOCUMENT_TYPES',
      'LEAVE_BALANCES',
    ],
  },
  {
    code: 'TRAINING',
    kinds: [
      'TRAINING_DOMAINS',
      'TRAINING_PROVIDERS',
      'TRAINING_REASONS',
      'SKILL_CATEGORIES',
      'SKILLS',
      'TRAINING_COURSES',
      'TRAINING_HISTORY',
    ],
  },
];

export const importColumnSchema = z.object({
  key: z.string(),
  required: z.boolean(),
  example: z.string(),
  group: z.enum(IMPORT_COLUMN_GROUPS).optional(),
  labels: z.record(z.string(), z.string()).optional(),
});
export const importColumnsQuerySchema = z.strictObject({ kind: z.enum(IMPORT_KINDS) });

/** Dans une colonne d'affectation (changements datés) : retire la valeur */
export const IMPORT_CLEAR_VALUE = '-';
export const IMPORT_MAX_ROWS = 5000;
export const IMPORT_MAX_FILE_MB = 5;

export const IMPORT_STATUSES = [
  'SIMULATING',
  'SIMULATED',
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'CANCELLED',
  'FAILED',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/**
 * PENDING : à simuler ; VALID / INVALID : résultat de la simulation ; APPLIED / FAILED :
 * résultat de l'exécution ; SKIPPED : ligne invalide non exécutée (ou import annulé)
 */
export const IMPORT_ROW_STATUSES = [
  'PENDING',
  'VALID',
  'INVALID',
  'APPLIED',
  'FAILED',
  'SKIPPED',
] as const;
export type ImportRowStatus = (typeof IMPORT_ROW_STATUSES)[number];

export const createImportQuerySchema = z.strictObject({ kind: z.enum(IMPORT_KINDS) });

export const importRowErrorSchema = z.object({
  /** Colonne concernée (absente : erreur générale de la ligne) */
  column: z.string().nullable(),
  /** Code stable traduit par l'interface (règle métier, valeur invalide…) */
  code: z.string(),
  message: z.string(),
});
export type ImportRowError = z.infer<typeof importRowErrorSchema>;

export const importJobSchema = z.object({
  id: z.uuid(),
  kind: z.enum(IMPORT_KINDS),
  status: z.enum(IMPORT_STATUSES),
  fileName: z.string(),
  totalRows: z.number().int(),
  counts: z.record(z.enum(IMPORT_ROW_STATUSES), z.number().int()),
  createdBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
  simulatedAt: z.iso.datetime().nullable(),
  startedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  /** Erreur interne ayant interrompu l'import (FAILED) */
  error: z.string().nullable(),
});
export type ImportJobDto = z.infer<typeof importJobSchema>;

export const importRowsQuerySchema = z.object({
  status: z.enum(IMPORT_ROW_STATUSES).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const importRowSchema = z.object({
  rowNumber: z.number().int(),
  /** Libellé d'identification de la ligne (code, nom…) — pas de donnée confidentielle */
  label: z.string(),
  status: z.enum(IMPORT_ROW_STATUSES),
  errors: z.array(importRowErrorSchema),
  /** Élément créé ou modifié (collaborateur, unité…) */
  entityId: z.uuid().nullable(),
});
export type ImportRowDto = z.infer<typeof importRowSchema>;
