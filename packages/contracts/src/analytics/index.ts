import { z } from 'zod';
import { GENDERS } from '../employee/index.js';
import type { PermissionCode } from '../iam/permissions.js';

/**
 * Tableau de bord RH (ADR-077) — vision globale sur tous les modules, comparatifs et filtres.
 *
 * Principe de sécurité : un indicateur n'est calculé que sur les dossiers que l'utilisateur
 * peut consulter UN PAR UN avec la permission du module (et son périmètre) ; un agrégat ne
 * révèle donc jamais plus que les fiches elles-mêmes. Les dimensions et indicateurs C2 (genre,
 * âge, appréciation) exigent la lecture sensible ; la masse salariale (C3), la lecture des
 * bulletins.
 *
 * Granularité : le mois (`AAAA-MM`). Un indicateur de STOCK vaut à la fin de la période (ou
 * aujourd'hui pour le mois en cours), un FLUX est la somme de la période, un RATIO le rapport
 * des sommes (ex. jours d'absence / jours théoriques).
 */

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
export const ANALYTICS_DOMAINS = [
  'WORKFORCE',
  'MOVEMENTS',
  'ABSENCE',
  'PAYROLL',
  'TIME',
  'TRAINING',
  'RECRUITMENT',
  'PERFORMANCE',
  'TALENT',
] as const;
export type AnalyticsDomain = (typeof ANALYTICS_DOMAINS)[number];

/** Onglets du tableau de bord : un par module (effectifs et mouvements réunis) */
export const ANALYTICS_TABS = [
  'PEOPLE',
  'ABSENCE',
  'PAYROLL',
  'TIME',
  'TRAINING',
  'RECRUITMENT',
  'PERFORMANCE',
  'TALENT',
] as const;
export type AnalyticsTab = (typeof ANALYTICS_TABS)[number];
export const tabOfDomain = (domain: AnalyticsDomain): AnalyticsTab =>
  domain === 'WORKFORCE' || domain === 'MOVEMENTS' ? 'PEOPLE' : domain;

/** Dimensions du dossier (filtres, répartitions, comparatif) */
export const FILTER_DIMENSIONS = [
  'COMPANY',
  'COUNTRY',
  'ESTABLISHMENT',
  'ORG_UNIT',
  'JOB',
  'CONTRACT_TYPE',
  'GENDER',
  'AGE_BAND',
  'SENIORITY_BAND',
] as const;
/**
 * Dimensions d'un ÉVÉNEMENT (motif de départ, type d'absence, source d'une candidature…) :
 * répartitions des analyses de chaque module, sans filtre global.
 */
export const EVENT_DIMENSIONS = [
  'TERMINATION_REASON',
  'MOVEMENT_KIND',
  'LEAVE_TYPE',
  'ANOMALY_TYPE',
  'TRAINING_DOMAIN',
  'CANDIDATE_SOURCE',
  'PIPELINE_STAGE',
  'RATING',
  'REVIEW_STATUS',
  'NINE_BOX',
  'FLIGHT_RISK',
  'READINESS',
] as const;
export const ANALYTICS_DIMENSIONS = [...FILTER_DIMENSIONS, ...EVENT_DIMENSIONS] as const;
export type AnalyticsDimension = (typeof ANALYTICS_DIMENSIONS)[number];
export type FilterDimension = (typeof FILTER_DIMENSIONS)[number];
/** Dimensions « organisation » (comparatif entre entités) et « population » */
export const ENTITY_DIMENSIONS: readonly AnalyticsDimension[] = [
  'COMPANY',
  'COUNTRY',
  'ESTABLISHMENT',
  'ORG_UNIT',
];
export const POPULATION_DIMENSIONS: readonly AnalyticsDimension[] = [
  'JOB',
  'CONTRACT_TYPE',
  'GENDER',
  'AGE_BAND',
  'SENIORITY_BAND',
];
/** Données C2 du dossier : lecture sensible exigée (filtre, répartition) */
export const SENSITIVE_DIMENSIONS: readonly AnalyticsDimension[] = ['GENDER', 'AGE_BAND'];

export const AGE_BANDS = ['UNDER_25', 'FROM_25', 'FROM_35', 'FROM_45', 'FROM_55'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];
export const SENIORITY_BANDS = ['UNDER_1', 'FROM_1', 'FROM_3', 'FROM_5', 'FROM_10'] as const;
export type SeniorityBand = (typeof SENIORITY_BANDS)[number];
/** Genres du dossier (C2) */
export const ANALYTICS_GENDERS = GENDERS;
/** Valeurs ordonnées des dimensions à liste fermée (ordre d'affichage) */
export const DIMENSION_ORDER: Partial<Record<AnalyticsDimension, readonly string[]>> = {
  AGE_BAND: AGE_BANDS,
  SENIORITY_BAND: SENIORITY_BANDS,
  GENDER: GENDERS,
  RATING: ['1', '2', '3', '4', '5'],
  NINE_BOX: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
  FLIGHT_RISK: ['LOW', 'MEDIUM', 'HIGH'],
  READINESS: ['NOW', 'ONE_TWO_YEARS', 'THREE_FIVE_YEARS', 'NONE'],
  MOVEMENT_KIND: ['TRANSFER', 'PROMOTION', 'MANAGER_CHANGE', 'WORKING_TIME', 'OTHER'],
  CANDIDATE_SOURCE: ['CAREERS_PAGE', 'JOB_BOARD', 'REFERRAL', 'MANUAL', 'OTHER'],
  REVIEW_STATUS: [
    'OBJECTIVES_SETTING',
    'OBJECTIVES_VALIDATION',
    'OBJECTIVES_VALIDATED',
    'SELF_ASSESSMENT',
    'MANAGER_REVIEW',
    'HR_REVIEW',
    'SIGNATURE',
  ],
};
/** Clé de groupe « valeur absente ou non accessible » */
export const UNKNOWN_GROUP = '_';

export type IndicatorUnit = 'COUNT' | 'NUMBER' | 'PERCENT' | 'DAYS' | 'HOURS' | 'AMOUNT' | 'YEARS';
/** STOCK : fin de période ; FLOW : somme ; RATIO : rapport de sommes ; SNAPSHOT : état actuel */
export type IndicatorAggregation = 'STOCK' | 'FLOW' | 'RATIO' | 'SNAPSHOT';
export type IndicatorSubject = 'EMPLOYEE' | 'REQUISITION' | 'APPLICATION' | 'POSITION' | 'SESSION';

