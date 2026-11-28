import { z } from 'zod';
import { type Locale, SUPPORTED_LOCALES } from '../i18n.js';
import { NOTIFICATION_DEFAULTS } from './defaults.js';

/**
 * Notifications dans l'application et par e-mail (ADR-066).
 *
 * Catalogue FERMÉ des événements notifiés : chacun appartient à une catégorie (préférences
 * de l'utilisateur) et déclare les seules variables utilisables dans ses textes. Les textes
 * standard (fr, en, ar) sont fournis ici ; chaque client peut les personnaliser.
 *
 * Syntaxe des textes : `{{variable}}`, et `{{#variable}}…{{/variable}}` pour un passage
 * affiché seulement si la variable a une valeur. Aucune donnée confidentielle (C3 : montants,
 * salaires, coordonnées bancaires, motifs médicaux) n'est jamais proposée comme variable.
 */
export const NOTIFICATION_CATEGORIES = [
  'TASKS',
  'REQUESTS',
  'DELEGATIONS',
  'IMPORTS',
  'PAYROLL',
  'PAYSLIPS',
  'TRAINING',
  'PERFORMANCE',
  'TALENT',
  'TIME',
  'RECRUITMENT',
  'ANALYTICS',
  'REPORTS',
  'SECURITY',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Catégorie dont les e-mails ne peuvent pas être désactivés (sécurité du compte) */
export const MANDATORY_NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = ['SECURITY'];

/** Variables disponibles dans TOUS les textes */
export const COMMON_NOTIFICATION_VARIABLES = ['recipientName', 'tenantName'] as const;

export interface NotificationEventDefinition {
  category: NotificationCategory;
  /** Variables propres à l'événement (en plus des variables communes) */
  variables: readonly string[];
  /** E-mail seulement (le destinataire n'a pas encore accès à l'application) */
  emailOnly?: boolean;
}

export const NOTIFICATION_EVENTS = {
  'workflow.task_assigned': {
    category: 'TASKS',
    variables: ['requestType', 'summary', 'initiatorName', 'stepName', 'dueDate'],
  },
  'workflow.task_reminder': {
    category: 'TASKS',
    variables: [
      'requestType',
      'summary',
      'initiatorName',
      'stepName',
      'dueDate',
      'pendingDays',
      'reminderNumber',
    ],
  },
  'workflow.request_approved': {
    category: 'REQUESTS',
    variables: ['requestType', 'summary', 'initiatorName', 'decidedByName', 'comment'],
  },
  'workflow.request_rejected': {
    category: 'REQUESTS',
    variables: ['requestType', 'summary', 'initiatorName', 'decidedByName', 'comment'],
  },
  'workflow.request_failed': {
    category: 'REQUESTS',
    variables: ['requestType', 'summary', 'initiatorName'],
  },
  'leave.recorded': {
    category: 'REQUESTS',
    variables: ['leaveType', 'startDate', 'endDate', 'days', 'actorName'],
  },
  'leave.cancelled': {
    category: 'REQUESTS',
    variables: ['leaveType', 'startDate', 'endDate', 'days', 'actorName', 'comment'],
  },
  'delegation.received': {
    category: 'DELEGATIONS',
    variables: ['delegatorName', 'startDate', 'endDate', 'reason'],
  },
  'delegation.revoked': {
    category: 'DELEGATIONS',
    variables: ['delegatorName', 'startDate', 'endDate'],
  },
  'import.simulated': {
    category: 'IMPORTS',
    variables: ['fileName', 'importType', 'totalRows', 'validRows', 'errorRows'],
  },
  'import.completed': {
    category: 'IMPORTS',
    variables: ['fileName', 'importType', 'status', 'totalRows', 'appliedRows', 'errorRows'],
  },
  'payroll.run_completed': {
    category: 'PAYROLL',
    variables: ['companyName', 'period', 'status', 'employeeCount', 'errorCount'],
  },
  'payroll.bank_change_pending': {
    category: 'PAYROLL',
    variables: ['employeeName', 'requestedByName'],
  },
  'payroll.bank_change_approved': {
    category: 'PAYROLL',
    variables: ['employeeName', 'decidedByName'],
  },
  'payroll.bank_change_rejected': {
    category: 'PAYROLL',
    variables: ['employeeName', 'decidedByName', 'comment'],
  },
  'payroll.payslip_available': {
    category: 'PAYSLIPS',
    variables: ['companyName', 'period'],
  },
  /** Déclaration à déposer bientôt ou en retard (ADR-076) */
  'payroll.declaration_due': {
    category: 'PAYROLL',
    variables: ['companyName', 'declaration', 'period', 'dueDate'],
  },
  /** Attestations (ADR-076) */
  'employee.attestation_requested': {
    category: 'REQUESTS',
    variables: ['employeeName', 'documentName'],
  },
  'employee.attestation_decided': {
    category: 'REQUESTS',
    variables: ['documentName', 'decision', 'comment'],
  },
  /** Tableau de bord RH (ADR-077) : objectif franchi (agrégat, jamais une donnée individuelle) */
  /** Rapports personnalisés (ADR-078) : lien vers le rapport, jamais ses données */
  'report.ready': {
    category: 'REPORTS',
    variables: ['reportName'],
  },
  'analytics.threshold_breached': {
    category: 'ANALYTICS',
    variables: ['indicator', 'scope', 'period', 'value', 'target'],
  },
  'training.enrolled': {
    category: 'TRAINING',
    variables: ['courseTitle', 'startDate', 'endDate', 'location', 'hours'],
  },
  'training.session_cancelled': {
    category: 'TRAINING',
    variables: ['courseTitle', 'startDate', 'endDate', 'cancellationNote'],
  },
  'training.evaluation_available': {
    category: 'TRAINING',
    variables: ['courseTitle', 'evaluationKind', 'employeeName', 'endDate'],
  },
  'performance.objectives_setting': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'dueDate'],
  },
  'performance.objectives_validation': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'employeeName'],
  },
  'performance.objectives_validated': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'startDate'],
  },
  'performance.objectives_returned': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'comment'],
  },
  'performance.interview_scheduled': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'employeeName', 'scheduledAt', 'location'],
  },
  'performance.self_assessment': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'dueDate'],
  },
  'performance.manager_review': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'dueDate', 'employeeName'],
  },
  'performance.signature': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'employeeName'],
  },
  'performance.completed': {
    category: 'PERFORMANCE',
    variables: ['campaignName', 'year', 'employeeName'],
  },
  'talent.proposal_requested': {
    category: 'TALENT',
    variables: ['sessionName', 'year', 'count', 'dueDate'],
  },
  'talent.feedback_requested': {
    category: 'TALENT',
    variables: ['subjectName', 'dueDate'],
  },
  'talent.feedback_completed': {
    category: 'TALENT',
    variables: ['subjectName'],
  },
  'talent.mobility_wish': {
    category: 'TALENT',
    variables: ['employeeName', 'horizon'],
  },
  'time.timesheet_submitted': {
    category: 'TIME',
    variables: ['employeeName', 'weekStart'],
  },
  'time.timesheet_decided': {
    category: 'TIME',
    variables: ['weekStart', 'decision', 'comment'],
  },
  /** Heures supplémentaires (ADR-074) */
  'time.overtime_requested': {
    category: 'TIME',
    variables: ['employeeName', 'date', 'hours'],
  },
  'time.overtime_request_decided': {
    category: 'TIME',
    variables: ['date', 'hours', 'decision', 'comment'],
  },
  'time.overtime_to_validate': {
    category: 'TIME',
    variables: ['employeeName', 'weekStart', 'hours'],
  },
  'time.overtime_week_decided': {
    category: 'TIME',
    variables: ['weekStart', 'hours', 'decision', 'compensation', 'comment'],
  },
  'time.overtime_cap': {
    category: 'TIME',
    variables: ['employeeName', 'year', 'usedHours', 'capHours', 'level'],
  },
  'recruitment.requisition_decided': {
    category: 'RECRUITMENT',
    variables: ['title', 'decision'],
  },
  'recruitment.interview_scheduled': {
    category: 'RECRUITMENT',
    variables: ['candidateName', 'openingTitle', 'scheduledAt'],
  },
  'recruitment.offer_decided': {
    category: 'RECRUITMENT',
    variables: ['candidateName', 'openingTitle', 'decision'],
  },
  /** Au candidat (sans compte) : accusé de réception */
  'recruitment.application_received': {
    category: 'RECRUITMENT',
    variables: ['openingTitle'],
    emailOnly: true,
  },
  /** Au candidat (sans compte) : candidature non retenue */
  'recruitment.application_rejected': {
    category: 'RECRUITMENT',
    variables: ['openingTitle'],
    emailOnly: true,
  },
  'security.invitation': {
    category: 'SECURITY',
    variables: ['expiresAt'],
    emailOnly: true,
  },
  'security.password_reset': {
    category: 'SECURITY',
    variables: ['expiresAt'],
    emailOnly: true,
  },
  'security.password_changed': {
    category: 'SECURITY',
    variables: ['changedAt'],
  },
  /** Mot de passe provisoire fixé par un administrateur (ADR-069) */
  'security.temporary_password': {
    category: 'SECURITY',
    variables: ['expiresAt'],
    emailOnly: true,
  },
  'security.mfa_enabled': {
    category: 'SECURITY',
    variables: ['changedAt'],
  },
} as const satisfies Record<string, NotificationEventDefinition>;

