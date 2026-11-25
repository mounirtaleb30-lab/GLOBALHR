import { z } from 'zod';
import { labelsSchema } from '../i18n.js';
import { HHMM, timePersonSchema, toMinutes } from './common.js';

export * from './common.js';

/**
 * Temps et présences (T5-18, ADR-071).
 *
 * - Horaires (modèles hebdomadaires : heures, pause, tolérance, mode de saisie) attribués à
 *   date ; postes types ; planning d'équipe dérivé de l'horaire, ajustable jour par jour.
 * - Présences : pointages des pointeuses externes (connecteurs), pointage dans l'application,
 *   saisie / correction justifiée par le manager, feuilles de temps déclaratives validées.
 * - Connecteurs : envoi par API (clé + signature HMAC, JSON ou CSV), fichier déposé (colonnes
 *   configurables, simulation), interrogation planifiée d'une API REST.
 * - Anomalies jour par jour : absence non justifiée, retard, départ anticipé, pointage
 *   manquant, travail hors planning, feuille de temps non validée — à justifier.
 */
export const CAPTURE_MODES = ['PUNCH', 'TIMESHEET'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];
export const PUNCH_DIRECTIONS = ['IN', 'OUT', 'UNKNOWN'] as const;
export type PunchDirection = (typeof PUNCH_DIRECTIONS)[number];
export const PUNCH_SOURCES = ['CONNECTOR', 'WEB', 'MANAGER'] as const;
export const PUNCH_STATUSES = ['VALID', 'CANCELLED'] as const;
export const CONNECTOR_TYPES = ['PUSH_API', 'FILE', 'PULL_API'] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];
export const CONNECTOR_IDENTIFIERS = ['EMPLOYEE_NUMBER', 'BADGE'] as const;
export const PULL_AUTH_TYPES = ['NONE', 'BEARER', 'BASIC', 'API_KEY'] as const;
export const DATE_FORMATS = ['ISO', 'YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'] as const;
export const CONNECTOR_RUN_KINDS = ['PUSH', 'FILE', 'PULL', 'TEST'] as const;
export const CONNECTOR_RUN_STATUSES = ['SUCCESS', 'PARTIAL', 'FAILED', 'SIMULATED'] as const;
export const PLANNED_KINDS = ['WORK', 'REST'] as const;
export const ANOMALY_CODES = [
  'ABSENCE',
  'LATE',
  'EARLY_LEAVE',
  'MISSING_PUNCH',
  'UNPLANNED_WORK',
  'TIMESHEET_PENDING',
] as const;
export type AnomalyCode = (typeof ANOMALY_CODES)[number];
export const DAY_STATUSES = ['OK', 'ANOMALY', 'RESOLVED', 'LEAVE', 'REST'] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];
export const DAY_RESOLUTIONS = ['JUSTIFIED', 'ACCEPTED'] as const;
export const TIMESHEET_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];
/** Pointages acceptés par envoi */
export const INGEST_MAX_PUNCHES = 1000;
/** Écart toléré entre l'horodatage signé et l'heure du serveur (anti-rejeu) */
export const INGEST_SIGNATURE_TOLERANCE_SECONDS = 300;

/** Règles métier (code dans `errors[0].code` de TIME_VIOLATION) */
export const TIME_RULES = [
  'SCHEDULE_INVALID',
  'SCHEDULE_INACTIVE',
  'ASSIGNMENT_OVERLAP',
  'EMPLOYMENT_INACTIVE',
  'NO_EMPLOYEE_RECORD',
  'WEB_CLOCKING_DISABLED',
  'NETWORK_NOT_ALLOWED',
  'PUNCH_TOO_CLOSE',
  'REASON_REQUIRED',
  'OWN_RECORD',
  'TIMESHEET_MODE',
  'TIMESHEET_LOCKED',
  'TIMESHEET_NOT_SUBMITTED',
  'WEEK_START',
  'BADGE_TAKEN',
  'CONNECTOR_INACTIVE',
  'CONNECTOR_TYPE',
  'CONNECTOR_CONFIG',
  'URL_NOT_ALLOWED',
  'PULL_FAILED',
  'DAY_NOT_ANOMALY',
  'RANGE_TOO_LONG',
  // Heures supplémentaires (6.19, ADR-074)
  'WEEK_IN_PROGRESS',
  'OVERTIME_NOT_PENDING',
  'OVERTIME_LOCKED',
  'OVERTIME_ADJUSTMENT',
  'REST_TYPE_REQUIRED',
  'REQUEST_NOT_PENDING',
  'REQUEST_DATE',
] as const;
export type TimeRule = (typeof TIME_RULES)[number];

