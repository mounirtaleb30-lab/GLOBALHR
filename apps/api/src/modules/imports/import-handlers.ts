import {
  ErrorCode,
  GENDERS,
  IMPORT_CLEAR_VALUE,
  type ImportKind,
  type ImportRowError,
  MANUAL_ENTRY_TYPES,
  MARITAL_STATUSES,
  balanceAdjustmentSchema,
  changeAssignmentSchema,
  createContractTypeSchema,
  createDocumentTypeSchema,
  createJobSchema,
  createOrgUnitSchema,
  createTerminationReasonSchema,
  hireEmployeeSchema,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import type { z } from 'zod';
import { DomainError } from '../../core/errors/domain-error.js';
import type { DocumentsService, EmployeesService, LifecycleService } from '../employee/index.js';
import type { LeaveRequestsService } from '../leave/index.js';
import type { OrgReferencesService, StructureService } from '../organization/index.js';
import type { BankAccountsService, PayItemsService, PayProfilesService } from '../payroll/index.js';
import type {
  SkillsService,
  TrainingCatalogService,
  TrainingSessionsService,
} from '../training/index.js';

export type Values = Record<string, string>;

/** Ligne refusée : anomalies rattachées à leurs colonnes */
export class RowError extends Error {
  constructor(readonly errors: ImportRowError[]) {
    super(errors.map((e) => `${e.column ?? '-'}: ${e.code}`).join(', '));
    this.name = 'RowError';
  }
}

export const rowError = (column: string | null, code: string, message: string) =>
  new RowError([{ column, code, message }]);

// ---------------------------------------------------------------------------
// Lecture des valeurs (formats tolérés : dates ISO ou JJ/MM/AAAA, oui/non, 0,8 / 80 %)
// ---------------------------------------------------------------------------
export const text = (v: Values, k: string) => (v[k] ?? '').trim();
export const optional = (v: Values, k: string) => text(v, k) || undefined;

export function parseDate(raw: string, column: string): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const fr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const [y, m, d] = iso
    ? [iso[1]!, iso[2]!, iso[3]!]
    : fr
      ? [fr[3]!, fr[2]!.padStart(2, '0'), fr[1]!.padStart(2, '0')]
      : [];
  const value = y ? `${y}-${m}-${d}` : '';
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!y || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw rowError(column, 'INVALID_DATE', 'Expected date: YYYY-MM-DD or DD/MM/YYYY.');
  }
  return value;
}
export const date = (v: Values, k: string) => (text(v, k) ? parseDate(text(v, k), k) : undefined);

export function parseBoolean(raw: string, column: string): boolean {
  const value = raw.trim().toLowerCase();
  if (['oui', 'yes', 'true', 'vrai', '1', 'o', 'y'].includes(value)) return true;
  if (['non', 'no', 'false', 'faux', '0', 'n'].includes(value)) return false;
  throw rowError(column, 'INVALID_BOOLEAN', 'Expected: oui / non.');
}

/** Temps de travail : 1, 0,8, 0.8 ou 80 % */
export function parseFte(raw: string, column: string): number {
  const percent = raw.trim().endsWith('%');
  const value = Number(raw.replace('%', '').trim().replace(',', '.'));
  const fte = percent ? value / 100 : value;
  if (!Number.isFinite(fte) || fte <= 0 || fte > 1) {
    throw rowError(
      column,
      'INVALID_FTE',
      'Expected working time between 0 and 1 (or 1 % to 100 %).',
    );
  }
  return Math.round(fte * 10_000) / 10_000;
}

/** Nombre décimal (virgule ou point), ex. 4,5 */
export function parseNumber(raw: string, column: string): number {
  const value = Number(raw.trim().replace(',', '.'));
  if (!raw.trim() || !Number.isFinite(value)) {
    throw rowError(column, 'INVALID_VALUE', 'Expected a number (e.g. 4.5).');
  }
  return value;
}

export const choice = <T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  column: string,
) => {
  if (!raw) return undefined;
  const value = raw.toUpperCase() as T;
  if (!allowed.includes(value)) {
    throw rowError(column, 'INVALID_VALUE', `Expected one of: ${allowed.join(', ')}.`);
  }
  return value;
};

export const labelsOf = (v: Values) => ({
  fr: text(v, 'label_fr'),
  ...(text(v, 'label_en') ? { en: text(v, 'label_en') } : {}),
  ...(text(v, 'label_ar') ? { ar: text(v, 'label_ar') } : {}),
});