export type NotificationEventType = keyof typeof NOTIFICATION_EVENTS;
export const NOTIFICATION_EVENT_TYPES = Object.keys(NOTIFICATION_EVENTS) as [
  NotificationEventType,
  ...NotificationEventType[],
];

/** Variables utilisables dans les textes d'un événement (communes + propres) */
export function notificationVariables(eventType: NotificationEventType): readonly string[] {
  return [...COMMON_NOTIFICATION_VARIABLES, ...NOTIFICATION_EVENTS[eventType].variables];
}

export interface NotificationText {
  title: string;
  body: string;
}

/** Texte standard d'un événement dans une langue */
export function defaultNotificationText(
  eventType: NotificationEventType,
  locale: Locale,
): NotificationText {
  // Complétude (chaque événement, chaque langue) vérifiée par les tests du catalogue
  return NOTIFICATION_DEFAULTS[eventType]![locale];
}

export const NOTIFICATION_LIMITS = { title: 200, body: 4000 } as const;

// ---------------------------------------------------------------------------
// Textes : contrôle et rendu (partagés navigateur / serveur)
// ---------------------------------------------------------------------------
const NAME = '[A-Za-z][A-Za-z0-9]*';
const PLACEHOLDER = new RegExp(`\\{\\{\\s*(${NAME})\\s*\\}\\}`, 'g');
const SECTION = new RegExp(`\\{\\{#(${NAME})\\}\\}([\\s\\S]*?)\\{\\{\\/\\1\\}\\}`, 'g');
const SECTION_TAG = new RegExp(`\\{\\{[#/](${NAME})\\}\\}`, 'g');

