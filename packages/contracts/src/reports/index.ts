import { z } from 'zod';
import { GENDERS, MARITAL_STATUSES } from '../employee/index.js';
import type { PermissionCode } from '../iam/permissions.js';

/**
 * Rapports personnalisés (ADR-078) — requêteur sans code sur une COUCHE SÉMANTIQUE : chaque
 * source de données (collaborateurs, absences, paie…) déclare une liste fermée de champs, leur
 * type et leur sensibilité. Un rapport n'est qu'une définition (colonnes, filtres, tri,
 * regroupements, tableau croisé, graphique) : il est TOUJOURS calculé avec les droits de la
 * personne qui l'ouvre (permission de la source et périmètre) ; un champ C2 exige la lecture
 * des données sensibles, un champ C3 la lecture restreinte.
 */

// ---------------------------------------------------------------------------
// Sources et champs
// ---------------------------------------------------------------------------
export const REPORT_DATASETS = [
  'EMPLOYEES',
  'ABSENCES',
  'LEAVE_BALANCES',
  'OVERTIME',
  'PAYROLL',
  'TRAINING',
  'REVIEWS',
  'TALENT',
  'APPLICATIONS',
] as const;
export type ReportDataset = (typeof REPORT_DATASETS)[number];

export type ReportFieldType = 'TEXT' | 'NUMBER' | 'AMOUNT' | 'DATE' | 'BOOLEAN' | 'ENUM';
export type ReportSensitivity = 'C1' | 'C2' | 'C3';
export interface ReportFieldDefinition {
  type: ReportFieldType;
  sensitivity: ReportSensitivity;
  /** Valeurs possibles (ENUM) : codes traduits par l'interface */
  values?: readonly string[];
}
const f = (
  type: ReportFieldType,
  sensitivity: ReportSensitivity = 'C1',
  values?: readonly string[],
): ReportFieldDefinition => ({ type, sensitivity, ...(values ? { values } : {}) });

export const REPORT_EMPLOYMENT_STATUSES = ['ACTIVE', 'LEFT', 'FUTURE'] as const;

/** Champs du collaborateur, communs aux sources qui portent sur un emploi */
const PERSON = {
  EMPLOYEE_NUMBER: f('TEXT'),
  LAST_NAME: f('TEXT'),
  FIRST_NAME: f('TEXT'),
  FULL_NAME: f('TEXT'),
  COMPANY: f('TEXT'),
  COUNTRY: f('TEXT'),
  ESTABLISHMENT: f('TEXT'),
  ORG_UNIT: f('TEXT'),
  JOB: f('TEXT'),
  MANAGER: f('TEXT'),
  CONTRACT_TYPE: f('TEXT'),
  HIRE_DATE: f('DATE'),
  SENIORITY_YEARS: f('NUMBER'),
  EMPLOYMENT_STATUS: f('ENUM', 'C1', REPORT_EMPLOYMENT_STATUSES),
  FTE: f('NUMBER'),
  GENDER: f('ENUM', 'C2', GENDERS),
  AGE: f('NUMBER', 'C2'),
} as const;

export interface ReportDatasetDefinition {
  /** Permission de la source : lignes = dossiers / éléments accessibles avec elle */
  permission: PermissionCode;
  module?: string;
  /** Champ daté sur lequel porte la période (sources d'événements) */
  periodField?: string;
  /** Lignes rattachées à un emploi (filtre « présents / tous » possible) */
  employee: boolean;
  fields: Record<string, ReportFieldDefinition>;
}