// ---------------------------------------------------------------------------
// Heures (HH:MM) et calcul d'une journée (partagé navigateur / serveur, testé)
// ---------------------------------------------------------------------------

export interface PlannedSlot {
  kind: 'WORK' | 'REST';
  start: string | null;
  end: string | null;
  breakMinutes: number;
}
export const plannedMinutes = (p: PlannedSlot | null) =>
  p && p.kind === 'WORK' && p.start && p.end
    ? Math.max(0, toMinutes(p.end) - toMinutes(p.start) - p.breakMinutes)
    : 0;

export interface DayInput {
  planned: PlannedSlot | null;
  captureMode: CaptureMode;
  toleranceMinutes: number;
  /** Pointages valides du jour, en minutes locales depuis minuit, triés */
  punches: readonly { minutes: number; direction: PunchDirection }[];
  /** Part du jour couverte par un congé validé (0, 0,5 ou 1) */
  leave: number;
  /** Feuille de temps : minutes déclarées, et feuille validée ? */
  timesheet: { minutes: number; approved: boolean } | null;
}
export interface DayResult {
  plannedMinutes: number;
  workedMinutes: number;
  anomalies: { code: AnomalyCode; minutes?: number }[];
}

/**
 * Bilan d'une journée passée. Pointages : appariés entrée / sortie (sens inconnu : alterné) ;
 * une seule paire couvrant la pause planifiée est diminuée de cette pause. Un congé d'une
 * journée entière couvre tout ; une demi-journée de congé dispense des contrôles d'horaire.
 */
export function computeDay(input: DayInput): DayResult {
  const planned = plannedMinutes(input.planned);
  const anomalies: DayResult['anomalies'] = [];
  const working = planned > 0;
  if (input.captureMode === 'TIMESHEET') {
    const worked = input.timesheet?.minutes ?? 0;
    if (input.leave >= 1) return { plannedMinutes: planned, workedMinutes: worked, anomalies };
    if (working && !input.timesheet?.approved) anomalies.push({ code: 'TIMESHEET_PENDING' });
    else if (working && worked === 0 && input.leave === 0) anomalies.push({ code: 'ABSENCE' });
    else if (!working && worked > 0) anomalies.push({ code: 'UNPLANNED_WORK', minutes: worked });
    return { plannedMinutes: planned, workedMinutes: worked, anomalies };
  }
  // Appariement des pointages
  const pairs: [number, number][] = [];
  let open: number | null = null;
  let unpaired = 0;
  for (const p of input.punches) {
    const inward = p.direction === 'IN' || (p.direction === 'UNKNOWN' && open === null);
    if (inward) {
      if (open !== null) unpaired++;
      open = p.minutes;
    } else if (open === null) unpaired++;
    else {
      pairs.push([open, p.minutes]);
      open = null;
    }
  }
  if (open !== null) unpaired++;
  let worked = pairs.reduce((a, [s, e]) => a + Math.max(0, e - s), 0);
  const slot = input.planned;
  if (pairs.length === 1 && slot?.kind === 'WORK' && slot.breakMinutes > 0)
    worked = Math.max(0, worked - slot.breakMinutes);

  if (input.leave >= 1) return { plannedMinutes: planned, workedMinutes: worked, anomalies };
  if (unpaired > 0) anomalies.push({ code: 'MISSING_PUNCH' });
  if (!working) {
    if (input.punches.length > 0) anomalies.push({ code: 'UNPLANNED_WORK', minutes: worked });
    return { plannedMinutes: planned, workedMinutes: worked, anomalies };
  }
  if (input.punches.length === 0) {
    if (input.leave === 0) anomalies.push({ code: 'ABSENCE' });
    return { plannedMinutes: planned, workedMinutes: 0, anomalies };
  }
  if (input.leave === 0 && slot?.start && slot.end) {
    const first = input.punches[0]!.minutes;
    const last = input.punches.at(-1)!.minutes;
    const late = first - toMinutes(slot.start);
    if (late > input.toleranceMinutes) anomalies.push({ code: 'LATE', minutes: late });
    const early = toMinutes(slot.end) - last;
    if (pairs.length > 0 && early > input.toleranceMinutes)
      anomalies.push({ code: 'EARLY_LEAVE', minutes: early });
  }
  return { plannedMinutes: planned, workedMinutes: worked, anomalies };
}