export interface AnalyticsIndicatorDefinition {
  domain: AnalyticsDomain;
  unit: IndicatorUnit;
  aggregation: IndicatorAggregation;
  /** Permission du module : population = dossiers accessibles avec elle */
  permission: PermissionCode;
  /** Module soumis à licence */
  module?: string;
  sensitivity: 'C1' | 'C2' | 'C3';
  /** Sens favorable (couleur des écarts) */
  better: 'UP' | 'DOWN' | 'NEUTRAL';
  subject: IndicatorSubject;
  /** Répartitions possibles */
  dimensions: readonly AnalyticsDimension[];
  decimals: number;
}

const ALL_DIMS: readonly AnalyticsDimension[] = FILTER_DIMENSIONS;
/** Sujets non rattachés à un dossier : seules les dimensions d'organisation s'appliquent */
const ORG_DIMS: readonly AnalyticsDimension[] = ['COMPANY', 'COUNTRY', 'ORG_UNIT', 'JOB'];
type Def = Partial<AnalyticsIndicatorDefinition> &
  Pick<AnalyticsIndicatorDefinition, 'unit' | 'aggregation' | 'better'>;

const employee = (
  domain: AnalyticsDomain,
  permission: PermissionCode,
  rest: Def & { extra?: readonly AnalyticsDimension[] },
): AnalyticsIndicatorDefinition => {
  const { extra = [], ...def } = rest;
  return {
    domain,
    permission,
    sensitivity: 'C1',
    subject: 'EMPLOYEE',
    decimals: def.unit === 'COUNT' ? 0 : 1,
    ...def,
    dimensions: [...ALL_DIMS, ...extra],
  };
};
const other = (
  domain: AnalyticsDomain,
  permission: PermissionCode,
  subject: IndicatorSubject,
  module: string,
  rest: Def & { extra?: readonly AnalyticsDimension[]; sensitivity?: 'C1' | 'C2' },
): AnalyticsIndicatorDefinition => {
  const { extra = [], ...def } = rest;
  return {
    domain,
    permission,
    subject,
    module,
    sensitivity: 'C1',
    decimals: def.unit === 'COUNT' ? 0 : 1,
    ...def,
    dimensions: [...ORG_DIMS, ...extra],
  };
};
const READ = 'employee.record:read' as const;
const SENSITIVE_READ = 'employee.record:read_sensitive' as const;
const PCT = { unit: 'PERCENT', aggregation: 'RATIO' } as const;