export const NOTIFICATION_TEMPLATE_ISSUES = ['UNKNOWN_VARIABLE', 'MALFORMED'] as const;
export interface NotificationTemplateIssue {
  code: (typeof NOTIFICATION_TEMPLATE_ISSUES)[number];
  variable?: string;
}

/** Anomalies d'un texte : variable inconnue, accolades ou bloc mal formés */
export function notificationTemplateIssues(
  text: string,
  allowed: readonly string[],
): NotificationTemplateIssue[] {
  const issues: NotificationTemplateIssue[] = [];
  const unknown = new Set<string>();
  let rest = text;
  // Blocs complets d'abord (ouverture et fermeture du même nom), imbriqués compris
  for (let guard = 0; guard < 10; guard++) {
    const next = rest.replace(SECTION, (_m, name: string, inner: string) => {
      if (!allowed.includes(name)) unknown.add(name);
      return inner;
    });
    if (next === rest) break;
    rest = next;
  }
  rest = rest.replace(PLACEHOLDER, (_m, name: string) => {
    if (!allowed.includes(name)) unknown.add(name);
    return '';
  });
  for (const name of unknown) issues.push({ code: 'UNKNOWN_VARIABLE', variable: name });
  // Restes : bloc sans fermeture, accolades isolées, nom invalide
  SECTION_TAG.lastIndex = 0;
  if (SECTION_TAG.test(rest) || rest.includes('{{') || rest.includes('}}')) {
    issues.push({ code: 'MALFORMED' });
  }
  return issues;
}

/**
 * Rendu d'un texte avec des valeurs DÉJÀ mises en forme (dates, nombres dans la langue du
 * destinataire). Variable sans valeur : texte vide ; bloc conditionnel : retiré.
 */