/** Lundi de la semaine d'une date AAAA-MM-JJ */
export function weekStartOf(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  const shift = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Schémas communs
// ---------------------------------------------------------------------------
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_-]{1,29}$/, { message: 'Code : lettres, chiffres, _ ou - (2 à 30)' });
const day = z.iso.date();
const hhmm = z.string().regex(HHMM, { message: 'Heure HH:MM' });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const ref = z.object({ id: z.uuid(), code: z.string(), labels: z.record(z.string(), z.string()) });

const slotSchema = z
  .strictObject({ start: hhmm, end: hhmm, breakMinutes: z.number().int().min(0).max(480) })
  .refine((s) => toMinutes(s.end) > toMinutes(s.start), {
    message: 'La fin doit suivre le début (même jour)',
    path: ['end'],
  })
  .refine((s) => toMinutes(s.end) - toMinutes(s.start) > s.breakMinutes, {
    message: 'La pause dépasse la plage',
    path: ['breakMinutes'],
  });

// ---------------------------------------------------------------------------
// Paramètres
// ---------------------------------------------------------------------------
const cidr = z
  .string()
  .trim()
  .regex(/^(\d{1,3}\.){3}\d{1,3}(\/(\d|[12]\d|3[0-2]))?$|^[0-9a-fA-F:]+(\/\d{1,3})?$/, {
    message: 'Adresse ou réseau (CIDR)',
  });
export const timeSettingsSchema = z.object({
  webClocking: z.boolean(),
  allowedNetworks: z.array(z.string()),
  defaultScheduleId: z.uuid().nullable(),
});
export type TimeSettings = z.infer<typeof timeSettingsSchema>;
export const updateTimeSettingsSchema = z.strictObject({
  webClocking: z.boolean().optional(),
  allowedNetworks: z.array(cidr).max(50).optional(),
  defaultScheduleId: z.uuid().nullable().optional(),
});

// ---------------------------------------------------------------------------
// Horaires, postes types, attributions
// ---------------------------------------------------------------------------
export const scheduleInputSchema = z.strictObject({
  code,
  labels: labelsSchema,
  captureMode: z.enum(CAPTURE_MODES).default('PUNCH'),
  toleranceMinutes: z.number().int().min(0).max(120).default(5),
  /** Lundi … dimanche ; null = repos */
  days: z.array(slotSchema.nullable()).length(7),
  isActive: z.boolean().default(true),
  /** Seuil hebdomadaire des heures supplémentaires propre à l’horaire (minutes ; null : celui du client) */
  overtimeThresholdMinutes: z.number().int().min(60).max(4800).nullable().optional(),
});
export const updateScheduleSchema = z.strictObject({
  labels: labelsSchema.optional(),
  captureMode: z.enum(CAPTURE_MODES).optional(),
  toleranceMinutes: z.number().int().min(0).max(120).optional(),
  days: z.array(slotSchema.nullable()).length(7).optional(),
  isActive: z.boolean().optional(),
  /** Seuil hebdomadaire des heures supplémentaires propre à l’horaire (minutes ; null : celui du client) */
  overtimeThresholdMinutes: z.number().int().min(60).max(4800).nullable().optional(),
});
export const scheduleSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  captureMode: z.enum(CAPTURE_MODES),
  toleranceMinutes: z.number().int(),
  days: z.array(
    z.object({ start: z.string(), end: z.string(), breakMinutes: z.number() }).nullable(),
  ),
  weeklyMinutes: z.number(),
  overtimeThresholdMinutes: z.number().nullable(),
  isActive: z.boolean(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const shiftTypeInputSchema = z
  .strictObject({
    code,
    labels: labelsSchema,
    start: hhmm,
    end: hhmm,
    breakMinutes: z.number().int().min(0).max(480).default(0),
    isActive: z.boolean().default(true),
  })
  .refine((s) => toMinutes(s.end) > toMinutes(s.start), {
    message: 'Plage invalide',
    path: ['end'],
  });
export const updateShiftTypeSchema = z.strictObject({
  labels: labelsSchema.optional(),
  isActive: z.boolean().optional(),
});
export const shiftTypeSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  start: z.string(),
  end: z.string(),
  breakMinutes: z.number(),
  isActive: z.boolean(),
});
export type ShiftType = z.infer<typeof shiftTypeSchema>;