export const REPORT_DATASET_DEFINITIONS = {
  EMPLOYEES: {
    permission: 'employee.record:read',
    employee: true,
    fields: {
      ...PERSON,
      SENIORITY_DATE: f('DATE'),
      TERMINATION_DATE: f('DATE'),
      TERMINATION_REASON: f('TEXT'),
      CONTRACT_END_DATE: f('DATE'),
      NEXT_WORK_ANNIVERSARY: f('DATE'),
      BIRTH_DATE: f('DATE', 'C2'),
      NEXT_BIRTHDAY: f('DATE', 'C2'),
      NATIONALITY: f('TEXT', 'C2'),
      MARITAL_STATUS: f('ENUM', 'C2', MARITAL_STATUSES),
      PERSONAL_EMAIL: f('TEXT', 'C2'),
      PERSONAL_PHONE: f('TEXT', 'C2'),
    },
  },
  ABSENCES: {
    permission: 'leave.request:read',
    module: 'leave',
    periodField: 'START_DATE',
    employee: true,
    fields: {
      ...PERSON,
      LEAVE_TYPE: f('TEXT'),
      LEAVE_CATEGORY: f('ENUM', 'C1', [
        'ANNUAL',
        'SICK',
        'EXCEPTIONAL',
        'UNPAID',
        'RECOVERY',
        'AUTHORIZATION',
      ]),
      START_DATE: f('DATE'),
      END_DATE: f('DATE'),
      DAYS: f('NUMBER'),
      REQUEST_STATUS: f('ENUM', 'C1', ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED']),
      DIRECT_ENTRY: f('BOOLEAN'),
      REQUESTED_AT: f('DATE'),
    },
  },
  LEAVE_BALANCES: {
    permission: 'leave.request:read',
    module: 'leave',
    employee: true,
    fields: {
      ...PERSON,
      LEAVE_TYPE: f('TEXT'),
      PERIOD_START: f('DATE'),
      PERIOD_END: f('DATE'),
      BALANCE: f('NUMBER'),
    },
  },
  OVERTIME: {
    permission: 'time.overtime:read',
    module: 'time',
    periodField: 'WEEK_START',
    employee: true,
    fields: {
      ...PERSON,
      WEEK_START: f('DATE'),
      PAY_PERIOD: f('TEXT'),
      WORKED_HOURS: f('NUMBER'),
      OVERTIME_HOURS: f('NUMBER'),
      APPROVED_HOURS: f('NUMBER'),
      WEEK_STATUS: f('ENUM', 'C1', ['PENDING', 'APPROVED', 'REJECTED']),
      COMPENSATION: f('ENUM', 'C1', ['PAY', 'REST']),
    },
  },
  PAYROLL: {
    permission: 'payroll.payslip:read',
    module: 'payroll',
    periodField: 'PAY_MONTH',
    employee: true,
    fields: {
      ...PERSON,
      PAY_MONTH: f('DATE'),
      PAY_PERIOD: f('TEXT'),
      CURRENCY: f('TEXT'),
      GROSS: f('AMOUNT', 'C3'),
      GROSS_TAXABLE: f('AMOUNT', 'C3'),
      EMPLOYEE_CONTRIBUTIONS: f('AMOUNT', 'C3'),
      EMPLOYER_CONTRIBUTIONS: f('AMOUNT', 'C3'),
      TAXES: f('AMOUNT', 'C3'),
      NET_PAY: f('AMOUNT', 'C3'),
      EMPLOYER_COST: f('AMOUNT', 'C3'),
    },
  },
  TRAINING: {
    permission: 'training.request:read',
    module: 'training',
    periodField: 'SESSION_END',
    employee: true,
    fields: {
      ...PERSON,
      COURSE: f('TEXT'),
      TRAINING_DOMAIN: f('TEXT'),
      SESSION: f('TEXT'),
      SESSION_START: f('DATE'),
      SESSION_END: f('DATE'),
      HOURS: f('NUMBER'),
      PARTICIPANT_STATUS: f('ENUM', 'C1', ['REGISTERED', 'ATTENDED', 'ABSENT', 'CANCELLED']),
      RESULT: f('ENUM', 'C1', ['PASSED', 'FAILED']),
    },
  },
  REVIEWS: {
    permission: 'performance.review:read',
    module: 'performance',
    periodField: 'DUE_DATE',
    employee: true,
    fields: {
      ...PERSON,
      CAMPAIGN: f('TEXT'),
      CAMPAIGN_YEAR: f('NUMBER'),
      REVIEW_STATUS: f('ENUM', 'C1', [
        'OBJECTIVES_SETTING',
        'OBJECTIVES_VALIDATION',
        'OBJECTIVES_VALIDATED',
        'SELF_ASSESSMENT',
        'MANAGER_REVIEW',
        'HR_REVIEW',
        'SIGNATURE',
        'COMPLETED',
        'CANCELLED',
      ]),
      RATING: f('NUMBER', 'C2'),
      OBJECTIVES_SCORE: f('NUMBER', 'C2'),
      DUE_DATE: f('DATE'),
      COMPLETED_AT: f('DATE'),
    },
  },
  TALENT: {
    permission: 'talent.review:manage',
    module: 'talent',
    periodField: 'CALIBRATED_AT',
    employee: true,
    fields: {
      ...PERSON,
      TALENT_SESSION: f('TEXT'),
      PERFORMANCE_LEVEL: f('NUMBER', 'C2'),
      POTENTIAL_LEVEL: f('NUMBER', 'C2'),
      NINE_BOX: f('NUMBER', 'C2'),
      HIGH_POTENTIAL: f('BOOLEAN', 'C2'),
      FLIGHT_RISK: f('ENUM', 'C2', ['LOW', 'MEDIUM', 'HIGH']),
      DEPARTURE_IMPACT: f('ENUM', 'C2', ['LOW', 'MEDIUM', 'HIGH']),
      CALIBRATED_AT: f('DATE'),
    },
  },
  APPLICATIONS: {
    permission: 'recruitment.requisition:read',
    module: 'recruitment',
    periodField: 'APPLIED_AT',
    employee: false,
    fields: {
      REQUISITION: f('TEXT'),
      OPENING: f('TEXT'),
      COMPANY: f('TEXT'),
      COUNTRY: f('TEXT'),
      ORG_UNIT: f('TEXT'),
      JOB: f('TEXT'),
      SOURCE: f('ENUM', 'C1', ['CAREERS_PAGE', 'JOB_BOARD', 'REFERRAL', 'MANUAL', 'OTHER']),
      STAGE: f('TEXT'),
      APPLICATION_STATUS: f('ENUM', 'C1', ['ACTIVE', 'REJECTED', 'WITHDRAWN', 'HIRED']),
      APPLIED_AT: f('DATE'),
      HIRED_AT: f('DATE'),
      REJECTED_AT: f('DATE'),
    },
  },
} as const satisfies Record<ReportDataset, ReportDatasetDefinition>;

export const datasetDefinition = (d: ReportDataset): ReportDatasetDefinition =>
  REPORT_DATASET_DEFINITIONS[d];

/** Champs personnalisés du dossier : `custom.<clé>` (sources rattachées à un emploi) */
export const CUSTOM_FIELD_PREFIX = 'custom.';
export const isCustomField = (code: string) => code.startsWith(CUSTOM_FIELD_PREFIX);

/** Définition d'un champ (champs personnalisés fournis par le catalogue du client) */
export function fieldDefinition(
  dataset: ReportDataset,
  code: string,
  custom: ReadonlyMap<string, ReportFieldDefinition> = new Map(),
): ReportFieldDefinition | undefined {
  if (isCustomField(code))
    return datasetDefinition(dataset).employee ? custom.get(code) : undefined;
  return datasetDefinition(dataset).fields[code];
}

// ---------------------------------------------------------------------------
// Définition d'un rapport
// ---------------------------------------------------------------------------
const fieldCode = z
  .string()
  .regex(/^([A-Z][A-Z0-9_]{0,40}|custom\.[a-z][a-z0-9_]{0,49})$/, 'Champ inconnu');

export const REPORT_OPERATORS = [
  'EQ',
  'NEQ',
  'IN',
  'NOT_IN',
  'CONTAINS',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'BETWEEN',
  'EMPTY',
  'NOT_EMPTY',
  /** Dates : dans les N prochains / derniers jours */
  'NEXT_DAYS',
  'LAST_DAYS',
] as const;
export type ReportOperator = (typeof REPORT_OPERATORS)[number];
const scalar = z.union([z.string().max(200), z.number().finite(), z.boolean()]);

export const reportFilterSchema = z.strictObject({
  field: fieldCode,
  op: z.enum(REPORT_OPERATORS),
  value: scalar.nullable().default(null),
  /** IN / NOT_IN ; BETWEEN : [début, fin] */
  values: z.array(scalar).max(100).default([]),
});
export type ReportFilter = z.output<typeof reportFilterSchema>;

export const REPORT_AGGREGATES = ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'] as const;
export type ReportAggregate = (typeof REPORT_AGGREGATES)[number];
export const reportMeasureSchema = z.strictObject({
  /** `*` : nombre de lignes */
  field: z.union([fieldCode, z.literal('*')]),
  fn: z.enum(REPORT_AGGREGATES),
});
export type ReportMeasure = z.output<typeof reportMeasureSchema>;

export const REPORT_MODES = ['LIST', 'SUMMARY', 'PIVOT'] as const;
export type ReportMode = (typeof REPORT_MODES)[number];
export const REPORT_PERIOD_PRESETS = [
  'CURRENT_MONTH',
  'LAST_MONTH',
  'LAST_3_MONTHS',
  'LAST_12_MONTHS',
  'YEAR_TO_DATE',
  'LAST_YEAR',
  'ALL',
  'CUSTOM',
] as const;
export type ReportPeriodPreset = (typeof REPORT_PERIOD_PRESETS)[number];
const isoDate = z.iso.date();

export const reportDefinitionSchema = z
  .strictObject({
    dataset: z.enum(REPORT_DATASETS),
    mode: z.enum(REPORT_MODES).default('LIST'),
    /** Liste : colonnes affichées, dans l'ordre */
    columns: z.array(fieldCode).max(40).default([]),
    filters: z.array(reportFilterSchema).max(20).default([]),
    sort: z
      .array(z.strictObject({ field: fieldCode, dir: z.enum(['ASC', 'DESC']).default('ASC') }))
      .max(3)
      .default([]),
    /** Synthèse : regroupements (deux au plus) et mesures */
    groupBy: z.array(fieldCode).max(2).default([]),
    measures: z.array(reportMeasureSchema).max(6).default([]),
    /** Tableau croisé : lignes × colonnes, une mesure */
    pivot: z
      .strictObject({ rows: fieldCode, columns: fieldCode, measure: reportMeasureSchema })
      .nullable()
      .default(null),
    /** Graphique de la synthèse (abscisse : premier regroupement ; ordonnée : une mesure) */
    chart: z
      .strictObject({
        type: z.enum(['BAR', 'LINE', 'PIE']),
        measure: z.number().int().min(0).max(5).default(0),
      })
      .nullable()
      .default(null),
    /** Sources d'événements : période (préréglage relatif résolu au calcul, ou dates fixes) */
    period: z
      .strictObject({
        preset: z.enum(REPORT_PERIOD_PRESETS),
        from: isoDate.nullable().default(null),
        to: isoDate.nullable().default(null),
      })
      .default({ preset: 'LAST_12_MONTHS', from: null, to: null }),
    /** Sources rattachées à un emploi : présents aujourd'hui seulement, ou tous */
    population: z.enum(['ACTIVE', 'ALL']).default('ACTIVE'),
  })
  .superRefine((d, ctx) => {
    if (d.mode === 'LIST' && !d.columns.length)
      ctx.addIssue({ code: 'custom', path: ['columns'], message: 'Au moins une colonne' });
    if (d.mode === 'SUMMARY' && (!d.groupBy.length || !d.measures.length))
      ctx.addIssue({
        code: 'custom',
        path: ['groupBy'],
        message: 'Un regroupement et une mesure au moins',
      });
    if (d.mode === 'PIVOT' && !d.pivot)
      ctx.addIssue({ code: 'custom', path: ['pivot'], message: 'Lignes, colonnes et mesure' });
    if (
      d.period.preset === 'CUSTOM' &&
      (!d.period.from || !d.period.to || d.period.from > d.period.to)
    )
      ctx.addIssue({ code: 'custom', path: ['period'], message: 'Période incomplète' });
  });
export type ReportDefinition = z.output<typeof reportDefinitionSchema>;
export type ReportDefinitionInput = z.input<typeof reportDefinitionSchema>;

/** Champs utilisés par un rapport (colonnes, filtres, tri, regroupements, mesures, croisé) */
export function usedFields(d: ReportDefinition): string[] {
  const out = new Set<string>();
  if (d.mode === 'LIST') d.columns.forEach((c) => out.add(c));
  if (d.mode === 'SUMMARY') {
    d.groupBy.forEach((c) => out.add(c));
    d.measures.forEach((m) => m.field !== '*' && out.add(m.field));
  }
  if (d.mode === 'PIVOT' && d.pivot) {
    out.add(d.pivot.rows);
    out.add(d.pivot.columns);
    if (d.pivot.measure.field !== '*') out.add(d.pivot.measure.field);
  }
  d.filters.forEach((x) => out.add(x.field));
  d.sort.forEach((x) => out.add(x.field));
  const period = datasetDefinition(d.dataset).periodField;
  if (period && d.period.preset !== 'ALL') out.add(period);
  return [...out];
}

/** Plus haute sensibilité des champs utilisés */
export function reportSensitivity(
  d: ReportDefinition,
  custom: ReadonlyMap<string, ReportFieldDefinition> = new Map(),
): ReportSensitivity {
  let level: ReportSensitivity = 'C1';
  for (const code of usedFields(d)) {
    const s = fieldDefinition(d.dataset, code, custom)?.sensitivity ?? 'C1';
    if (s === 'C3') return 'C3';
    if (s === 'C2') level = 'C2';
  }
  return level;
}

/** Champs inconnus de la source, ou mesure incompatible avec le type du champ */
export function definitionIssues(
  d: ReportDefinition,
  custom: ReadonlyMap<string, ReportFieldDefinition> = new Map(),
): string[] {
  const issues: string[] = [];
  for (const code of usedFields(d))
    if (!fieldDefinition(d.dataset, code, custom)) issues.push(`UNKNOWN_FIELD:${code}`);
  const measures = [...d.measures, ...(d.pivot ? [d.pivot.measure] : [])];
  for (const m of measures) {
    if (m.field === '*') {
      if (m.fn !== 'COUNT') issues.push(`MEASURE_NEEDS_FIELD:${m.fn}`);
      continue;
    }
    const type = fieldDefinition(d.dataset, m.field, custom)?.type;
    const numeric = type === 'NUMBER' || type === 'AMOUNT';
    if ((m.fn === 'SUM' || m.fn === 'AVG') && !numeric)
      issues.push(`MEASURE_NOT_NUMERIC:${m.field}`);
  }
  return issues;
}

/** Bornes d'une période (dates ISO incluses) à la date du jour */
export function reportPeriodRange(
  period: ReportDefinition['period'],
  today: string,
): { from: string; to: string } | null {
  const month = today.slice(0, 7);
  const first = (m: string) => `${m}-01`;
  const shift = (m: string, n: number) => {
    const [y, mm] = m.split('-').map(Number) as [number, number];
    const i = y * 12 + (mm - 1) + n;
    return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
  };
  const end = (m: string) => {
    const [y, mm] = m.split('-').map(Number) as [number, number];
    return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
  };
  switch (period.preset) {
    case 'ALL':
      return null;
    case 'CUSTOM':
      return { from: period.from!, to: period.to! };
    case 'CURRENT_MONTH':
      return { from: first(month), to: end(month) };
    case 'LAST_MONTH':
      return { from: first(shift(month, -1)), to: end(shift(month, -1)) };
    case 'LAST_3_MONTHS':
      return { from: first(shift(month, -3)), to: end(shift(month, -1)) };
    case 'LAST_12_MONTHS':
      return { from: first(shift(month, -12)), to: end(shift(month, -1)) };
    case 'YEAR_TO_DATE':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'LAST_YEAR': {
      const y = Number(today.slice(0, 4)) - 1;
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    }
  }
}

// ---------------------------------------------------------------------------
// Calcul pur : filtres, tri, synthèse, tableau croisé
// ---------------------------------------------------------------------------
export type ReportValue = string | number | boolean | null;
export type ReportRow = Record<string, ReportValue>;

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isEmpty = (v: ReportValue) => v === null || v === '';
const norm = (v: ReportValue) =>
  typeof v === 'string' ? v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : v;

export function matchesFilter(row: ReportRow, filter: ReportFilter, today: string): boolean {
  const v = row[filter.field] ?? null;
  const target = filter.value;
  const cmp = (a: ReportValue, b: ReportValue) =>
    typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  switch (filter.op) {
    case 'EMPTY':
      return isEmpty(v);
    case 'NOT_EMPTY':
      return !isEmpty(v);
    case 'EQ':
      return norm(v) === norm(target);
    case 'NEQ':
      return norm(v) !== norm(target);
    case 'IN':
      return filter.values.some((x) => norm(x) === norm(v));
    case 'NOT_IN':
      return !filter.values.some((x) => norm(x) === norm(v));
    case 'CONTAINS':
      return !isEmpty(v) && String(norm(v)).includes(String(norm(target ?? '')));
    case 'GT':
      return !isEmpty(v) && target !== null && cmp(v, target) > 0;
    case 'GTE':
      return !isEmpty(v) && target !== null && cmp(v, target) >= 0;
    case 'LT':
      return !isEmpty(v) && target !== null && cmp(v, target) < 0;
    case 'LTE':
      return !isEmpty(v) && target !== null && cmp(v, target) <= 0;
    case 'BETWEEN': {
      const [a, b] = filter.values;
      return !isEmpty(v) && a !== undefined && b !== undefined && cmp(v, a) >= 0 && cmp(v, b) <= 0;
    }
    case 'NEXT_DAYS':
      return typeof v === 'string' && v >= today && v <= addDays(today, Number(target ?? 0));
    case 'LAST_DAYS':
      return typeof v === 'string' && v <= today && v >= addDays(today, -Number(target ?? 0));
  }
}

export function sortRows(rows: ReportRow[], sort: ReportDefinition['sort']): ReportRow[] {
  if (!sort.length) return rows;
  return [...rows].sort((a, b) => {
    for (const s of sort) {
      const x = a[s.field] ?? null;
      const y = b[s.field] ?? null;
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const c =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      if (c) return s.dir === 'DESC' ? -c : c;
    }
    return 0;
  });
}

export function aggregate(rows: readonly ReportRow[], m: ReportMeasure): number | null {
  if (m.field === '*') return rows.length;
  const values = rows.map((r) => r[m.field] ?? null).filter((v) => !isEmpty(v));
  switch (m.fn) {
    case 'COUNT':
      return values.length;
    case 'COUNT_DISTINCT':
      return new Set(values.map((v) => String(v))).size;
    case 'SUM':
    case 'AVG': {
      const nums = values.filter((v): v is number => typeof v === 'number');
      if (!nums.length) return m.fn === 'SUM' ? 0 : null;
      const sum = nums.reduce((s, v) => s + v, 0);
      return m.fn === 'SUM' ? round(sum) : round(sum / nums.length);
    }
    case 'MIN':
    case 'MAX': {
      const nums = values.filter((v): v is number => typeof v === 'number');
      if (!nums.length) return null;
      return m.fn === 'MIN' ? Math.min(...nums) : Math.max(...nums);
    }
  }
}
const round = (n: number) => Math.round(n * 10000) / 10000;

export interface ReportSummary {
  groups: { keys: ReportValue[]; values: (number | null)[]; count: number }[];
  totals: (number | null)[];
}

/** Synthèse : regroupements imbriqués, mesures par groupe et totaux généraux */
export function summarize(
  rows: readonly ReportRow[],
  groupBy: readonly string[],
  measures: readonly ReportMeasure[],
): ReportSummary {
  const buckets = new Map<string, { keys: ReportValue[]; rows: ReportRow[] }>();
  for (const row of rows) {
    const keys = groupBy.map((g) => row[g] ?? null);
    const id = JSON.stringify(keys);
    let b = buckets.get(id);
    if (!b) buckets.set(id, (b = { keys, rows: [] }));
    b.rows.push(row);
  }
  const groups = [...buckets.values()]
    .map((b) => ({
      keys: b.keys,
      values: measures.map((m) => aggregate(b.rows, m)),
      count: b.rows.length,
    }))
    .sort((a, b) => {
      for (let i = 0; i < a.keys.length; i++) {
        const x = a.keys[i];
        const y = b.keys[i];
        if (x === y) continue;
        if (x === null) return 1;
        if (y === null) return -1;
        const c = String(x).localeCompare(String(y), undefined, { numeric: true });
        if (c) return c;
      }
      return 0;
    });
  return { groups, totals: measures.map((m) => aggregate(rows, m)) };
}

export interface ReportPivot {
  rowKeys: ReportValue[];
  columnKeys: ReportValue[];
  /** cells[ligne][colonne] */
  cells: (number | null)[][];
  rowTotals: (number | null)[];
  columnTotals: (number | null)[];
  total: number | null;
}

/** Tableau croisé : une mesure par couple (ligne, colonne), totaux en marge */
export function pivotRows(
  rows: readonly ReportRow[],
  pivot: NonNullable<ReportDefinition['pivot']>,
  maxKeys = 60,
): ReportPivot {
  const keysOf = (field: string) =>
    [...new Set(rows.map((r) => r[field] ?? null))]
      .sort((a, b) =>
        a === null
          ? 1
          : b === null
            ? -1
            : String(a).localeCompare(String(b), undefined, { numeric: true }),
      )
      .slice(0, maxKeys);
  const rowKeys = keysOf(pivot.rows);
  const columnKeys = keysOf(pivot.columns);
  const at = (field: string, key: ReportValue) => (r: ReportRow) => (r[field] ?? null) === key;
  const cells = rowKeys.map((rk) =>
    columnKeys.map((ck) => {
      const subset = rows.filter((r) => at(pivot.rows, rk)(r) && at(pivot.columns, ck)(r));
      return subset.length ? aggregate(subset, pivot.measure) : null;
    }),
  );
  return {
    rowKeys,
    columnKeys,
    cells,
    rowTotals: rowKeys.map((rk) => aggregate(rows.filter(at(pivot.rows, rk)), pivot.measure)),
    columnTotals: columnKeys.map((ck) =>
      aggregate(rows.filter(at(pivot.columns, ck)), pivot.measure),
    ),
    total: aggregate(rows, pivot.measure),
  };
}

// ---------------------------------------------------------------------------
// Résultat, rapports, partage, programmation
// ---------------------------------------------------------------------------
const valueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const reportResultSchema = z.object({
  dataset: z.enum(REPORT_DATASETS),
  mode: z.enum(REPORT_MODES),
  /** Colonnes (liste) ou regroupements puis mesures (synthèse) */
  columns: z.array(z.object({ field: z.string(), fn: z.enum(REPORT_AGGREGATES).nullable() })),
  rows: z.array(z.array(valueSchema)),
  /** Lignes de la source après filtres (avant regroupement) */
  sourceRows: z.number().int(),
  truncated: z.boolean(),
  totals: z.array(z.number().nullable()).nullable(),
  pivot: z
    .object({
      rowKeys: z.array(valueSchema),
      columnKeys: z.array(valueSchema),
      cells: z.array(z.array(z.number().nullable())),
      rowTotals: z.array(z.number().nullable()),
      columnTotals: z.array(z.number().nullable()),
      total: z.number().nullable(),
    })
    .nullable(),
  period: z.object({ from: z.string(), to: z.string() }).nullable(),
  sensitivity: z.enum(['C1', 'C2', 'C3']),
  computedAt: z.string(),
});
export type ReportResult = z.output<typeof reportResultSchema>;

export const reportInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().default(null),
  definition: reportDefinitionSchema,
  /** Rôles avec qui le rapport est partagé */
  sharedRoleIds: z.array(z.uuid()).max(30).default([]),
  /** Modèle de la bibliothèque à l'origine du rapport */
  templateCode: z.string().max(60).nullable().default(null),
});
/** Libellés des en-têtes et des valeurs pour l'export (fournis par l'interface, dans sa langue) */
export const reportExportSchema = z.strictObject({
  labels: z.record(z.string().max(120), z.string().max(200)).default({}),
});
export type ReportInput = z.input<typeof reportInputSchema>;