export function renderNotificationTemplate(
  text: string,
  values: Readonly<Record<string, string | undefined>>,
): string {
  let out = text;
  for (let guard = 0; guard < 10; guard++) {
    const next = out.replace(SECTION, (_m, name: string, inner: string) =>
      values[name] ? inner : '',
    );
    if (next === out) break;
    out = next;
  }
  return out.replace(PLACEHOLDER, (_m, name: string) => values[name] ?? '');
}

// ---------------------------------------------------------------------------
// Schémas d'échange
// ---------------------------------------------------------------------------
const eventTypeSchema = z.enum(NOTIFICATION_EVENT_TYPES);
const categorySchema = z.enum(NOTIFICATION_CATEGORIES);

export const notificationSchema = z.object({
  id: z.uuid(),
  eventType: z.string(),
  category: categorySchema,
  title: z.string(),
  body: z.string(),
  /** Chemin dans l'application (sans la langue), ex. `/app/tasks` */
  link: z.string().nullable(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});
export type NotificationDto = z.infer<typeof notificationSchema>;

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.uuid().optional(),
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const notificationSummarySchema = z.object({ unread: z.number().int() });
export type NotificationSummary = z.infer<typeof notificationSummarySchema>;

export const notificationPreferenceSchema = z.object({
  category: categorySchema,
  email: z.boolean(),
  /** Catégorie de sécurité : e-mail toujours envoyé */
  locked: z.boolean(),
});
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;

export const updateNotificationPreferencesSchema = z.strictObject({
  preferences: z
    .array(z.strictObject({ category: categorySchema, email: z.boolean() }))
    .min(1)
    .max(NOTIFICATION_CATEGORIES.length),
});
export type UpdateNotificationPreferences = z.infer<typeof updateNotificationPreferencesSchema>;

export const notificationTextSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(NOTIFICATION_LIMITS.title)
    .refine((v) => !/[\r\n]/.test(v), { message: 'Une seule ligne' }),
  body: z.string().trim().min(1).max(NOTIFICATION_LIMITS.body),
});
export type SaveNotificationTemplate = z.infer<typeof notificationTextSchema>;

export const notificationTemplateParamsSchema = z.object({
  eventType: eventTypeSchema,
  locale: z.enum(SUPPORTED_LOCALES),
});

