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
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface ImportColumn {
  /** En-tête attendu (insensible à la casse et aux espaces) */
  key: string;
  required: boolean;
  /** Valeur d'exemple du modèle */
  example: string;
}

const col = (key: string, required: boolean, example: string): ImportColumn => ({
  key,
  required,
  example,
});
const labelColumns = (fr: string, en: string, ar: string) => [
  col('label_fr', true, fr),
  col('label_en', false, en),
  col('label_ar', false, ar),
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
};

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