export const scheduleAssignmentInputSchema = z.strictObject({
  employmentId: z.uuid(),
  scheduleId: z.uuid(),
  validFrom: day,
});
export const scheduleAssignmentSchema = z.object({
  id: z.uuid(),
  person: timePersonSchema,
  schedule: ref,
  validFrom: day,
  validTo: day.nullable(),
});
export type ScheduleAssignment = z.infer<typeof scheduleAssignmentSchema>;

// ---------------------------------------------------------------------------
// Planning d'équipe
// ---------------------------------------------------------------------------
export const plannedDayInputSchema = z
  .strictObject({
    date: day,
    kind: z.enum(PLANNED_KINDS),
    shiftTypeId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    start: hhmm.nullish().transform((v) => v ?? null),
    end: hhmm.nullish().transform((v) => v ?? null),
    breakMinutes: z.number().int().min(0).max(480).default(0),
    note: optionalText(200),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'WORK' && !v.shiftTypeId) {
      if (!v.start || !v.end || toMinutes(v.end) <= toMinutes(v.start))
        ctx.addIssue({ code: 'custom', path: ['end'], message: 'Plage horaire requise' });
    }
  });
export type PlannedDayInput = z.output<typeof plannedDayInputSchema>;

export const planningDaySchema = z.object({
  date: day,
  kind: z.enum(['WORK', 'REST', 'NONE']),
  start: z.string().nullable(),
  end: z.string().nullable(),
  breakMinutes: z.number(),
  minutes: z.number(),
  source: z.enum(['SCHEDULE', 'MANUAL', 'NONE']),
  shiftType: ref.nullable(),
  note: z.string().nullable(),
  /** Part du jour couverte par un congé validé */
  leave: z.number(),
});
export type PlanningDay = z.infer<typeof planningDaySchema>;
export const planningSchema = z.object({
  from: day,
  to: day,
  people: z.array(
    z.object({
      person: timePersonSchema,
      schedule: ref.extend({ captureMode: z.enum(CAPTURE_MODES) }).nullable(),
      days: z.array(planningDaySchema),
      canEdit: z.boolean(),
    }),
  ),
});
export type Planning = z.infer<typeof planningSchema>;

// ---------------------------------------------------------------------------
// Pointages, journées, anomalies
// ---------------------------------------------------------------------------
export const punchSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  /** Heure locale (fuseau de l'établissement ou de la société) */
  localDate: day,
  localTime: z.string(),
  direction: z.enum(PUNCH_DIRECTIONS),
  source: z.enum(PUNCH_SOURCES),
  status: z.enum(PUNCH_STATUSES),
  connector: ref.nullable(),
  deviceId: z.string().nullable(),
  reason: z.string().nullable(),
  cancelReason: z.string().nullable(),
});
export type Punch = z.infer<typeof punchSchema>;
export const webPunchSchema = z.strictObject({ direction: z.enum(['IN', 'OUT']) });
export const manualPunchSchema = z.strictObject({
  employmentId: z.uuid(),
  date: day,
  time: hhmm,
  direction: z.enum(['IN', 'OUT']),
  reason: z.string().trim().min(3).max(500),
});
export const cancelPunchSchema = z.strictObject({ reason: z.string().trim().min(3).max(500) });