/** Validation par le schéma de l'API ; anomalies rattachées aux colonnes du fichier */
export function validate<S extends z.ZodType>(
  schema: S,
  input: unknown,
  columns: Record<string, string>,
) {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data as z.infer<S>;
  throw new RowError(
    parsed.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return {
        column: columns[path] ?? columns[String(issue.path[0])] ?? null,
        code: 'INVALID_VALUE',
        message: issue.message,
      };
    }),
  );
}

/**
 * Erreur d'une ligne pour le rapport : règle métier (code de la règle), valeur invalide
 * (colonne d'origine), droits, conflit (élément existant)…
 */
export function toRowErrors(
  error: unknown,
  columns: Record<string, string> = {},
): ImportRowError[] {
  if (error instanceof RowError) return error.errors;
  if (error instanceof DomainError) {
    // Règle métier (structure, formation, paie…) : code de la règle, sans colonne
    if (
      error.fieldErrors?.[0] &&
      (error.code === ErrorCode.ORG_STRUCTURE_VIOLATION || error.fieldErrors[0].path === '')
    ) {
      return [
        { column: null, code: error.fieldErrors[0].code, message: error.detail ?? error.code },
      ];
    }
    if (error.fieldErrors?.length) {
      return error.fieldErrors.map((f) => ({
        column: columns[f.path] ?? null,
        code: error.code,
        message: f.message,
      }));
    }
    return [{ column: null, code: error.code, message: error.detail ?? error.code }];
  }
  // Erreur imprévue : jamais de détail technique dans le rapport
  return [{ column: null, code: ErrorCode.INTERNAL_ERROR, message: 'Unexpected error.' }];
}

// ---------------------------------------------------------------------------
// Résolution des références par code / matricule (dans la transaction de la ligne)
// ---------------------------------------------------------------------------
export async function companyId(tx: TenantTransaction, v: Values) {
  const code = text(v, 'company_code');
  const company = await tx.company.findFirst({ where: { code }, select: { id: true } });
  if (!company) throw rowError('company_code', 'UNKNOWN_REFERENCE', `Unknown company "${code}".`);
  return company.id;
}

type Lookup = (
  tx: TenantTransaction,
  companyId: string,
  code: string,
) => Promise<{ id: string } | null>;
const LOOKUPS: Record<string, Lookup> = {
  unit_code: (tx, c, code) =>
    tx.organizationalUnit.findFirst({ where: { companyId: c, code }, select: { id: true } }),
  parent_code: (tx, c, code) =>
    tx.organizationalUnit.findFirst({ where: { companyId: c, code }, select: { id: true } }),
  establishment_code: (tx, c, code) =>
    tx.establishment.findFirst({ where: { companyId: c, code }, select: { id: true } }),
  cost_center_code: (tx, c, code) =>
    tx.costCenter.findFirst({ where: { companyId: c, code }, select: { id: true } }),
  job_code: (tx, _c, code) => tx.job.findFirst({ where: { code }, select: { id: true } }),
  unit_type_code: (tx, _c, code) =>
    tx.orgUnitType.findFirst({ where: { code }, select: { id: true } }),
  contract_type_code: (tx, _c, code) =>
    tx.contractType.findFirst({ where: { code }, select: { id: true } }),
  leave_type_code: (tx, _c, code) =>
    tx.leaveType.findFirst({ where: { code }, select: { id: true } }),
  manager_employee_number: (tx, c, code) =>
    tx.employment.findFirst({
      where: { companyId: c, employeeNumber: code },
      select: { id: true },
    }),
  employee_number: (tx, c, code) =>
    tx.employment.findFirst({
      where: { companyId: c, employeeNumber: code },
      select: { id: true },
    }),
};

/** Référence facultative : vide → non fournie ; « - » → retirée (changements datés) */
export async function ref(
  tx: TenantTransaction,
  company: string,
  v: Values,
  column: string,
  allowClear = false,
): Promise<string | null | undefined> {
  const code = text(v, column);
  if (!code) return undefined;
  if (code === IMPORT_CLEAR_VALUE) {
    if (allowClear) return null;
    throw rowError(column, 'INVALID_VALUE', 'A value is expected.');
  }
  const found = await LOOKUPS[column]!(tx, company, code);
  if (!found) throw rowError(column, 'UNKNOWN_REFERENCE', `Unknown reference "${code}".`);
  return found.id;
}