export const REPORT_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type ReportFrequency = (typeof REPORT_FREQUENCIES)[number];
export const reportScheduleInputSchema = z
  .strictObject({
    frequency: z.enum(REPORT_FREQUENCIES),
    /** 1 = lundi … 7 = dimanche (hebdomadaire) */
    weekday: z.number().int().min(1).max(7).nullable().default(null),
    /** 1 à 28 (mensuel) */
    monthDay: z.number().int().min(1).max(28).nullable().default(null),
    hour: z.number().int().min(0).max(23).default(8),
    /** Prévenir aussi les personnes des rôles avec qui le rapport est partagé */
    includeShared: z.boolean().default(false),
    isActive: z.boolean().default(true),
  })
  .refine((s) => s.frequency !== 'WEEKLY' || s.weekday !== null, {
    message: 'Jour de la semaine',
    path: ['weekday'],
  })
  .refine((s) => s.frequency !== 'MONTHLY' || s.monthDay !== null, {
    message: 'Jour du mois',
    path: ['monthDay'],
  });
export type ReportScheduleInput = z.input<typeof reportScheduleInputSchema>;

export const reportScheduleSchema = z.object({
  frequency: z.enum(REPORT_FREQUENCIES),
  weekday: z.number().nullable(),
  monthDay: z.number().nullable(),
  hour: z.number(),
  timezone: z.string(),
  includeShared: z.boolean(),
  isActive: z.boolean(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
});
export type ReportSchedule = z.output<typeof reportScheduleSchema>;

export const reportSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  definition: reportDefinitionSchema,
  owner: z.object({ id: z.uuid(), name: z.string() }),
  sharedRoles: z.array(z.object({ id: z.uuid(), label: z.string() })),
  isOwner: z.boolean(),
  templateCode: z.string().nullable(),
  schedule: reportScheduleSchema.nullable(),
  sensitivity: z.enum(['C1', 'C2', 'C3']),
  /** L'utilisateur a-t-il accès aux données de la source ? */
  accessible: z.boolean(),
  updatedAt: z.string(),
});
export type Report = z.output<typeof reportSchema>;