export const attendanceDaySchema = z.object({
  date: day,
  person: timePersonSchema,
  planned: planningDaySchema,
  plannedMinutes: z.number(),
  workedMinutes: z.number(),
  anomalies: z.array(z.object({ code: z.enum(ANOMALY_CODES), minutes: z.number().optional() })),
  status: z.enum(DAY_STATUSES),
  resolution: z
    .object({
      kind: z.enum(DAY_RESOLUTIONS),
      comment: z.string(),
      at: z.iso.datetime(),
      by: z.string(),
    })
    .nullable(),
  punches: z.array(punchSchema),
  canManage: z.boolean(),
});
export type AttendanceDay = z.infer<typeof attendanceDaySchema>;
export const resolveDaySchema = z.strictObject({
  resolution: z.enum(DAY_RESOLUTIONS),
  comment: z.string().trim().min(3).max(500),
});
export const attendanceQuerySchema = z.object({
  from: day,
  to: day,
  employmentId: z.uuid().optional(),
  onlyAnomalies: z.stringbool().optional(),
});
export const computeDaysSchema = z.strictObject({ from: day, to: day });

/** Ma présence : pointages du jour, planning du jour, mode de saisie */
export const myTodaySchema = z.object({
  person: timePersonSchema.nullable(),
  date: day,
  planned: planningDaySchema.nullable(),
  captureMode: z.enum(CAPTURE_MODES).nullable(),
  punches: z.array(punchSchema),
  webClocking: z.boolean(),
  next: z.enum(['IN', 'OUT']),
});
export type MyToday = z.infer<typeof myTodaySchema>;

// ---------------------------------------------------------------------------
// Feuilles de temps
// ---------------------------------------------------------------------------
export const timesheetSchema = z.object({
  id: z.uuid().nullable(),
  person: timePersonSchema,
  weekStart: day,
  /** Minutes déclarées par date */
  days: z.record(z.string(), z.number()),
  planned: z.record(z.string(), z.number()),
  comment: z.string().nullable(),
  status: z.enum(TIMESHEET_STATUSES),
  submittedAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionComment: z.string().nullable(),
  canEdit: z.boolean(),
  canDecide: z.boolean(),
});
export type Timesheet = z.infer<typeof timesheetSchema>;
export const saveTimesheetSchema = z.strictObject({
  days: z.record(day, z.number().int().min(0).max(1440)),
  comment: optionalText(1000),
});
export const decideTimesheetSchema = z
  .strictObject({
    decision: z.enum(['APPROVE', 'REJECT']),
    comment: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'REJECT' && !v.comment)
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Motif du refus requis' });
  });

// ---------------------------------------------------------------------------
// Connecteurs de pointeuses
// ---------------------------------------------------------------------------
/** Correspondance des colonnes (fichier) ou des champs (API interrogée) */
export const connectorMappingSchema = z.strictObject({
  /** Identifiant du pointage dans le système source (dédoublonnage) */
  externalId: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  /** Matricule ou numéro de badge, selon l'identification du connecteur */
  identifier: z.string().trim().min(1).max(100),
  /** Date et heure ensemble… */
  timestamp: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  /** … ou séparées */
  date: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  time: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  direction: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  device: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  dateFormat: z.enum(DATE_FORMATS).default('ISO'),
  /** Valeurs signifiant une entrée / une sortie (insensibles à la casse) */
  inValues: z.array(z.string().trim().min(1).max(30)).max(10).default(['IN', 'E', '1']),
  outValues: z.array(z.string().trim().min(1).max(30)).max(10).default(['OUT', 'S', '0']),
});
export type ConnectorMapping = z.output<typeof connectorMappingSchema>;

export const pullConfigSchema = z.strictObject({
  url: z.url().max(500),
  authType: z.enum(PULL_AUTH_TYPES).default('NONE'),
  /** BASIC : utilisateur ; API_KEY : nom de l'en-tête */
  username: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((v) => v || null),
  headerName: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  /** Paramètre de requête recevant la date du dernier pointage reçu (reprise) */
  sinceParam: z
    .string()
    .trim()
    .max(50)
    .nullish()
    .transform((v) => v || null),
  /** Chemin du tableau de pointages dans la réponse JSON (ex. data.items) ; vide = racine */
  arrayPath: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
  intervalMinutes: z.number().int().min(5).max(1440).default(15),
});
export type PullConfig = z.output<typeof pullConfigSchema>;