// ---------------------------------------------------------------------------
// Opérations par type d'import
// ---------------------------------------------------------------------------
export interface ImportServices {
  employees: EmployeesService;
  lifecycle: LifecycleService;
  documents: DocumentsService;
  references: OrgReferencesService;
  structure: StructureService;
  leave: LeaveRequestsService;
  payProfiles: PayProfilesService;
  payItems: PayItemsService;
  bankAccounts: BankAccountsService;
  catalog: TrainingCatalogService;
  skills: SkillsService;
  sessions: TrainingSessionsService;
  /** Modules activés pour le tenant de l'import (licence) */
  modules: () => Promise<ReadonlySet<string>>;
}

/** Module soumis à licence exigé par un type d'import */
export const IMPORT_KIND_MODULES: Partial<Record<ImportKind, string>> = {
  LEAVE_BALANCES: 'leave',
  TRAINING_DOMAINS: 'training',
  TRAINING_PROVIDERS: 'training',
  TRAINING_REASONS: 'training',
  SKILL_CATEGORIES: 'training',
  SKILLS: 'training',
  TRAINING_COURSES: 'training',
  TRAINING_HISTORY: 'training',
};

/** Types d'import du socle (ADR-056) ; les autres sont déclarés à côté (ADR-079) */
export type BaseImportKind =
  | 'EMPLOYEES'
  | 'ASSIGNMENT_CHANGES'
  | 'ORG_UNITS'
  | 'JOBS'
  | 'CONTRACT_TYPES'
  | 'TERMINATION_REASONS'
  | 'DOCUMENT_TYPES'
  | 'LEAVE_BALANCES';

export interface ImportHandler {
  /** Libellé d'identification de la ligne (rapport) — jamais de donnée confidentielle */
  label(v: Values): string;
  /** Exécute la ligne avec les services métier ; renvoie l'élément créé ou modifié */
  apply(tx: TenantTransaction, v: Values): Promise<string>;
  /** Champ de l'API → colonne du fichier (rapport d'anomalies) */
  columns: Record<string, string>;
}

export const LABEL_COLUMNS = {
  code: 'code',
  'labels.fr': 'label_fr',
  'labels.en': 'label_en',
  'labels.ar': 'label_ar',
  labels: 'label_fr',
};

export const codeLabel = (v: Values) => `${text(v, 'code')} — ${text(v, 'label_fr')}`.slice(0, 200);

/** Libellé d'identification de chaque ligne (rapport) : codes et noms, rien de confidentiel */
export const BASE_IMPORT_LABELS: Record<BaseImportKind, (v: Values) => string> = {
  JOBS: codeLabel,
  CONTRACT_TYPES: codeLabel,
  TERMINATION_REASONS: codeLabel,
  DOCUMENT_TYPES: codeLabel,
  ORG_UNITS: (v) => `${text(v, 'company_code')} / ${codeLabel(v)}`.slice(0, 200),
  EMPLOYEES: (v) =>
    [
      text(v, 'company_code'),
      text(v, 'employee_number'),
      `${text(v, 'first_name')} ${text(v, 'last_name')}`.trim(),
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 200),
  ASSIGNMENT_CHANGES: (v) =>
    [text(v, 'company_code'), text(v, 'employee_number'), text(v, 'effective_date')]
      .join(' · ')
      .slice(0, 200),
  LEAVE_BALANCES: (v) =>
    [
      text(v, 'company_code'),
      text(v, 'employee_number'),
      text(v, 'leave_type_code'),
      text(v, 'year'),
      text(v, 'entry_type'),
    ]
      .join(' · ')
      .slice(0, 200),
};

const LEAVE_BALANCE_COLUMNS = {
  employmentId: 'employee_number',
  leaveTypeId: 'leave_type_code',
  year: 'year',
  entryType: 'entry_type',
  quantity: 'days',
  effectiveDate: 'effective_date',
  comment: 'comment',
};

