import { z } from 'zod';

/**
 * Congés et absences (T5-10, ADR-057) : référentiels (types, horaires, jours fériés), durée
 * calculée par le SERVEUR, demandes soumises au workflow « Demande de congé », soldes tenus
 * en GRAND LIVRE (écritures signées, ajout seul).
 */
const isoDate = z.iso.date();
const code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/);
const labels = z.object({ fr: z.string().min(1).max(200) }).catchall(z.string().min(1).max(200));
const labelsDto = z.record(z.string(), z.string());

// ---------------------------------------------------------------------------
// Horaires de travail : fraction travaillée de chaque jour, du lundi au dimanche
// ---------------------------------------------------------------------------
export const DAY_FRACTIONS = [0, 0.5, 1] as const;
const weekDays = z
  .array(z.union([z.literal(0), z.literal(0.5), z.literal(1)]))
  .length(7)
  .refine((d) => d.some((x) => x > 0), { message: 'Au moins un jour travaillé' });

export const createWorkScheduleSchema = z.strictObject({
  code,
  labels,
  /** Lundi → dimanche : 1 = journée, 0,5 = demi-journée, 0 = non travaillé */
  days: weekDays,
  /** Horaire appliqué quand l'établissement n'en précise pas */
  isDefault: z.boolean().default(false),
});
export const updateWorkScheduleSchema = z
  .strictObject({
    labels: labels.optional(),
    days: weekDays.optional(),
    isDefault: z.literal(true).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const workScheduleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: labelsDto,
  days: z.array(z.number()),
  isDefault: z.boolean(),
  isActive: z.boolean(),
});
export type WorkSchedule = z.infer<typeof workScheduleSchema>;