export const ANALYTICS_INDICATORS = {
  // ---- Effectifs ----------------------------------------------------------------------------
  HEADCOUNT: employee('WORKFORCE', READ, {
    unit: 'COUNT',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  FTE: employee('WORKFORCE', READ, { unit: 'NUMBER', aggregation: 'STOCK', better: 'NEUTRAL' }),
  AVERAGE_AGE: employee('WORKFORCE', SENSITIVE_READ, {
    unit: 'YEARS',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
    sensitivity: 'C2',
  }),
  WOMEN_SHARE: employee('WORKFORCE', SENSITIVE_READ, {
    unit: 'PERCENT',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
    sensitivity: 'C2',
  }),
  AVERAGE_SENIORITY: employee('WORKFORCE', READ, {
    unit: 'YEARS',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  MANAGEMENT_RATE: employee('WORKFORCE', READ, {
    unit: 'PERCENT',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  SPAN_OF_CONTROL: employee('WORKFORCE', READ, {
    unit: 'NUMBER',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  PART_TIME_SHARE: employee('WORKFORCE', READ, {
    unit: 'PERCENT',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  FIXED_TERM_SHARE: employee('WORKFORCE', READ, {
    unit: 'PERCENT',
    aggregation: 'STOCK',
    better: 'NEUTRAL',
  }),
  // ---- Mouvements ---------------------------------------------------------------------------
  HIRES: employee('MOVEMENTS', READ, { unit: 'COUNT', aggregation: 'FLOW', better: 'NEUTRAL' }),
  EXITS: employee('MOVEMENTS', READ, {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'DOWN',
    extra: ['TERMINATION_REASON'],
  }),
  NET_CHANGE: employee('MOVEMENTS', READ, {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
  }),
  TURNOVER_RATE: employee('MOVEMENTS', READ, { ...PCT, better: 'DOWN' }),
  EARLY_EXIT_RATE: employee('MOVEMENTS', READ, {
    ...PCT,
    better: 'DOWN',
    extra: ['TERMINATION_REASON'],
  }),
  INTERNAL_MOBILITY: employee('MOVEMENTS', READ, {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    extra: ['MOVEMENT_KIND'],
  }),
  // ---- Absences -----------------------------------------------------------------------------
  LEAVE_DAYS: employee('ABSENCE', 'leave.request:read', {
    unit: 'DAYS',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    module: 'leave',
    extra: ['LEAVE_TYPE'],
  }),
  ABSENCE_DAYS: employee('ABSENCE', 'leave.request:read', {
    unit: 'DAYS',
    aggregation: 'FLOW',
    better: 'DOWN',
    module: 'leave',
    extra: ['LEAVE_TYPE'],
  }),
  ABSENTEEISM_RATE: employee('ABSENCE', 'leave.request:read', {
    ...PCT,
    better: 'DOWN',
    module: 'leave',
    decimals: 2,
  }),
  SICK_LEAVES: employee('ABSENCE', 'leave.request:read', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'DOWN',
    module: 'leave',
  }),
  AVERAGE_SICK_DURATION: employee('ABSENCE', 'leave.request:read', {
    unit: 'DAYS',
    aggregation: 'RATIO',
    better: 'DOWN',
    module: 'leave',
  }),
  ABSENCE_FREQUENCY: employee('ABSENCE', 'leave.request:read', {
    ...PCT,
    better: 'DOWN',
    module: 'leave',
  }),
  // ---- Paie (C3 : périodes clôturées, bulletins rectifiés compris) ---------------------------
  GROSS_PAYROLL: employee('PAYROLL', 'payroll.payslip:read', {
    unit: 'AMOUNT',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    module: 'payroll',
    sensitivity: 'C3',
    decimals: 0,
  }),
  EMPLOYER_COST: employee('PAYROLL', 'payroll.payslip:read', {
    unit: 'AMOUNT',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    module: 'payroll',
    sensitivity: 'C3',
    decimals: 0,
  }),
  AVERAGE_GROSS: employee('PAYROLL', 'payroll.payslip:read', {
    unit: 'AMOUNT',
    aggregation: 'RATIO',
    better: 'NEUTRAL',
    module: 'payroll',
    sensitivity: 'C3',
    decimals: 0,
  }),
  AVERAGE_NET: employee('PAYROLL', 'payroll.payslip:read', {
    unit: 'AMOUNT',
    aggregation: 'RATIO',
    better: 'NEUTRAL',
    module: 'payroll',
    sensitivity: 'C3',
    decimals: 0,
  }),
  EMPLOYER_CHARGE_RATE: employee('PAYROLL', 'payroll.payslip:read', {
    ...PCT,
    better: 'NEUTRAL',
    module: 'payroll',
    sensitivity: 'C3',
  }),
  // ---- Temps --------------------------------------------------------------------------------
  OVERTIME_HOURS: employee('TIME', 'time.overtime:read', {
    unit: 'HOURS',
    aggregation: 'FLOW',
    better: 'DOWN',
    module: 'time',
  }),
  OVERTIME_PER_EMPLOYEE: employee('TIME', 'time.overtime:read', {
    unit: 'HOURS',
    aggregation: 'RATIO',
    better: 'DOWN',
    module: 'time',
  }),
  WORKED_HOURS: employee('TIME', 'time.attendance:read', {
    unit: 'HOURS',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    module: 'time',
    decimals: 0,
  }),
  ANOMALY_DAYS: employee('TIME', 'time.attendance:read', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'DOWN',
    module: 'time',
    extra: ['ANOMALY_TYPE'],
  }),
  ANOMALY_RATE: employee('TIME', 'time.attendance:read', {
    ...PCT,
    better: 'DOWN',
    module: 'time',
  }),
  // ---- Formation ----------------------------------------------------------------------------
  TRAINING_HOURS: employee('TRAINING', 'training.request:read', {
    unit: 'HOURS',
    aggregation: 'FLOW',
    better: 'UP',
    module: 'training',
    extra: ['TRAINING_DOMAIN'],
  }),
  TRAINED_SHARE: employee('TRAINING', 'training.request:read', {
    ...PCT,
    better: 'UP',
    module: 'training',
  }),
  HOURS_PER_TRAINEE: employee('TRAINING', 'training.request:read', {
    unit: 'HOURS',
    aggregation: 'RATIO',
    better: 'UP',
    module: 'training',
  }),
  ATTENDANCE_RATE: employee('TRAINING', 'training.request:read', {
    ...PCT,
    better: 'UP',
    module: 'training',
  }),
  PASS_RATE: employee('TRAINING', 'training.request:read', {
    ...PCT,
    better: 'UP',
    module: 'training',
  }),
  SESSIONS_HELD: other('TRAINING', 'training.session:manage', 'SESSION', 'training', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    extra: ['TRAINING_DOMAIN'],
  }),
  TRAINING_COST: other('TRAINING', 'training.session:manage', 'SESSION', 'training', {
    unit: 'AMOUNT',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    decimals: 0,
    extra: ['TRAINING_DOMAIN'],
  }),
  // ---- Recrutement (demandes et candidatures : dimensions d'organisation seulement) ----------
  REQUISITIONS_OPENED: other(
    'RECRUITMENT',
    'recruitment.requisition:read',
    'REQUISITION',
    'recruitment',
    {
      unit: 'COUNT',
      aggregation: 'FLOW',
      better: 'NEUTRAL',
    },
  ),
  APPLICATIONS: other('RECRUITMENT', 'recruitment.requisition:read', 'APPLICATION', 'recruitment', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    extra: ['CANDIDATE_SOURCE', 'PIPELINE_STAGE'],
  }),
  APPLICATIONS_PER_REQUISITION: other(
    'RECRUITMENT',
    'recruitment.requisition:read',
    'APPLICATION',
    'recruitment',
    { unit: 'NUMBER', aggregation: 'RATIO', better: 'UP' },
  ),
  RECRUITMENT_HIRES: other(
    'RECRUITMENT',
    'recruitment.requisition:read',
    'APPLICATION',
    'recruitment',
    {
      unit: 'COUNT',
      aggregation: 'FLOW',
      better: 'UP',
      extra: ['CANDIDATE_SOURCE'],
    },
  ),
  CONVERSION_RATE: other(
    'RECRUITMENT',
    'recruitment.requisition:read',
    'APPLICATION',
    'recruitment',
    {
      ...PCT,
      better: 'UP',
      extra: ['CANDIDATE_SOURCE'],
    },
  ),
  TIME_TO_HIRE: other('RECRUITMENT', 'recruitment.requisition:read', 'APPLICATION', 'recruitment', {
    unit: 'DAYS',
    aggregation: 'RATIO',
    better: 'DOWN',
    decimals: 0,
  }),
  OFFER_ACCEPTANCE_RATE: other(
    'RECRUITMENT',
    'recruitment.requisition:read',
    'APPLICATION',
    'recruitment',
    { ...PCT, better: 'UP' },
  ),
  // ---- Entretiens ---------------------------------------------------------------------------
  REVIEW_COMPLETION_RATE: employee('PERFORMANCE', 'performance.review:read', {
    ...PCT,
    better: 'UP',
    module: 'performance',
    sensitivity: 'C2',
  }),
  REVIEWS_COMPLETED: employee('PERFORMANCE', 'performance.review:read', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    module: 'performance',
    sensitivity: 'C2',
    extra: ['RATING'],
  }),
  AVERAGE_RATING: employee('PERFORMANCE', 'performance.review:read', {
    unit: 'NUMBER',
    aggregation: 'RATIO',
    better: 'UP',
    module: 'performance',
    sensitivity: 'C2',
    decimals: 2,
  }),
  REVIEWS_IN_PROGRESS: employee('PERFORMANCE', 'performance.review:read', {
    unit: 'COUNT',
    aggregation: 'SNAPSHOT',
    better: 'DOWN',
    module: 'performance',
    sensitivity: 'C2',
    extra: ['REVIEW_STATUS'],
  }),
  DEVELOPMENT_ACTIONS: employee('PERFORMANCE', 'performance.review:read', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    module: 'performance',
    sensitivity: 'C2',
  }),
  // ---- Talents ------------------------------------------------------------------------------
  ASSESSED_TALENTS: employee('TALENT', 'talent.review:manage', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'UP',
    module: 'talent',
    sensitivity: 'C2',
    extra: ['NINE_BOX', 'FLIGHT_RISK'],
  }),
  HIGH_POTENTIAL_SHARE: employee('TALENT', 'talent.review:manage', {
    ...PCT,
    better: 'UP',
    module: 'talent',
    sensitivity: 'C2',
  }),
  FLIGHT_RISK_SHARE: employee('TALENT', 'talent.review:manage', {
    ...PCT,
    better: 'DOWN',
    module: 'talent',
    sensitivity: 'C2',
  }),
  MOBILITY_WISHES: employee('TALENT', 'talent.profile:read', {
    unit: 'COUNT',
    aggregation: 'FLOW',
    better: 'NEUTRAL',
    module: 'talent',
    sensitivity: 'C2',
  }),
  KEY_POSITIONS: other('TALENT', 'talent.succession:manage', 'POSITION', 'talent', {
    unit: 'COUNT',
    aggregation: 'SNAPSHOT',
    better: 'NEUTRAL',
    sensitivity: 'C2',
    extra: ['READINESS'],
  }),
  KEY_POSITION_COVERAGE: other('TALENT', 'talent.succession:manage', 'POSITION', 'talent', {
    unit: 'PERCENT',
    aggregation: 'SNAPSHOT',
    better: 'UP',
    sensitivity: 'C2',
  }),
  SUCCESSORS_PER_KEY_POSITION: other('TALENT', 'talent.succession:manage', 'POSITION', 'talent', {
    unit: 'NUMBER',
    aggregation: 'SNAPSHOT',
    better: 'UP',
    sensitivity: 'C2',
  }),
} as const satisfies Record<string, AnalyticsIndicatorDefinition>;

export type AnalyticsIndicatorCode = keyof typeof ANALYTICS_INDICATORS;
export const ANALYTICS_INDICATOR_CODES = Object.keys(
  ANALYTICS_INDICATORS,
) as AnalyticsIndicatorCode[];
export const indicatorDefinition = (code: AnalyticsIndicatorCode): AnalyticsIndicatorDefinition =>
  ANALYTICS_INDICATORS[code];
/** Filtres de population applicables à un indicateur (les autres sont signalés « ignorés ») */
export const appliesTo = (code: AnalyticsIndicatorCode, dimension: AnalyticsDimension) =>
  indicatorDefinition(code).dimensions.includes(dimension);

/** Les objectifs d'un flux portent sur sa moyenne MENSUELLE (comparable quelle que soit la période) */
export const targetBasis = (code: AnalyticsIndicatorCode): 'MONTH' | 'PERIOD' =>
  indicatorDefinition(code).aggregation === 'FLOW' ? 'MONTH' : 'PERIOD';

// ---------------------------------------------------------------------------
// Analyses de chaque module (graphiques)
// ---------------------------------------------------------------------------
/**
 * TREND : évolution mensuelle de l'indicateur ; FLOWS : deux flux par mois (entrées / sorties) ;
 * BARS : barres classées ; SHARE : parts d'un tout ; PYRAMID : pyramide (âge × genre) ;
 * MATRIX : matrice 9 cases ; FUNNEL : entonnoir des étapes.
 */
export type AnalyticsChartKind =
  'TREND' | 'FLOWS' | 'BARS' | 'SHARE' | 'PYRAMID' | 'MATRIX' | 'FUNNEL';
export interface AnalyticsChartDefinition {
  tab: AnalyticsTab;
  kind: AnalyticsChartKind;
  indicator: AnalyticsIndicatorCode;
  dimension?: AnalyticsDimension;
  secondary?: AnalyticsDimension;
  /** Second flux (FLOWS) */
  second?: AnalyticsIndicatorCode;
}
const chart = (
  tab: AnalyticsTab,
  kind: AnalyticsChartKind,
  indicator: AnalyticsIndicatorCode,
  dimension?: AnalyticsDimension,
  more: Partial<AnalyticsChartDefinition> = {},
): AnalyticsChartDefinition => ({
  tab,
  kind,
  indicator,
  ...(dimension ? { dimension } : {}),
  ...more,
});

export const ANALYTICS_CHARTS = {
  HEADCOUNT_TREND: chart('PEOPLE', 'TREND', 'HEADCOUNT'),
  AGE_PYRAMID: chart('PEOPLE', 'PYRAMID', 'HEADCOUNT', 'AGE_BAND', { secondary: 'GENDER' }),
  HIRES_EXITS: chart('PEOPLE', 'FLOWS', 'HIRES', undefined, { second: 'EXITS' }),
  EXITS_BY_REASON: chart('PEOPLE', 'BARS', 'EXITS', 'TERMINATION_REASON'),
  EXITS_BY_SENIORITY: chart('PEOPLE', 'BARS', 'EXITS', 'SENIORITY_BAND'),
  HEADCOUNT_BY_CONTRACT: chart('PEOPLE', 'SHARE', 'HEADCOUNT', 'CONTRACT_TYPE'),
  HEADCOUNT_BY_SENIORITY: chart('PEOPLE', 'BARS', 'HEADCOUNT', 'SENIORITY_BAND'),
  HEADCOUNT_BY_UNIT: chart('PEOPLE', 'BARS', 'HEADCOUNT', 'ORG_UNIT'),
  WOMEN_BY_JOB: chart('PEOPLE', 'BARS', 'WOMEN_SHARE', 'JOB'),
  MOBILITY_BY_KIND: chart('PEOPLE', 'SHARE', 'INTERNAL_MOBILITY', 'MOVEMENT_KIND'),
  ABSENTEEISM_TREND: chart('ABSENCE', 'TREND', 'ABSENTEEISM_RATE'),
  LEAVE_BY_TYPE: chart('ABSENCE', 'BARS', 'LEAVE_DAYS', 'LEAVE_TYPE'),
  ABSENTEEISM_BY_UNIT: chart('ABSENCE', 'BARS', 'ABSENTEEISM_RATE', 'ORG_UNIT'),
  ABSENCE_BY_AGE: chart('ABSENCE', 'BARS', 'ABSENCE_DAYS', 'AGE_BAND'),
  PAYROLL_TREND: chart('PAYROLL', 'TREND', 'GROSS_PAYROLL'),
  PAYROLL_BY_COMPANY: chart('PAYROLL', 'BARS', 'GROSS_PAYROLL', 'COMPANY'),
  SALARY_BY_GENDER: chart('PAYROLL', 'BARS', 'AVERAGE_GROSS', 'GENDER'),
  SALARY_BY_JOB: chart('PAYROLL', 'BARS', 'AVERAGE_GROSS', 'JOB'),
  SALARY_BY_SENIORITY: chart('PAYROLL', 'BARS', 'AVERAGE_GROSS', 'SENIORITY_BAND'),
  OVERTIME_TREND: chart('TIME', 'TREND', 'OVERTIME_HOURS'),
  OVERTIME_BY_UNIT: chart('TIME', 'BARS', 'OVERTIME_HOURS', 'ORG_UNIT'),
  ANOMALIES_BY_TYPE: chart('TIME', 'BARS', 'ANOMALY_DAYS', 'ANOMALY_TYPE'),
  TRAINING_TREND: chart('TRAINING', 'TREND', 'TRAINING_HOURS'),
  HOURS_BY_DOMAIN: chart('TRAINING', 'BARS', 'TRAINING_HOURS', 'TRAINING_DOMAIN'),
  TRAINED_BY_UNIT: chart('TRAINING', 'BARS', 'TRAINED_SHARE', 'ORG_UNIT'),
  HOURS_BY_GENDER: chart('TRAINING', 'BARS', 'TRAINING_HOURS', 'GENDER'),
  APPLICATIONS_TREND: chart('RECRUITMENT', 'TREND', 'APPLICATIONS'),
  RECRUITMENT_FUNNEL: chart('RECRUITMENT', 'FUNNEL', 'APPLICATIONS', 'PIPELINE_STAGE'),
  APPLICATIONS_BY_SOURCE: chart('RECRUITMENT', 'SHARE', 'APPLICATIONS', 'CANDIDATE_SOURCE'),
  HIRES_BY_JOB: chart('RECRUITMENT', 'BARS', 'RECRUITMENT_HIRES', 'JOB'),
  RATING_DISTRIBUTION: chart('PERFORMANCE', 'BARS', 'REVIEWS_COMPLETED', 'RATING'),
  COMPLETION_BY_UNIT: chart('PERFORMANCE', 'BARS', 'REVIEW_COMPLETION_RATE', 'ORG_UNIT'),
  REVIEWS_BY_STATUS: chart('PERFORMANCE', 'SHARE', 'REVIEWS_IN_PROGRESS', 'REVIEW_STATUS'),
  NINE_BOX_MATRIX: chart('TALENT', 'MATRIX', 'ASSESSED_TALENTS', 'NINE_BOX'),
  FLIGHT_RISK_DISTRIBUTION: chart('TALENT', 'SHARE', 'ASSESSED_TALENTS', 'FLIGHT_RISK'),
  SUCCESSION_READINESS: chart('TALENT', 'SHARE', 'KEY_POSITIONS', 'READINESS'),
} as const satisfies Record<string, AnalyticsChartDefinition>;
export type AnalyticsChartCode = keyof typeof ANALYTICS_CHARTS;
export const ANALYTICS_CHART_CODES = Object.keys(ANALYTICS_CHARTS) as AnalyticsChartCode[];
export const chartDefinition = (code: AnalyticsChartCode): AnalyticsChartDefinition =>
  ANALYTICS_CHARTS[code];
/** Indicateurs d'un onglet, dans l'ordre du catalogue */
export const tabIndicators = (tab: AnalyticsTab): AnalyticsIndicatorCode[] =>
  ANALYTICS_INDICATOR_CODES.filter((c) => tabOfDomain(ANALYTICS_INDICATORS[c].domain) === tab);
export const tabCharts = (tab: AnalyticsTab): AnalyticsChartCode[] =>
  ANALYTICS_CHART_CODES.filter((c) => ANALYTICS_CHARTS[c].tab === tab);

// ---------------------------------------------------------------------------
// Fonctions pures (âge, ancienneté, mois, comparaison, seuils)
// ---------------------------------------------------------------------------
const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois AAAA-MM');
const MAX_MONTHS = 36;

/** Années révolues (fractionnaires) entre deux dates ISO */
export function yearsBetween(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  let years = b.getUTCFullYear() - a.getUTCFullYear();
  const anniversary = new Date(Date.UTC(b.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  if (anniversary > b) years -= 1;
  const last = new Date(Date.UTC(a.getUTCFullYear() + years, a.getUTCMonth(), a.getUTCDate()));
  const next = new Date(Date.UTC(a.getUTCFullYear() + years + 1, a.getUTCMonth(), a.getUTCDate()));
  return years + (b.getTime() - last.getTime()) / (next.getTime() - last.getTime());
}

export function ageBand(birthDate: string, at: string): AgeBand {
  const age = Math.floor(yearsBetween(birthDate, at));
  return age < 25
    ? 'UNDER_25'
    : age < 35
      ? 'FROM_25'
      : age < 45
        ? 'FROM_35'
        : age < 55
          ? 'FROM_45'
          : 'FROM_55';
}

export function seniorityBand(since: string, at: string): SeniorityBand {
  const years = yearsBetween(since, at);
  return years < 1
    ? 'UNDER_1'
    : years < 3
      ? 'FROM_1'
      : years < 5
        ? 'FROM_3'
        : years < 10
          ? 'FROM_5'
          : 'FROM_10';
}

export function shiftMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length <= MAX_MONTHS * 3; m = shiftMonths(m, 1)) out.push(m);
  return out;
}

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export type AnalyticsComparison = 'NONE' | 'PREVIOUS_PERIOD' | 'PREVIOUS_YEAR';

/** Période de comparaison : la précédente de même durée, ou la même un an plus tôt */
export function comparisonRange(
  range: { from: string; to: string },
  compare: AnalyticsComparison,
): { from: string; to: string } | null {
  if (compare === 'NONE') return null;
  if (compare === 'PREVIOUS_YEAR')
    return { from: shiftMonths(range.from, -12), to: shiftMonths(range.to, -12) };
  const length = monthsBetween(range.from, range.to).length;
  return { from: shiftMonths(range.from, -length), to: shiftMonths(range.from, -1) };
}

/** Écart : absolu, et relatif en % (null si la référence est nulle) */
export function delta(
  value: number | null,
  previous: number | null,
): { absolute: number; relative: number | null } | null {
  if (value === null || previous === null) return null;
  const absolute = value - previous;
  return { absolute, relative: previous === 0 ? null : (absolute / Math.abs(previous)) * 100 };
}

export type TargetComparator = 'AT_MOST' | 'AT_LEAST';
export type TargetStatus = 'OK' | 'WARNING' | 'ALERT';

/**
 * Situation par rapport à l'objectif : OK si l'objectif est tenu ; au-delà, ALERTE si le seuil
 * d'alerte est franchi (ou s'il n'y en a pas), sinon VIGILANCE.
 */
export function targetStatus(
  value: number | null,
  target: { comparator: TargetComparator; target: number; alertThreshold: number | null },
): TargetStatus | null {
  if (value === null) return null;
  const beyond = (limit: number) =>
    target.comparator === 'AT_MOST' ? value > limit : value < limit;
  if (!beyond(target.target)) return 'OK';
  if (target.alertThreshold === null) return 'ALERT';
  return beyond(target.alertThreshold) ? 'ALERT' : 'WARNING';
}

// ---------------------------------------------------------------------------
// Requêtes
// ---------------------------------------------------------------------------
const ids = z.array(z.uuid()).max(200).default([]);
/** Langue des libellés (sociétés, unités, emplois) */
export const analyticsLocaleSchema = z.enum(['fr', 'en', 'ar']).default('fr');

export const analyticsFiltersSchema = z.strictObject({
  companyIds: ids,
  countryCodes: z
    .array(z.string().regex(/^[A-Z]{2}$/))
    .max(50)
    .default([]),
  establishmentIds: ids,
  /** Unités (et leurs sous-unités, structure en vigueur) */
  orgUnitIds: ids,
  jobIds: ids,
  contractTypeIds: ids,
  genders: z.array(z.enum(ANALYTICS_GENDERS)).max(4).default([]),
  ageBands: z.array(z.enum(AGE_BANDS)).max(5).default([]),
  seniorityBands: z.array(z.enum(SENIORITY_BANDS)).max(5).default([]),
});
export type AnalyticsFilters = z.output<typeof analyticsFiltersSchema>;
export type AnalyticsFiltersInput = z.input<typeof analyticsFiltersSchema>;

export const analyticsRangeSchema = z
  .strictObject({ from: isoMonth, to: isoMonth })
  .refine((r) => r.from <= r.to, { message: 'Début après la fin', path: ['to'] })
  .refine((r) => monthsBetween(r.from, r.to).length <= MAX_MONTHS, {
    message: `${MAX_MONTHS} mois au plus`,
    path: ['from'],
  });

export const analyticsQuerySchema = z.strictObject({
  range: analyticsRangeSchema,
  filters: analyticsFiltersSchema.default(analyticsFiltersSchema.parse({})),
  compare: z.enum(['NONE', 'PREVIOUS_PERIOD', 'PREVIOUS_YEAR']).default('PREVIOUS_YEAR'),
  /** Répartition (comparatif entre entités ou populations) */
  breakdown: z.enum(ANALYTICS_DIMENSIONS).nullable().default(null),
  /** Vide : tous les indicateurs accessibles */
  indicators: z.array(z.enum(ANALYTICS_INDICATOR_CODES)).max(50).default([]),
  locale: analyticsLocaleSchema,
});
export type AnalyticsQuery = z.output<typeof analyticsQuerySchema>;
export type AnalyticsQueryInput = z.input<typeof analyticsQuerySchema>;

export const analyticsDrilldownSchema = z.strictObject({
  indicator: z.enum(ANALYTICS_INDICATOR_CODES),
  range: analyticsRangeSchema,
  filters: analyticsFiltersSchema.default(analyticsFiltersSchema.parse({})),
  /** Restreint au groupe d'une répartition */
  group: z
    .strictObject({
      dimension: z.enum(ANALYTICS_DIMENSIONS),
      key: z.string().max(80),
      /** Seconde dimension (pyramide : tranche d'âge × genre) */
      secondary: z
        .strictObject({ dimension: z.enum(ANALYTICS_DIMENSIONS), key: z.string().max(80) })
        .optional(),
    })
    .nullable()
    .default(null),
  locale: analyticsLocaleSchema,
});
export type AnalyticsDrilldownInput = z.input<typeof analyticsDrilldownSchema>;

/** Onglet d'un module : tous ses indicateurs (comparatif selon `breakdown`) et ses analyses */
export const analyticsModuleQuerySchema = z.strictObject({
  tab: z.enum(ANALYTICS_TABS),
  range: analyticsRangeSchema,
  filters: analyticsFiltersSchema.default(analyticsFiltersSchema.parse({})),
  compare: z.enum(['NONE', 'PREVIOUS_PERIOD', 'PREVIOUS_YEAR']).default('PREVIOUS_YEAR'),
  breakdown: z.enum(FILTER_DIMENSIONS).nullable().default(null),
  locale: analyticsLocaleSchema,
});
export type AnalyticsModuleQueryInput = z.input<typeof analyticsModuleQuerySchema>;

export const analyticsExportSchema = z.strictObject({
  format: z.enum(['XLSX', 'PDF']),
  query: analyticsQuerySchema,
});
export type AnalyticsExportInput = z.input<typeof analyticsExportSchema>;

// ---------------------------------------------------------------------------
// Réponses
// ---------------------------------------------------------------------------
const nullableNumber = z.number().nullable();
const deltaSchema = z.object({ absolute: z.number(), relative: nullableNumber }).nullable();
const targetResultSchema = z
  .object({
    id: z.uuid(),
    comparator: z.enum(['AT_MOST', 'AT_LEAST']),
    target: z.number(),
    alertThreshold: nullableNumber,
    basis: z.enum(['MONTH', 'PERIOD']),
    /** Valeur comparée (moyenne mensuelle d'un flux) */
    compared: nullableNumber,
    status: z.enum(['OK', 'WARNING', 'ALERT']).nullable(),
  })
  .nullable();

export const analyticsGroupSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: nullableNumber,
  previous: nullableNumber,
  delta: deltaSchema,
  /** Effectif ou nombre d'éléments du groupe (lecture des petits groupes) */
  count: z.number().int(),
  currency: z.string().nullable(),
  target: targetResultSchema,
});

export const analyticsIndicatorResultSchema = z.object({
  code: z.enum(ANALYTICS_INDICATOR_CODES),
  domain: z.enum(ANALYTICS_DOMAINS),
  unit: z.enum(['COUNT', 'NUMBER', 'PERCENT', 'DAYS', 'HOURS', 'AMOUNT', 'YEARS']),
  aggregation: z.enum(['STOCK', 'FLOW', 'RATIO', 'SNAPSHOT']),
  better: z.enum(['UP', 'DOWN', 'NEUTRAL']),
  sensitivity: z.enum(['C1', 'C2', 'C3']),
  decimals: z.number().int(),
  value: nullableNumber,
  previous: nullableNumber,
  delta: deltaSchema,
  count: z.number().int(),
  /** Devise des montants ; null si plusieurs devises (filtrer par société ou pays) */
  currency: z.string().nullable(),
  multiCurrency: z.boolean(),
  series: z.array(z.object({ month: z.string(), value: nullableNumber, previous: nullableNumber })),
  groups: z.array(analyticsGroupSchema).nullable(),
  /** Filtres sans objet pour cet indicateur (ex. genre pour une demande de recrutement) */
  ignoredFilters: z.array(z.enum(ANALYTICS_DIMENSIONS)),
  target: targetResultSchema,
});
export type AnalyticsIndicatorResult = z.output<typeof analyticsIndicatorResultSchema>;
export type AnalyticsGroup = z.output<typeof analyticsGroupSchema>;

export const analyticsResultSchema = z.object({
  range: z.object({ from: z.string(), to: z.string() }),
  comparison: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** Date de référence des stocks (fin de période ou aujourd'hui) */
  asOf: z.string(),
  breakdown: z.enum(ANALYTICS_DIMENSIONS).nullable(),
  indicators: z.array(analyticsIndicatorResultSchema),
  /** Indicateurs demandés mais non accessibles (permission, module, lecture sensible) */
  unavailable: z.array(z.enum(ANALYTICS_INDICATOR_CODES)),
  computedAt: z.string(),
});
export type AnalyticsResult = z.output<typeof analyticsResultSchema>;

export const analyticsChartResultSchema = z.object({
  code: z.enum(ANALYTICS_CHART_CODES),
  kind: z.enum(['TREND', 'FLOWS', 'BARS', 'SHARE', 'PYRAMID', 'MATRIX', 'FUNNEL']),
  indicator: z.enum(ANALYTICS_INDICATOR_CODES),
  dimension: z.enum(ANALYTICS_DIMENSIONS).nullable(),
  secondary: z.enum(ANALYTICS_DIMENSIONS).nullable(),
  /** Groupes de la période (ordre d'affichage) ; clé seconde pour une pyramide */
  groups: z.array(
    z.object({
      key: z.string(),
      secondaryKey: z.string().nullable(),
      label: z.string(),
      value: z.number().nullable(),
      count: z.number().int(),
      currency: z.string().nullable(),
    }),
  ),
});
export type AnalyticsChartResult = z.output<typeof analyticsChartResultSchema>;

export const analyticsModuleResultSchema = analyticsResultSchema.extend({
  tab: z.enum(ANALYTICS_TABS),
  charts: z.array(analyticsChartResultSchema),
  /** Analyses non accessibles (indicateur ou données sensibles non couverts) */
  unavailableCharts: z.array(z.enum(ANALYTICS_CHART_CODES)),
});
export type AnalyticsModuleResult = z.output<typeof analyticsModuleResultSchema>;

export const analyticsDrilldownRowSchema = z.object({
  id: z.string(),
  /** Collaborateur (fiche) ou élément (demande, poste) */
  kind: z.enum(['EMPLOYEE', 'REQUISITION', 'APPLICATION', 'POSITION', 'SESSION']),
  employeeId: z.string().nullable(),
  label: z.string(),
  detail: z.string().nullable(),
  value: nullableNumber,
  currency: z.string().nullable(),
});
export const analyticsDrilldownSchemaResult = z.object({
  indicator: z.enum(ANALYTICS_INDICATOR_CODES),
  unit: z.enum(['COUNT', 'NUMBER', 'PERCENT', 'DAYS', 'HOURS', 'AMOUNT', 'YEARS']),
  total: z.number().int(),
  truncated: z.boolean(),
  rows: z.array(analyticsDrilldownRowSchema),
});
export type AnalyticsDrilldown = z.output<typeof analyticsDrilldownSchemaResult>;
export type AnalyticsDrilldownRow = z.output<typeof analyticsDrilldownRowSchema>;

/** Options des filtres (limitées au périmètre de l'utilisateur) */
const optionSchema = z.object({ id: z.string(), label: z.string() });
export const analyticsOptionsSchema = z.object({
  companies: z.array(optionSchema.extend({ countryCode: z.string(), currency: z.string() })),
  countries: z.array(z.string()),
  establishments: z.array(optionSchema.extend({ companyId: z.string() })),
  orgUnits: z.array(optionSchema.extend({ companyId: z.string(), depth: z.number().int() })),
  jobs: z.array(optionSchema),
  contractTypes: z.array(optionSchema),
  /** Indicateurs accessibles (permission ET module) ; filtres C2 si lecture sensible */
  indicators: z.array(z.enum(ANALYTICS_INDICATOR_CODES)),
  sensitiveFilters: z.boolean(),
  canManageTargets: z.boolean(),
});
export type AnalyticsOptions = z.output<typeof analyticsOptionsSchema>;

// ---------------------------------------------------------------------------
// Objectifs et seuils, vues enregistrées, disposition personnelle
// ---------------------------------------------------------------------------
const decimalNumber = z.number().finite().min(-1e12).max(1e12);

export const analyticsTargetInputSchema = z
  .strictObject({
    indicator: z.enum(ANALYTICS_INDICATOR_CODES),
    /** Null : toutes les sociétés */
    companyId: z.uuid().nullable().default(null),
    comparator: z.enum(['AT_MOST', 'AT_LEAST']),
    target: decimalNumber,
    alertThreshold: decimalNumber.nullable().default(null),
    alertEnabled: z.boolean().default(false),
  })
  .refine(
    (t) =>
      t.alertThreshold === null ||
      (t.comparator === 'AT_MOST' ? t.alertThreshold >= t.target : t.alertThreshold <= t.target),
    { message: 'Seuil d’alerte en deçà de l’objectif', path: ['alertThreshold'] },
  );
export type AnalyticsTargetInput = z.input<typeof analyticsTargetInputSchema>;

export const analyticsTargetSchema = z.object({
  id: z.uuid(),
  indicator: z.enum(ANALYTICS_INDICATOR_CODES),
  companyId: z.uuid().nullable(),
  companyName: z.string().nullable(),
  comparator: z.enum(['AT_MOST', 'AT_LEAST']),
  target: z.number(),
  alertThreshold: z.number().nullable(),
  alertEnabled: z.boolean(),
  basis: z.enum(['MONTH', 'PERIOD']),
  /** Dernière évaluation des alertes (mois évalué, situation) */
  lastEvaluatedMonth: z.string().nullable(),
  lastStatus: z.enum(['OK', 'WARNING', 'ALERT']).nullable(),
  lastValue: z.number().nullable(),
  updatedAt: z.string(),
});
export type AnalyticsTarget = z.output<typeof analyticsTargetSchema>;

/** Période relative (résolue à l'ouverture) ou fixe */
export const ANALYTICS_PERIOD_PRESETS = [
  'CURRENT_MONTH',
  'LAST_MONTH',
  'LAST_3_MONTHS',
  'LAST_12_MONTHS',
  'YEAR_TO_DATE',
  'LAST_YEAR',
  'CUSTOM',
] as const;
export type AnalyticsPeriodPreset = (typeof ANALYTICS_PERIOD_PRESETS)[number];

/** Période d'un préréglage, à la date du jour `today` (AAAA-MM-JJ) */
export function presetRange(
  preset: Exclude<AnalyticsPeriodPreset, 'CUSTOM'>,
  today: string,
): { from: string; to: string } {
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  switch (preset) {
    case 'CURRENT_MONTH':
      return { from: month, to: month };
    case 'LAST_MONTH':
      return { from: shiftMonths(month, -1), to: shiftMonths(month, -1) };
    case 'LAST_3_MONTHS':
      return { from: shiftMonths(month, -3), to: shiftMonths(month, -1) };
    case 'LAST_12_MONTHS':
      return { from: shiftMonths(month, -12), to: shiftMonths(month, -1) };
    case 'YEAR_TO_DATE':
      return { from: `${year}-01`, to: month };
    case 'LAST_YEAR':
      return { from: `${Number(year) - 1}-01`, to: `${Number(year) - 1}-12` };
  }
}

export const analyticsViewStateSchema = z.strictObject({
  preset: z.enum(ANALYTICS_PERIOD_PRESETS),
  /** Période fixe (préréglage CUSTOM) */
  range: z.strictObject({ from: isoMonth, to: isoMonth }).nullable().default(null),
  filters: analyticsFiltersSchema.default(analyticsFiltersSchema.parse({})),
  compare: z.enum(['NONE', 'PREVIOUS_PERIOD', 'PREVIOUS_YEAR']).default('PREVIOUS_YEAR'),
  breakdown: z.enum(ANALYTICS_DIMENSIONS).nullable().default(null),
});
export type AnalyticsViewState = z.output<typeof analyticsViewStateSchema>;

export const analyticsViewInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  state: analyticsViewStateSchema,
  isDefault: z.boolean().default(false),
});
export type AnalyticsViewInput = z.input<typeof analyticsViewInputSchema>;