export function importHandlers(s: ImportServices): Record<BaseImportKind, ImportHandler> {
  return {
    JOBS: {
      label: BASE_IMPORT_LABELS.JOBS,
      columns: LABEL_COLUMNS,
      apply: async (_tx, v) => {
        const input = validate(
          createJobSchema,
          { code: text(v, 'code'), labels: labelsOf(v) },
          LABEL_COLUMNS,
        );
        return (await s.references.createJob(input)).id;
      },
    },
    CONTRACT_TYPES: {
      label: codeLabel,
      columns: { ...LABEL_COLUMNS, isFixedTerm: 'fixed_term' },
      apply: async (_tx, v) => {
        const input = validate(
          createContractTypeSchema,
          {
            code: text(v, 'code'),
            labels: labelsOf(v),
            isFixedTerm: parseBoolean(text(v, 'fixed_term'), 'fixed_term'),
          },
          LABEL_COLUMNS,
        );
        return (await s.lifecycle.createContractType(input)).id;
      },
    },
    TERMINATION_REASONS: {
      label: codeLabel,
      columns: { ...LABEL_COLUMNS, countryCode: 'country_code' },
      apply: async (_tx, v) => {
        const country = text(v, 'country_code').toUpperCase();
        const input = validate(
          createTerminationReasonSchema,
          { code: text(v, 'code'), labels: labelsOf(v), countryCode: country || null },
          { ...LABEL_COLUMNS, countryCode: 'country_code' },
        );
        return (await s.lifecycle.createTerminationReason(input)).id;
      },
    },
    DOCUMENT_TYPES: {
      label: codeLabel,
      columns: { ...LABEL_COLUMNS, defaultConfidentiality: 'default_confidentiality' },
      apply: async (_tx, v) => {
        const input = validate(
          createDocumentTypeSchema,
          {
            code: text(v, 'code'),
            labels: labelsOf(v),
            defaultConfidentiality: text(v, 'default_confidentiality').toUpperCase(),
            requiresExpiry: text(v, 'requires_expiry')
              ? parseBoolean(text(v, 'requires_expiry'), 'requires_expiry')
              : false,
          },
          { ...LABEL_COLUMNS, defaultConfidentiality: 'default_confidentiality' },
        );
        return (await s.documents.createDocumentType(input)).id;
      },
    },
    ORG_UNITS: {
      label: BASE_IMPORT_LABELS.ORG_UNITS,
      columns: {
        ...LABEL_COLUMNS,
        validFrom: 'valid_from',
        parentId: 'parent_code',
        unitTypeId: 'unit_type_code',
        costCenterId: 'cost_center_code',
      },
      apply: async (tx, v) => {
        const company = await companyId(tx, v);
        const unitTypeId = await ref(tx, company, v, 'unit_type_code');
        if (!unitTypeId) throw rowError('unit_type_code', 'REQUIRED', 'A unit type is required.');
        const input = validate(
          createOrgUnitSchema,
          {
            companyId: company,
            code: text(v, 'code'),
            labels: labelsOf(v),
            unitTypeId,
            parentId: (await ref(tx, company, v, 'parent_code')) ?? null,
            costCenterId: (await ref(tx, company, v, 'cost_center_code')) ?? null,
            validFrom: date(v, 'valid_from'),
          },
          { ...LABEL_COLUMNS, validFrom: 'valid_from' },
        );
        return (await s.structure.create(input)).id;
      },
    },
    EMPLOYEES: {
      label: BASE_IMPORT_LABELS.EMPLOYEES,
      columns: EMPLOYEE_COLUMNS,
      apply: async (tx, v) => {
        const company = await companyId(tx, v);
        const contractTypeId = await ref(tx, company, v, 'contract_type_code');
        const input = validate(
          hireEmployeeSchema,
          {
            companyId: company,
            employeeNumber: optional(v, 'employee_number'),
            firstName: text(v, 'first_name'),
            lastName: text(v, 'last_name'),
            preferredName: optional(v, 'preferred_name') ?? null,
            birthLastName: optional(v, 'birth_last_name') ?? null,
            nationalityCode: optional(v, 'nationality_code')?.toUpperCase() ?? null,
            // Données confidentielles (C2) : envoyées seulement si renseignées
            ...(text(v, 'birth_date') ? { birthDate: date(v, 'birth_date') } : {}),
            ...(text(v, 'gender')
              ? { gender: choice(optional(v, 'gender'), GENDERS, 'gender') }
              : {}),
            ...(text(v, 'marital_status')
              ? {
                  maritalStatus: choice(
                    optional(v, 'marital_status'),
                    MARITAL_STATUSES,
                    'marital_status',
                  ),
                }
              : {}),
            ...(text(v, 'personal_email') ? { personalEmail: text(v, 'personal_email') } : {}),
            ...(text(v, 'personal_phone') ? { personalPhone: text(v, 'personal_phone') } : {}),
            hireDate: date(v, 'hire_date'),
            seniorityDate: date(v, 'seniority_date'),
            assignment: {
              orgUnitId: (await ref(tx, company, v, 'unit_code')) ?? null,
              establishmentId: (await ref(tx, company, v, 'establishment_code')) ?? null,
              managerEmploymentId: (await ref(tx, company, v, 'manager_employee_number')) ?? null,
              costCenterId: (await ref(tx, company, v, 'cost_center_code')) ?? null,
              jobId: (await ref(tx, company, v, 'job_code')) ?? null,
              fte: text(v, 'fte') ? parseFte(text(v, 'fte'), 'fte') : 1,
            },
            ...(contractTypeId
              ? {
                  contract: {
                    contractTypeId,
                    endDate: date(v, 'contract_end_date') ?? null,
                    probationEndDate: date(v, 'probation_end_date') ?? null,
                  },
                }
              : {}),
          },
          EMPLOYEE_COLUMNS,
        );
        return (await s.employees.hire(input)).id;
      },
    },
    ASSIGNMENT_CHANGES: {
      label: BASE_IMPORT_LABELS.ASSIGNMENT_CHANGES,
      columns: { effectiveDate: 'effective_date', ...ASSIGNMENT_COLUMNS },
      apply: async (tx, v) => {
        const company = await companyId(tx, v);
        const employmentId = await ref(tx, company, v, 'employee_number');
        if (!employmentId)
          throw rowError('employee_number', 'REQUIRED', 'An employee number is required.');
        const changes = {
          orgUnitId: await ref(tx, company, v, 'unit_code', true),
          establishmentId: await ref(tx, company, v, 'establishment_code', true),
          managerEmploymentId: await ref(tx, company, v, 'manager_employee_number', true),
          costCenterId: await ref(tx, company, v, 'cost_center_code', true),
          jobId: await ref(tx, company, v, 'job_code', true),
          fte: text(v, 'fte') ? parseFte(text(v, 'fte'), 'fte') : undefined,
        };
        const provided = Object.fromEntries(
          Object.entries(changes).filter(([, x]) => x !== undefined),
        );
        if (Object.keys(provided).length === 0) {
          throw rowError(null, 'NO_CHANGE', 'The row changes nothing.');
        }
        const input = validate(
          changeAssignmentSchema,
          { effectiveDate: date(v, 'effective_date'), ...provided },
          { effectiveDate: 'effective_date', ...ASSIGNMENT_COLUMNS },
        );
        return (await s.employees.changeAssignment(employmentId, input)).id;
      },
    },
    /** Reprise des soldes : même règle qu'une écriture manuelle (droits, SoD, audit) */
    LEAVE_BALANCES: {
      label: BASE_IMPORT_LABELS.LEAVE_BALANCES,
      columns: LEAVE_BALANCE_COLUMNS,
      apply: async (tx, v) => {
        if (!(await s.modules()).has('leave')) {
          throw rowError(null, ErrorCode.MODULE_DISABLED, 'The leave module is not enabled.');
        }
        const company = await companyId(tx, v);
        const employmentId = await ref(tx, company, v, 'employee_number');
        if (!employmentId) {
          throw rowError('employee_number', 'REQUIRED', 'An employee number is required.');
        }
        const leaveTypeId = await ref(tx, company, v, 'leave_type_code');
        if (!leaveTypeId)
          throw rowError('leave_type_code', 'REQUIRED', 'A leave type is required.');
        const input = validate(
          balanceAdjustmentSchema,
          {
            employmentId,
            leaveTypeId,
            year: parseNumber(text(v, 'year'), 'year'),
            entryType: choice(optional(v, 'entry_type'), MANUAL_ENTRY_TYPES, 'entry_type'),
            quantity: parseNumber(text(v, 'days'), 'days'),
            effectiveDate: date(v, 'effective_date'),
            comment: text(v, 'comment'),
          },
          LEAVE_BALANCE_COLUMNS,
        );
        await s.leave.adjust(input);
        return employmentId;
      },
    },
  };
}

export const ASSIGNMENT_COLUMNS = {
  orgUnitId: 'unit_code',
  establishmentId: 'establishment_code',
  managerEmploymentId: 'manager_employee_number',
  costCenterId: 'cost_center_code',
  jobId: 'job_code',
  fte: 'fte',
};

export const EMPLOYEE_COLUMNS: Record<string, string> = {
  companyId: 'company_code',
  employeeNumber: 'employee_number',
  firstName: 'first_name',
  lastName: 'last_name',
  preferredName: 'preferred_name',
  birthLastName: 'birth_last_name',
  nationalityCode: 'nationality_code',
  birthDate: 'birth_date',
  gender: 'gender',
  maritalStatus: 'marital_status',
  personalEmail: 'personal_email',
  personalPhone: 'personal_phone',
  hireDate: 'hire_date',
  seniorityDate: 'seniority_date',
  ...Object.fromEntries(Object.entries(ASSIGNMENT_COLUMNS).map(([k, c]) => [`assignment.${k}`, c])),
  'contract.contractTypeId': 'contract_type_code',
  'contract.endDate': 'contract_end_date',
  'contract.probationEndDate': 'probation_end_date',
};