// ---------------------------------------------------------------------------
// Calendriers de jours fériés (par pays, éventuellement par établissement)
// ---------------------------------------------------------------------------
export const createHolidayCalendarSchema = z.strictObject({
  code,
  labels,
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  /** Calendrier du pays par défaut (un seul par pays) */
  isDefault: z.boolean().default(false),
});
export const updateHolidayCalendarSchema = z
  .strictObject({
    labels: labels.optional(),
    isDefault: z.literal(true).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const createHolidaySchema = z.strictObject({
  date: isoDate,
  labels,
  /** Demi-journée fériée (l'après-midi) */
  halfDay: z.boolean().default(false),
});
export const holidaySchema = z.object({
  id: z.uuid(),
  date: isoDate,
  labels: labelsDto,
  halfDay: z.boolean(),
});
export const holidayCalendarSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: labelsDto,
  countryCode: z.string(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  holidays: z.array(holidaySchema),
});
export type HolidayCalendar = z.infer<typeof holidayCalendarSchema>;

/** Horaire et calendrier propres à un établissement (sinon : défauts) */
export const establishmentLeaveSettingsSchema = z.strictObject({
  workScheduleId: z.uuid().nullable(),
  holidayCalendarId: z.uuid().nullable(),
});
export const establishmentLeaveSettingsDtoSchema = z.object({
  establishmentId: z.uuid(),
  companyId: z.uuid(),
  code: z.string(),
  name: z.string(),
  workScheduleId: z.uuid().nullable(),
  holidayCalendarId: z.uuid().nullable(),
});

// ---------------------------------------------------------------------------
// Types de congé
// ---------------------------------------------------------------------------
export const LEAVE_CATEGORIES = [
  'ANNUAL',
  'SICK',
  'EXCEPTIONAL',
  'UNPAID',
  'RECOVERY',
  'AUTHORIZATION',
] as const;
export type LeaveCategory = (typeof LEAVE_CATEGORIES)[number];
/** Jours ouvrés (horaire + jours fériés) ou jours calendaires (ex. maternité) */
export const COUNT_METHODS = ['WORKING_DAYS', 'CALENDAR_DAYS'] as const;
/** Acquisition automatique des droits (ADR-059) */
export const ACCRUAL_METHODS = ['NONE', 'MONTHLY', 'ANNUAL'] as const;
export type AccrualMethod = (typeof ACCRUAL_METHODS)[number];

/** Jours par demi-journées, positifs */
const halfDays = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((q) => Number.isInteger(q * 2), { message: 'Par demi-journées' });
const positiveHalfDays = (max: number) =>
  halfDays(max).refine((q) => q > 0, { message: 'Doit être positif' });

/** Bonus d'ancienneté : + stepDays tous les stepYears ans de service, au plus maxDays */
export const senioritySchema = z
  .strictObject({
    stepYears: z.number().int().min(1).max(50),
    stepDays: positiveHalfDays(50),
    maxDays: positiveHalfDays(366),
  })
  .refine((s) => s.maxDays >= s.stepDays, {
    message: 'Plafond inférieur au palier',
    path: ['maxDays'],
  });

/**
 * Règles d'acquisition et de clôture d'un type décompté. La cohérence d'ensemble (méthode ⇒
 * droit annuel et date de départ ; ancienneté ⇒ acquisition ; expiration ⇒ report) est
 * vérifiée par `leavePolicyIssues` (création et modification) et par des CHECK en base.
 */
const policyFields = {
  accrualMethod: z.enum(ACCRUAL_METHODS),
  /** Droit annuel en jours (avant ancienneté) */
  annualEntitlement: positiveHalfDays(366).nullable(),
  /** Acquisition à partir de cette date (pas de rétroactivité au-delà) */
  accrualFrom: isoDate.nullable(),
  seniority: senioritySchema.nullable(),
  /** Report maximal à la clôture annuelle (0 : aucun, le reste expire) */
  carryOverMaxDays: halfDays(366),
  /** Jours reportés à prendre avant la fin du N-ième mois (null : sans limite) */
  carryOverExpiryMonths: z.number().int().min(1).max(12).nullable(),
  /** Justificatif exigé (document C3 du dossier) */
  requiresDocument: z.boolean(),
  /** Type de document du justificatif (exigé ou facultatif) */
  documentTypeId: z.uuid().nullable(),
};

export interface LeavePolicyState {
  tracksBalance: boolean;
  accrualMethod: AccrualMethod;
  annualEntitlement: number | null;
  accrualFrom: string | null;
  seniority: unknown;
  carryOverMaxDays: number;
  carryOverExpiryMonths: number | null;
  requiresDocument: boolean;
  documentTypeId: string | null;
}

/** Incohérences d'une règle (état complet après création ou modification) */
export function leavePolicyIssues(p: LeavePolicyState): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  if (p.accrualMethod !== 'NONE') {
    if (!p.tracksBalance) {
      issues.push({ path: 'accrualMethod', message: 'Acquisition réservée aux types décomptés' });
    }
    if (!p.annualEntitlement)
      issues.push({ path: 'annualEntitlement', message: 'Droit annuel requis' });
    if (!p.accrualFrom) issues.push({ path: 'accrualFrom', message: 'Date de départ requise' });
  } else {
    if (p.annualEntitlement !== null) {
      issues.push({ path: 'annualEntitlement', message: 'Sans objet sans acquisition' });
    }
    if (p.accrualFrom !== null)
      issues.push({ path: 'accrualFrom', message: 'Sans objet sans acquisition' });
    if (p.seniority) issues.push({ path: 'seniority', message: 'Sans objet sans acquisition' });
  }
  if (p.carryOverMaxDays > 0 && !p.tracksBalance) {
    issues.push({ path: 'carryOverMaxDays', message: 'Report réservé aux types décomptés' });
  }
  if (p.carryOverExpiryMonths !== null && p.carryOverMaxDays === 0) {
    issues.push({ path: 'carryOverExpiryMonths', message: 'Sans objet sans report' });
  }
  if (p.requiresDocument && !p.documentTypeId) {
    issues.push({ path: 'documentTypeId', message: 'Type de justificatif requis' });
  }
  return issues;
}

export const createLeaveTypeSchema = z.strictObject({
  code,
  labels,
  category: z.enum(LEAVE_CATEGORIES),
  countMethod: z.enum(COUNT_METHODS).default('WORKING_DAYS'),
  isPaid: z.boolean().default(true),
  /** Décompté d'un solde (grand livre) */
  tracksBalance: z.boolean().default(false),
  /** Solde négatif autorisé (anticipation) */
  allowNegative: z.boolean().default(false),
  allowHalfDays: z.boolean().default(true),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  accrualMethod: policyFields.accrualMethod.default('NONE'),
  annualEntitlement: policyFields.annualEntitlement.default(null),
  accrualFrom: policyFields.accrualFrom.default(null),
  seniority: policyFields.seniority.default(null),
  carryOverMaxDays: policyFields.carryOverMaxDays.default(0),
  carryOverExpiryMonths: policyFields.carryOverExpiryMonths.default(null),
  requiresDocument: policyFields.requiresDocument.default(false),
  documentTypeId: policyFields.documentTypeId.default(null),
});
export const updateLeaveTypeSchema = z
  .strictObject({
    labels: labels.optional(),
    isPaid: z.boolean().optional(),
    allowNegative: z.boolean().optional(),
    allowHalfDays: z.boolean().optional(),
    isActive: z.boolean().optional(),
    accrualMethod: policyFields.accrualMethod.optional(),
    annualEntitlement: policyFields.annualEntitlement.optional(),
    accrualFrom: policyFields.accrualFrom.optional(),
    seniority: policyFields.seniority.optional(),
    carryOverMaxDays: policyFields.carryOverMaxDays.optional(),
    carryOverExpiryMonths: policyFields.carryOverExpiryMonths.optional(),
    requiresDocument: policyFields.requiresDocument.optional(),
    documentTypeId: policyFields.documentTypeId.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification' });
export const leaveTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: labelsDto,
  category: z.enum(LEAVE_CATEGORIES),
  countMethod: z.enum(COUNT_METHODS),
  isPaid: z.boolean(),
  tracksBalance: z.boolean(),
  allowNegative: z.boolean(),
  allowHalfDays: z.boolean(),
  countryCode: z.string().nullable(),
  isActive: z.boolean(),
  accrualMethod: z.enum(ACCRUAL_METHODS),
  annualEntitlement: z.number().nullable(),
  accrualFrom: isoDate.nullable(),
  seniority: z
    .object({ stepYears: z.number(), stepDays: z.number(), maxDays: z.number() })
    .nullable(),
  carryOverMaxDays: z.number(),
  carryOverExpiryMonths: z.number().nullable(),
  requiresDocument: z.boolean(),
  documentTypeId: z.uuid().nullable(),
});
export type LeaveType = z.infer<typeof leaveTypeSchema>;