export const analyticsViewSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  state: analyticsViewStateSchema,
  isDefault: z.boolean(),
  updatedAt: z.string(),
});
export type AnalyticsView = z.output<typeof analyticsViewSchema>;

/** Disposition personnelle : ordre des indicateurs, indicateurs masqués */
export const analyticsLayoutSchema = z.strictObject({
  order: z.array(z.enum(ANALYTICS_INDICATOR_CODES)).max(50).default([]),
  hidden: z.array(z.enum(ANALYTICS_INDICATOR_CODES)).max(50).default([]),
});
export type AnalyticsLayout = z.output<typeof analyticsLayoutSchema>;

/** Ordre d'affichage : la disposition de l'utilisateur, puis le catalogue */
export function orderIndicators(
  available: readonly AnalyticsIndicatorCode[],
  layout: AnalyticsLayout,
): { visible: AnalyticsIndicatorCode[]; hidden: AnalyticsIndicatorCode[] } {
  const known = new Set(available);
  const ordered = [
    ...layout.order.filter((c) => known.has(c)),
    ...ANALYTICS_INDICATOR_CODES.filter((c) => known.has(c) && !layout.order.includes(c)),
  ];
  const hidden = new Set(layout.hidden);
  return {
    visible: ordered.filter((c) => !hidden.has(c)),
    hidden: ordered.filter((c) => hidden.has(c)),
  };
}

export const ANALYTICS_RULES = [
  'TARGET_NOT_ALLOWED',
  'TARGET_DUPLICATE',
  'VIEW_DUPLICATE',
  'INDICATOR_UNAVAILABLE',
] as const;
export type AnalyticsRule = (typeof ANALYTICS_RULES)[number];
