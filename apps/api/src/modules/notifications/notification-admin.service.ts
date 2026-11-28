import {
  type EmailLogEntry,
  ErrorCode,
  type Locale,
  MANDATORY_NOTIFICATION_CATEGORIES,
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_TYPES,
  type NotificationCategory,
  type NotificationEventType,
  type NotificationPreview,
  type NotificationSettings,
  type NotificationTemplate,
  SUPPORTED_LOCALES,
  type SaveNotificationTemplate,
  type UpdateNotificationSettings,
  defaultNotificationText,
  notificationTemplateIssues,
  notificationVariables,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { type CursorPage, cursorArgs, iso, toCursorPage } from '../../core/http/pagination.js';
import { MailTransport } from './mail-transport.js';
import type { NotificationValue } from './notification-render.js';
import { NotificationsService } from './notifications.service.js';
import { TenantMailServerService } from './tenant-mail-server.service.js';

/** Valeurs d'exemple de l'aperçu (jamais de données réelles) */
const SAMPLE: Record<string, NotificationValue> = {
  requestType: { labels: { fr: 'Demande de congés', en: 'Leave request', ar: 'طلب إجازة' } },
  summary: 'Sara Alami — CP 2026-12-01 → 2026-12-03',
  initiatorName: 'Sara Alami',
  stepName: {
    labels: { fr: 'Validation du manager', en: 'Manager approval', ar: 'مصادقة المدير' },
  },
  dueDate: { date: '2026-12-05' },
  pendingDays: 3,
  reminderNumber: 1,
  decidedByName: 'Karim Bennani',
  comment: { labels: { fr: 'Bon repos !', en: 'Enjoy your rest!', ar: 'استراحة طيبة!' } },
  leaveType: { labels: { fr: 'Congés payés', en: 'Paid leave', ar: 'عطلة مدفوعة الأجر' } },
  startDate: { date: '2026-12-01' },
  endDate: { date: '2026-12-03' },
  days: 3,
  actorName: 'Karim Bennani',
  delegatorName: 'Karim Bennani',
  reason: { labels: { fr: 'Congés annuels', en: 'Annual leave', ar: 'عطلة سنوية' } },
  fileName: 'collaborateurs.xlsx',
  importType: { labels: { fr: 'Collaborateurs', en: 'Employees', ar: 'الموظفون' } },
  totalRows: 120,
  validRows: 118,
  appliedRows: 118,
  errorRows: 2,
  status: { labels: { fr: 'terminé', en: 'completed', ar: 'مكتمل' } },
  companyName: 'Atlas Maroc',
  period: { month: '2026-11' },
  employeeCount: 42,
  errorCount: 0,
  employeeName: 'Sara Alami',
  requestedByName: 'Karim Bennani',
  expiresAt: { datetime: '2026-12-08T09:00:00.000Z' },
  changedAt: { datetime: '2026-12-01T09:00:00.000Z' },
};

/** Texte refusé : anomalies par champ (variable inconnue, accolades mal formées) */
function templateInvalid(errors: { path: string; code: string; message: string }[]) {
  return new DomainError(
    ErrorCode.NOTIFICATION_TEMPLATE_INVALID,
    422,
    'The text contains unknown variables or malformed braces.',
    errors,
  );
}

/**
 * Paramétrage des notifications d'un client (ADR-066, `notification.settings:manage`) :
 * textes personnalisés par événement et par langue (retour au texte standard possible),
 * aperçu sur des données d'exemple, relances des validations, journal des envois.
 */
@Injectable()
export class NotificationAdminService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly notifications: NotificationsService,
    private readonly transport: MailTransport,
    private readonly servers: TenantMailServerService,
  ) {}

  private audit(tx: TenantTransaction, action: string, after: object) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'notifications',
      action,
      entityType: 'tenant',
      entityId: currentTenantActor().tenantId,
      after,
    });
  }

  async templates(): Promise<NotificationTemplate[]> {
    const rows = await this.db.run((tx) => tx.notificationTemplate.findMany());
    return NOTIFICATION_EVENT_TYPES.map((eventType) => {
      const definition: { category: NotificationCategory; emailOnly?: boolean } =
        NOTIFICATION_EVENTS[eventType];
      return {
        eventType,
        category: definition.category,
        mandatory: MANDATORY_NOTIFICATION_CATEGORIES.includes(definition.category),
        emailOnly: definition.emailOnly ?? false,
        variables: [...notificationVariables(eventType)],
        texts: SUPPORTED_LOCALES.map((locale) => {
          const standard = defaultNotificationText(eventType, locale);
          const custom = rows.find((r) => r.eventType === eventType && r.locale === locale);
          return {
            locale,
            title: custom?.title ?? standard.title,
            body: custom?.body ?? standard.body,
            customized: !!custom,
            defaultTitle: standard.title,
            defaultBody: standard.body,
            updatedAt: iso(custom?.updatedAt),
          };
        }),
      };
    });
  }

  private check(eventType: NotificationEventType, text: SaveNotificationTemplate) {
    const allowed = notificationVariables(eventType);
    const errors = (['title', 'body'] as const).flatMap((field) =>
      notificationTemplateIssues(text[field], allowed).map((issue) => ({
        path: field,
        code: issue.code,
        message:
          issue.code === 'UNKNOWN_VARIABLE'
            ? `Unknown variable "${issue.variable}".`
            : 'Malformed braces or unclosed block.',
      })),
    );
    if (errors.length) throw templateInvalid(errors);
  }

  async save(
    eventType: NotificationEventType,
    locale: Locale,
    text: SaveNotificationTemplate,
  ): Promise<NotificationTemplate> {
    const actor = currentTenantActor();
    this.check(eventType, text);
    await this.db.run(async (tx) => {
      await tx.notificationTemplate.upsert({
        where: { tenantId_eventType_locale: { tenantId: actor.tenantId, eventType, locale } },
        create: { tenantId: actor.tenantId, eventType, locale, ...text, updatedBy: actor.userId },
        update: { ...text, updatedBy: actor.userId },
      });
      await this.audit(tx, 'notification.template_saved', { eventType, locale });
    });
    return (await this.templates()).find((t) => t.eventType === eventType)!;
  }

  /** Retour au texte standard */
  async reset(eventType: NotificationEventType, locale: Locale): Promise<NotificationTemplate> {
    await this.db.run(async (tx) => {
      const removed = await tx.notificationTemplate.deleteMany({ where: { eventType, locale } });
      if (removed.count) await this.audit(tx, 'notification.template_reset', { eventType, locale });
    });
    return (await this.templates()).find((t) => t.eventType === eventType)!;
  }

  async preview(input: {
    eventType: NotificationEventType;
    locale: Locale;
    title: string;
    body: string;
  }): Promise<NotificationPreview> {
    this.check(input.eventType, input);
    return this.db.run((tx) =>
      this.notifications.preview(tx, {
        eventType: input.eventType,
        locale: input.locale,
        text: { title: input.title, body: input.body },
        values: SAMPLE,
        link: NOTIFICATION_EVENTS[input.eventType].category === 'SECURITY' ? null : '/app',
      }),
    );
  }

  async settings(): Promise<NotificationSettings> {
    const [row, server] = await Promise.all([
      this.db.run((tx) => this.notifications.reminderSettings(tx)),
      this.servers.get(),
    ]);
    return { ...row, delivery: this.deliveryMode(), ownServer: server.enabled };
  }

  private deliveryMode(): NotificationSettings['delivery'] {
    return this.transport.mode === 'smtp'
      ? 'SMTP'
      : this.transport.mode === 'file'
        ? 'FILE'
        : 'DISABLED';
  }

  async updateSettings(input: UpdateNotificationSettings): Promise<NotificationSettings> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      await tx.notificationSetting.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, ...input, updatedBy: actor.userId },
        update: { ...input, updatedBy: actor.userId },
      });
      await this.audit(tx, 'notification.settings_updated', input);
    });
    return this.settings();
  }

  /** Journal des envois : métadonnées seulement (le contenu est effacé après l'envoi) */
  async emails(query: {
    limit: number;
    cursor?: string | undefined;
    status?: EmailLogEntry['status'] | undefined;
  }): Promise<CursorPage<EmailLogEntry>> {
    return this.db.run(async (tx) => {
      const rows = await tx.emailMessage.findMany({
        ...cursorArgs(query, 'createdAt'),
        where: query.status ? { status: query.status } : {},
        select: {
          id: true,
          eventType: true,
          category: true,
          toAddress: true,
          status: true,
          attempts: true,
          createdAt: true,
          sentAt: true,
          lastError: true,
          user: { select: { displayName: true } },
        },
      });
      return toCursorPage(rows, query.limit, (r) => ({
        id: r.id,
        eventType: r.eventType,
        category: r.category as NotificationCategory,
        toAddress: r.toAddress,
        recipientName: r.user?.displayName ?? null,
        status: r.status,
        attempts: r.attempts,
        createdAt: r.createdAt.toISOString(),
        sentAt: iso(r.sentAt),
        lastError: r.lastError,
      }));
    });
  }
}