// ---------------------------------------------------------------------------
// Demandes
// ---------------------------------------------------------------------------
export const leaveRequestInputSchema = z
  .strictObject({
    employmentId: z.uuid(),
    leaveTypeId: z.uuid(),
    startDate: isoDate,
    /** Commence l'après-midi */
    startAfternoon: z.boolean().default(false),
    endDate: isoDate,
    /** Se termine à midi */
    endMorning: z.boolean().default(false),
    reason: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: 'La fin précède le début',
    path: ['endDate'],
  })
  .refine((v) => v.startDate !== v.endDate || !(v.startAfternoon && v.endMorning), {
    message: 'Demi-journées incohérentes',
    path: ['endMorning'],
  });
export type LeaveRequestInput = z.infer<typeof leaveRequestInputSchema>;

export const leaveDaySchema = z.object({
  date: isoDate,
  /** Fraction décomptée (0, 0,5 ou 1) */
  quantity: z.number(),
  /** Motif d'un jour non décompté */
  excluded: z.enum(['NON_WORKING', 'HOLIDAY']).nullable(),
});
export type LeaveDay = z.infer<typeof leaveDaySchema>;

export const leaveBalanceSummarySchema = z.object({
  balance: z.number(),
  /** Demandes en attente sur ce solde */
  pending: z.number(),
  available: z.number(),
});

export const leavePreviewSchema = z.object({
  quantity: z.number(),
  days: z.array(leaveDaySchema),
  /** Solde de la période concernée (types décomptés) ; après cette demande */
  balance: leaveBalanceSummarySchema.extend({ afterRequest: z.number() }).nullable(),
});
export type LeavePreview = z.infer<typeof leavePreviewSchema>;

export const LEAVE_REQUEST_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
] as const;
export type LeaveRequestStatus = (typeof LEAVE_REQUEST_STATUSES)[number];

const employeeRef = z.object({
  employmentId: z.uuid(),
  employeeId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
});

export const leaveRequestSchema = z.object({
  id: z.uuid(),
  employee: employeeRef,
  type: z.object({
    id: z.uuid(),
    code: z.string(),
    labels: labelsDto,
    category: z.enum(LEAVE_CATEGORIES),
  }),
  startDate: isoDate,
  startAfternoon: z.boolean(),
  endDate: isoDate,
  endMorning: z.boolean(),
  quantity: z.number(),
  status: z.enum(LEAVE_REQUEST_STATUSES),
  reason: z.string().nullable(),
  requestedBy: z.string().nullable(),
  /** Saisie RH directe (sans circuit de validation) */
  directEntry: z.boolean(),
  workflowInstanceId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  /** Justificatif exigé par le type, et fourni ou non (visible de tous les lecteurs) */
  documentRequired: z.boolean(),
  hasDocument: z.boolean(),
  /**
   * Document justificatif (C3) : référence donnée seulement à qui peut lire le niveau C3 du
   * dossier (un manager sait qu'il est fourni sans voir le certificat médical)
   */
  document: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  /** Demande d'annulation en cours de validation */
  cancellation: z
    .object({ requestedAt: z.iso.datetime(), reason: z.string().nullable() })
    .nullable(),
  /** Actions permises à l'utilisateur courant */
  can: z.object({
    withdraw: z.boolean(),
    cancel: z.boolean(),
    requestCancellation: z.boolean(),
    attachDocument: z.boolean(),
  }),
});
export type LeaveRequestDto = z.infer<typeof leaveRequestSchema>;