export const notificationTemplateSchema = z.object({
  eventType: eventTypeSchema,
  category: categorySchema,
  mandatory: z.boolean(),
  emailOnly: z.boolean(),
  variables: z.array(z.string()),
  texts: z.array(
    z.object({
      locale: z.enum(SUPPORTED_LOCALES),
      title: z.string(),
      body: z.string(),
      customized: z.boolean(),
      defaultTitle: z.string(),
      defaultBody: z.string(),
      updatedAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type NotificationTemplate = z.infer<typeof notificationTemplateSchema>;

export const previewNotificationSchema = notificationTextSchema.extend({
  eventType: eventTypeSchema,
  locale: z.enum(SUPPORTED_LOCALES),
});
export type PreviewNotification = z.infer<typeof previewNotificationSchema>;

export const notificationPreviewSchema = z.object({
  title: z.string(),
  body: z.string(),
  /** E-mail complet (mise en page du client), données d'exemple */
  html: z.string(),
});
export type NotificationPreview = z.infer<typeof notificationPreviewSchema>;

export const MAIL_DELIVERY_MODES = ['SMTP', 'FILE', 'DISABLED'] as const;
export type MailDeliveryMode = (typeof MAIL_DELIVERY_MODES)[number];

export const notificationSettingsSchema = z.object({
  /** Première relance après N jours sans décision ; 0 : aucune relance */
  reminderAfterDays: z.number().int(),
  reminderRepeatDays: z.number().int(),
  reminderMax: z.number().int(),
  /** Mode d'envoi des e-mails de l'instance (configuration du serveur) */
  delivery: z.enum(MAIL_DELIVERY_MODES),
  /** Le client envoie par son propre serveur (activé), ADR-084 */
  ownServer: z.boolean(),
});
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const updateNotificationSettingsSchema = z.strictObject({
  reminderAfterDays: z.number().int().min(0).max(30),
  reminderRepeatDays: z.number().int().min(1).max(30),
  reminderMax: z.number().int().min(1).max(10),
});
export type UpdateNotificationSettings = z.infer<typeof updateNotificationSettingsSchema>;

export const EMAIL_STATUSES = ['QUEUED', 'SENT', 'FAILED', 'CANCELLED'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const emailLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
  status: z.enum(EMAIL_STATUSES).optional(),
});

/** Journal des envois : métadonnées seulement (le contenu est effacé après l'envoi) */
export const emailLogEntrySchema = z.object({
  id: z.uuid(),
  eventType: z.string(),
  category: categorySchema,
  toAddress: z.string(),
  recipientName: z.string().nullable(),
  status: z.enum(EMAIL_STATUSES),
  attempts: z.number().int(),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
});
export type EmailLogEntry = z.infer<typeof emailLogEntrySchema>;

// ── Serveur d'envoi propre au client (ADR-084) ──

/** Chiffrement de la connexion : STARTTLS exigé (587, 25, 2525) ou TLS direct (465) */
export const MAIL_SERVER_SECURITY = ['STARTTLS', 'TLS'] as const;
export type MailServerSecurity = (typeof MAIL_SERVER_SECURITY)[number];
/** Ports SMTP acceptés (aucun autre service ne peut être atteint par ce biais) */
export const MAIL_SERVER_PORTS = [25, 465, 587, 2525] as const;
/** Cause d'un échec du test d'envoi */
export const MAIL_SERVER_TEST_FAILURES = [
  'HOST_NOT_FOUND',
  'HOST_NOT_ALLOWED',
  'CONNECTION',
  'TIMEOUT',
  'TLS',
  'AUTH',
  'SENDER_REFUSED',
  'RECIPIENT_REFUSED',
  'UNKNOWN',
] as const;
export type MailServerTestFailure = (typeof MAIL_SERVER_TEST_FAILURES)[number];

/** Nom d'hôte DNS ou adresse IPv4 (pas d'URL, pas de port, pas d'espace) */
const HOST_PATTERN =
  /^(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|\d{1,3}(?:\.\d{1,3}){3})$/;

export const mailServerTestSchema = z.object({
  at: z.iso.datetime(),
  ok: z.boolean(),
  failure: z.enum(MAIL_SERVER_TEST_FAILURES).nullable(),
  /** Réponse du serveur (sans secret), pour le diagnostic */
  detail: z.string().nullable(),
});
export type MailServerTest = z.infer<typeof mailServerTestSchema>;

export const mailServerSchema = z.object({
  /** Fonction ouverte sur cette installation (sinon : serveur de l'installation seul) */
  allowed: z.boolean(),
  configured: z.boolean(),
  /** Les e-mails du client partent par ce serveur */
  enabled: z.boolean(),
  host: z.string().nullable(),
  port: z.number().int().nullable(),
  security: z.enum(MAIL_SERVER_SECURITY).nullable(),
  username: z.string().nullable(),
  /** Un mot de passe est enregistré (il n'est jamais renvoyé) */
  hasPassword: z.boolean(),
  fromAddress: z.string().nullable(),
  /** Nom d'expéditeur ; vide : nom du client */
  fromName: z.string().nullable(),
  replyTo: z.string().nullable(),
  lastTest: mailServerTestSchema.nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type MailServer = z.infer<typeof mailServerSchema>;

export const saveMailServerSchema = z.strictObject({
  host: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(253)
    .regex(HOST_PATTERN, 'Expected a host name or an IPv4 address'),
  port: z
    .number()
    .int()
    .refine((p) => (MAIL_SERVER_PORTS as readonly number[]).includes(p), {
      message: `Expected one of ${MAIL_SERVER_PORTS.join(', ')}`,
    }),
  security: z.enum(MAIL_SERVER_SECURITY),
  /** Identifiant de connexion ; null : serveur sans authentification */
  username: z.string().trim().min(1).max(254).nullable(),
  /** Absent : mot de passe enregistré conservé */
  password: z.string().min(1).max(512).optional(),
  fromAddress: z.email().max(254),
  fromName: z.string().trim().min(1).max(100).nullable(),
  replyTo: z.email().max(254).nullable(),
});
export type SaveMailServer = z.infer<typeof saveMailServerSchema>;

/** État du serveur d'un client vu par le SuperAdmin (aucun identifiant, aucun secret) */
export const platformMailServerSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  host: z.string().nullable(),
  fromAddress: z.string().nullable(),
  lastTest: mailServerTestSchema.nullable(),
});
export type PlatformMailServer = z.infer<typeof platformMailServerSchema>;

export const reminderRunSchema = z.object({ reminders: z.number().int() });
export type ReminderRun = z.infer<typeof reminderRunSchema>;