const connectorBase = {
  labels: labelsSchema,
  identifier: z.enum(CONNECTOR_IDENTIFIERS),
  /** Société des matricules (identification par matricule) */
  companyId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  /** Fuseau des heures sans décalage (IANA, ex. Africa/Casablanca) */
  timezone: z.string().trim().min(1).max(64).default('UTC'),
  mapping: connectorMappingSchema.nullish().transform((v) => v ?? null),
  pull: pullConfigSchema.nullish().transform((v) => v ?? null),
  /** Mot de passe, jeton ou clé de l'API interrogée (jamais relu) */
  secret: z
    .string()
    .min(1)
    .max(2000)
    .nullish()
    .transform((v) => v ?? null),
  isActive: z.boolean().default(true),
};
export const connectorInputSchema = z
  .strictObject({ code, type: z.enum(CONNECTOR_TYPES), ...connectorBase })
  .superRefine((v, ctx) => {
    if (v.type !== 'PUSH_API' && !v.mapping)
      ctx.addIssue({ code: 'custom', path: ['mapping'], message: 'Correspondance requise' });
    if (v.mapping && !v.mapping.timestamp && !(v.mapping.date && v.mapping.time))
      ctx.addIssue({ code: 'custom', path: ['mapping', 'timestamp'], message: 'Date et heure' });
    if (v.type === 'PULL_API' && !v.pull)
      ctx.addIssue({ code: 'custom', path: ['pull'], message: 'Adresse de l’API requise' });
  });
export const updateConnectorSchema = z.strictObject({
  labels: labelsSchema.optional(),
  identifier: z.enum(CONNECTOR_IDENTIFIERS).optional(),
  companyId: z.uuid().nullable().optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  mapping: connectorMappingSchema.nullable().optional(),
  pull: pullConfigSchema.nullable().optional(),
  secret: z.string().min(1).max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export const connectorSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  labels: z.record(z.string(), z.string()),
  type: z.enum(CONNECTOR_TYPES),
  identifier: z.enum(CONNECTOR_IDENTIFIERS),
  company: ref.nullable(),
  timezone: z.string(),
  mapping: connectorMappingSchema.nullable(),
  pull: pullConfigSchema.nullable(),
  hasSecret: z.boolean(),
  /** Clé d'envoi émise (PUSH_API) ; jamais relisible */
  hasIngestKey: z.boolean(),
  ingestUrl: z.string().nullable(),
  isActive: z.boolean(),
  lastRun: z
    .object({
      kind: z.enum(CONNECTOR_RUN_KINDS),
      status: z.enum(CONNECTOR_RUN_STATUSES),
      at: z.iso.datetime(),
    })
    .nullable(),
  cursor: z.iso.datetime().nullable(),
});
export type TimeConnector = z.infer<typeof connectorSchema>;
export const ingestKeySchema = z.object({ key: z.string(), ingestUrl: z.string() });

/** Corps JSON d'un envoi de pointages */
export const ingestPunchesSchema = z.strictObject({
  punches: z
    .array(
      z.strictObject({
        externalId: z.string().trim().min(1).max(100).optional(),
        badge: z.string().trim().min(1).max(100).optional(),
        employeeNumber: z.string().trim().min(1).max(100).optional(),
        at: z.string().min(1).max(40),
        direction: z.enum(PUNCH_DIRECTIONS).optional(),
        deviceId: z.string().trim().max(100).optional(),
      }),
    )
    .min(1)
    .max(INGEST_MAX_PUNCHES),
});
export type IngestPunch = z.infer<typeof ingestPunchesSchema>['punches'][number];

export const ingestResultSchema = z.object({
  runId: z.uuid().nullable(),
  received: z.number(),
  accepted: z.number(),
  duplicates: z.number(),
  rejected: z.array(z.object({ row: z.number(), reason: z.string() })),
});
export type IngestResult = z.infer<typeof ingestResultSchema>;

export const connectorRunSchema = z.object({
  id: z.uuid(),
  kind: z.enum(CONNECTOR_RUN_KINDS),
  status: z.enum(CONNECTOR_RUN_STATUSES),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  received: z.number(),
  accepted: z.number(),
  duplicates: z.number(),
  rejected: z.number(),
  error: z.string().nullable(),
  fileName: z.string().nullable(),
});
export type ConnectorRun = z.infer<typeof connectorRunSchema>;

export const badgeInputSchema = z.strictObject({
  employmentId: z.uuid(),
  code: z.string().trim().min(1).max(100),
});
export const badgeSchema = z.object({
  id: z.uuid(),
  person: timePersonSchema,
  code: z.string(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Badge = z.infer<typeof badgeSchema>;

export * from './overtime.js';