export const leaveRequestsQuerySchema = z.object({
  /** mine : mes demandes ; team : demandes des dossiers de mon périmètre (hors les miennes) */
  view: z.enum(['mine', 'team']).default('mine'),
  status: z.enum(LEAVE_REQUEST_STATUSES).optional(),
  employeeId: z.uuid().optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// ---------------------------------------------------------------------------
// Soldes (grand livre)
// ---------------------------------------------------------------------------
export const LEDGER_ENTRY_TYPES = [
  'ACCRUAL',
  'CARRY_OVER',
  'TAKEN',
  'CANCELLED',
  'ADJUSTMENT',
  'EXPIRY',
] as const;
/** Écritures saisissables par les RH (les prises et restitutions viennent des demandes) */
export const MANUAL_ENTRY_TYPES = ['ACCRUAL', 'CARRY_OVER', 'ADJUSTMENT'] as const;

export const ledgerEntrySchema = z.object({
  id: z.uuid(),
  entryType: z.enum(LEDGER_ENTRY_TYPES),
  quantity: z.number(),
  effectiveDate: isoDate,
  comment: z.string().nullable(),
  leaveRequestId: z.uuid().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** Écriture automatique (acquisition, report, expiration) et période couverte */
  automatic: z.boolean(),
  accrualPeriod: isoDate.nullable(),
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

/** Demande d'annulation d'une absence validée, pas encore commencée (circuit LEAVE_CANCELLATION) */
export const cancellationRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
});

/** Résultat d'un calcul des droits (acquisition, clôture, expiration) */
export const accrualRunSchema = z.object({
  entries: z.number(),
  accruedDays: z.number(),
  carriedDays: z.number(),
  expiredDays: z.number(),
});
export type AccrualRun = z.infer<typeof accrualRunSchema>;

export const leaveBalanceSchema = leaveBalanceSummarySchema.extend({
  id: z.uuid(),
  employmentId: z.uuid(),
  type: z.object({ id: z.uuid(), code: z.string(), labels: labelsDto }),
  periodStart: isoDate,
  periodEnd: isoDate,
  entries: z.array(ledgerEntrySchema),
});
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>;

export const balanceAdjustmentSchema = z.strictObject({
  employmentId: z.uuid(),
  leaveTypeId: z.uuid(),
  /** Année civile du solde (période du 1er janvier au 31 décembre) */
  year: z.number().int().min(2000).max(2100),
  entryType: z.enum(MANUAL_ENTRY_TYPES),
  /** Jours, signés (± ; pas de 0), par demi-journées */
  quantity: z
    .number()
    .min(-366)
    .max(366)
    .refine((q) => q !== 0 && Number.isInteger(q * 2), { message: 'Par demi-journées, non nulle' }),
  effectiveDate: isoDate,
  comment: z.string().trim().min(1).max(500),
});
export type BalanceAdjustment = z.infer<typeof balanceAdjustmentSchema>;

/** Dossier de l'utilisateur connecté : emplois et soldes (portail « Mes congés ») */
export const myLeaveSchema = z.object({
  employee: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  employments: z.array(
    z.object({
      id: z.uuid(),
      companyCode: z.string(),
      companyName: z.string(),
      employeeNumber: z.string(),
    }),
  ),
  balances: z.array(leaveBalanceSchema),
});
export type MyLeave = z.infer<typeof myLeaveSchema>;

// ---------------------------------------------------------------------------
// Calendrier d'équipe
// ---------------------------------------------------------------------------
export const leaveCalendarQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    orgUnitId: z.uuid().optional(),
  })
  .refine((v) => v.to >= v.from, { message: 'La fin précède le début', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 62, {
    message: '62 jours au plus',
    path: ['to'],
  });
export const leaveCalendarSchema = z.object({
  from: isoDate,
  to: isoDate,
  employees: z.array(
    z.object({
      employeeId: z.uuid(),
      employmentId: z.uuid(),
      displayName: z.string(),
      absences: z.array(
        z.object({
          requestId: z.uuid(),
          status: z.enum(['PENDING_APPROVAL', 'APPROVED']),
          /** Type visible seulement avec le droit de gestion (un arrêt maladie reste discret) */
          type: z.object({ code: z.string(), labels: labelsDto }).nullable(),
          days: z.array(z.object({ date: isoDate, quantity: z.number() })),
        }),
      ),
    }),
  ),
});
export type LeaveCalendar = z.infer<typeof leaveCalendarSchema>;