/** Catalogue présenté au concepteur : sources accessibles, champs, champs personnalisés */
export const reportCatalogSchema = z.object({
  datasets: z.array(
    z.object({
      code: z.enum(REPORT_DATASETS),
      fields: z.array(
        z.object({
          code: z.string(),
          type: z.enum(['TEXT', 'NUMBER', 'AMOUNT', 'DATE', 'BOOLEAN', 'ENUM']),
          sensitivity: z.enum(['C1', 'C2', 'C3']),
          values: z.array(z.string()).nullable(),
          /** Champs personnalisés : libellés du client */
          labels: z.record(z.string(), z.string()).nullable(),
        }),
      ),
    }),
  ),
  roles: z.array(z.object({ id: z.uuid(), label: z.string() })),
  canDesign: z.boolean(),
});
export type ReportCatalog = z.output<typeof reportCatalogSchema>;

/** Calcul d'un rapport non enregistré (aperçu du concepteur) */
export const reportPreviewSchema = z.strictObject({ definition: reportDefinitionSchema });

// ---------------------------------------------------------------------------
// Bibliothèque de modèles
// ---------------------------------------------------------------------------
const def = (d: ReportDefinitionInput) => reportDefinitionSchema.parse(d);
export const REPORT_TEMPLATES = {
  STAFF_LIST: def({
    dataset: 'EMPLOYEES',
    columns: [
      'EMPLOYEE_NUMBER',
      'FULL_NAME',
      'COMPANY',
      'ORG_UNIT',
      'JOB',
      'CONTRACT_TYPE',
      'HIRE_DATE',
    ],
    sort: [{ field: 'LAST_NAME', dir: 'ASC' }],
  }),
  HEADCOUNT_BY_UNIT_AND_CONTRACT: def({
    dataset: 'EMPLOYEES',
    mode: 'PIVOT',
    pivot: { rows: 'ORG_UNIT', columns: 'CONTRACT_TYPE', measure: { field: '*', fn: 'COUNT' } },
  }),
  CONTRACT_ENDS: def({
    dataset: 'EMPLOYEES',
    columns: ['FULL_NAME', 'COMPANY', 'ORG_UNIT', 'CONTRACT_TYPE', 'CONTRACT_END_DATE'],
    filters: [{ field: 'CONTRACT_END_DATE', op: 'NEXT_DAYS', value: 60 }],
    sort: [{ field: 'CONTRACT_END_DATE', dir: 'ASC' }],
  }),
  UPCOMING_BIRTHDAYS: def({
    dataset: 'EMPLOYEES',
    columns: ['FULL_NAME', 'ORG_UNIT', 'NEXT_BIRTHDAY'],
    filters: [{ field: 'NEXT_BIRTHDAY', op: 'NEXT_DAYS', value: 30 }],
    sort: [{ field: 'NEXT_BIRTHDAY', dir: 'ASC' }],
  }),
  WORK_ANNIVERSARIES: def({
    dataset: 'EMPLOYEES',
    columns: ['FULL_NAME', 'ORG_UNIT', 'HIRE_DATE', 'SENIORITY_YEARS', 'NEXT_WORK_ANNIVERSARY'],
    filters: [{ field: 'NEXT_WORK_ANNIVERSARY', op: 'NEXT_DAYS', value: 30 }],
    sort: [{ field: 'NEXT_WORK_ANNIVERSARY', dir: 'ASC' }],
  }),
  HEADCOUNT_BY_COMPANY: def({
    dataset: 'EMPLOYEES',
    mode: 'SUMMARY',
    groupBy: ['COMPANY'],
    measures: [
      { field: '*', fn: 'COUNT' },
      { field: 'FTE', fn: 'SUM' },
      { field: 'SENIORITY_YEARS', fn: 'AVG' },
    ],
    chart: { type: 'BAR', measure: 0 },
  }),
  ABSENCES_OF_MONTH: def({
    dataset: 'ABSENCES',
    columns: ['FULL_NAME', 'ORG_UNIT', 'LEAVE_TYPE', 'START_DATE', 'END_DATE', 'DAYS'],
    filters: [{ field: 'REQUEST_STATUS', op: 'EQ', value: 'APPROVED' }],
    sort: [{ field: 'START_DATE', dir: 'ASC' }],
    period: { preset: 'CURRENT_MONTH' },
  }),
  ABSENCE_DAYS_BY_TYPE: def({
    dataset: 'ABSENCES',
    mode: 'SUMMARY',
    groupBy: ['LEAVE_TYPE'],
    measures: [
      { field: 'DAYS', fn: 'SUM' },
      { field: '*', fn: 'COUNT' },
    ],
    filters: [{ field: 'REQUEST_STATUS', op: 'EQ', value: 'APPROVED' }],
    chart: { type: 'BAR', measure: 0 },
  }),
  LEAVE_BALANCES: def({
    dataset: 'LEAVE_BALANCES',
    columns: ['FULL_NAME', 'ORG_UNIT', 'LEAVE_TYPE', 'PERIOD_END', 'BALANCE'],
    sort: [{ field: 'LAST_NAME', dir: 'ASC' }],
  }),
  OVERTIME_BY_EMPLOYEE: def({
    dataset: 'OVERTIME',
    mode: 'SUMMARY',
    groupBy: ['FULL_NAME'],
    measures: [{ field: 'APPROVED_HOURS', fn: 'SUM' }],
    filters: [{ field: 'WEEK_STATUS', op: 'EQ', value: 'APPROVED' }],
    sort: [],
    chart: { type: 'BAR', measure: 0 },
  }),
  PAYROLL_BY_MONTH_AND_COMPANY: def({
    dataset: 'PAYROLL',
    mode: 'PIVOT',
    pivot: { rows: 'PAY_PERIOD', columns: 'COMPANY', measure: { field: 'GROSS', fn: 'SUM' } },
  }),
  TRAINING_BY_EMPLOYEE: def({
    dataset: 'TRAINING',
    mode: 'SUMMARY',
    groupBy: ['FULL_NAME'],
    measures: [
      { field: 'HOURS', fn: 'SUM' },
      { field: 'SESSION', fn: 'COUNT_DISTINCT' },
    ],
    filters: [{ field: 'PARTICIPANT_STATUS', op: 'EQ', value: 'ATTENDED' }],
  }),
  REVIEWS_BY_STATUS: def({
    dataset: 'REVIEWS',
    mode: 'SUMMARY',
    groupBy: ['REVIEW_STATUS'],
    measures: [{ field: '*', fn: 'COUNT' }],
    chart: { type: 'PIE', measure: 0 },
  }),
  APPLICATIONS_BY_SOURCE: def({
    dataset: 'APPLICATIONS',
    mode: 'SUMMARY',
    groupBy: ['SOURCE'],
    measures: [{ field: '*', fn: 'COUNT' }],
    chart: { type: 'PIE', measure: 0 },
  }),
} as const satisfies Record<string, ReportDefinition>;
export type ReportTemplateCode = keyof typeof REPORT_TEMPLATES;
export const REPORT_TEMPLATE_CODES = Object.keys(REPORT_TEMPLATES) as ReportTemplateCode[];

export const REPORT_RULES = [
  'INVALID_DEFINITION',
  'DATASET_UNAVAILABLE',
  'SENSITIVE_DATA',
  'NOT_OWNER',
  'NAME_TAKEN',
] as const;
export type ReportRule = (typeof REPORT_RULES)[number];
