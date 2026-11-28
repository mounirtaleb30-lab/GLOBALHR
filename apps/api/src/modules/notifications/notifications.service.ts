import {
  type Locale,
  MANDATORY_NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_EVENTS,
  type NotificationCategory,
  type NotificationDto,
  type NotificationEventType,
  type NotificationPreference,
  type NotificationSummary,
  type UpdateNotificationPreferences,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { type CursorPage, cursorArgs, iso, toCursorPage } from '../../core/http/pagination.js';
import { SecretBox } from '../../core/security/crypto.js';
import { MailRunner, emailContentContext } from './mail-runner.js';
import { MailTransport } from './mail-transport.js';
import { ownMailServerEnabled } from './tenant-mail-server.service.js';
import {
  type NotificationValues,
  asLocale,
  buildEmail,
  renderNotification,
} from './notification-render.js';

type Tx = Prisma.TransactionClient;

/** Contenu chiffré d'un e-mail en file (effacé après l'envoi) */
export interface EmailContent {
  fromName: string;
  subject: string;
  text: string;
  html: string;
}

export interface NotifyInput {
  eventType: NotificationEventType;
  /** Comptes destinataires (doublons et valeurs vides ignorés) */
  recipients: readonly (string | null | undefined)[];
  /** Personnes à ne pas notifier (ex. l'auteur de l'action) */
  exclude?: readonly (string | null | undefined)[];
  values: NotificationValues;
  /** Chemin dans l'application, ex. `/app/tasks` */
  link?: string | null;
  entity?: { type: string; id: string };
  /** Identifie l'occurrence : la même clé ne notifie jamais deux fois une personne */
  dedupKey: string;
  /** Client concerné, hors contexte de requête authentifiée (liens de connexion) */
  tenantId?: string;
}

interface Recipient {
  id: string;
  email: string;
  displayName: string;
  locale: string | null;
}

/**
 * Notifications (ADR-066). `notify()` s'exécute DANS la transaction de l'action métier :
 * notification et e-mail n'existent que si l'action est validée. Pour chaque destinataire :
 * texte du client (ou standard) dans SA langue, notification dans l'application, et e-mail
 * mis en file (chiffré) si l'envoi est configuré et que ses préférences le permettent — les
 * e-mails de sécurité ne se désactivent pas.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: TenantDatabase,
    private readonly box: SecretBox,
    private readonly transport: MailTransport,
    private readonly runner: MailRunner,
  ) {}

  private tenantId(): string {
    const tenantId = RequestContext.get()?.tenantId;
    if (!tenantId) throw new Error('Notifications require a tenant context');
    return tenantId;
  }

  private async tenantLook(tx: Tx, tenantId: string) {
    // Requêtes successives : une transaction n'exécute qu'une requête à la fois
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { name: true, defaultLocale: true },
    });
    const branding = await tx.tenantBranding.findUnique({
      where: { tenantId },
      select: { primaryColor: true },
    });
    return {
      name: tenant.name,
      locale: asLocale(tenant.defaultLocale),
      color: branding?.primaryColor ?? null,
    };
  }

  /** Un e-mail peut-il partir : serveur de l'installation, ou serveur propre du client activé */
  private async canEmail(tx: Tx, tenantId: string): Promise<boolean> {
    return this.transport.enabled || ownMailServerEnabled(tx, tenantId, this.config);
  }

  /** Lien absolu vers l'application, dans la langue du destinataire */
  appUrl(locale: Locale, link: string): string {
    return `${this.config.WEB_ORIGIN}/${locale}${link}`;
  }

  private async prepare(
    tx: Tx,
    tenantId: string,
    eventType: NotificationEventType,
    users: Recipient[],
    values: NotificationValues,
    link: string | null,
    actionUrl: ((locale: Locale) => string | null) | null,
  ) {
    const look = await this.tenantLook(tx, tenantId);
    const customs = await tx.notificationTemplate.findMany({
      where: { eventType },
      select: { locale: true, title: true, body: true },
    });
    return users.map((user) => {
      const locale = asLocale(user.locale, look.locale);
      const custom = customs.find((c) => c.locale === locale) ?? null;
      const text = renderNotification({
        eventType,
        locale,
        custom,
        values: { ...values, recipientName: user.displayName, tenantName: look.name },
      });
      const url = actionUrl ? actionUrl(locale) : link ? this.appUrl(locale, link) : null;
      const email = buildEmail({
        eventType,
        locale,
        tenantName: look.name,
        brandColor: look.color,
        title: text.title,
        body: text.body,
        actionUrl: url,
      });
      return { user, locale, text, email, fromName: look.name };
    });
  }

  private emailRow(
    tenantId: string,
    eventType: NotificationEventType,
    p: { user: Recipient; locale: Locale; email: { subject: string; text: string; html: string } },
    fromName: string,
    dedupKey: string,
  ): Prisma.EmailMessageCreateManyInput {
    const id = uuidv7();
    const content: EmailContent = { fromName, ...p.email };
    return {
      id,
      tenantId,
      userId: p.user.id,
      toAddress: p.user.email,
      locale: p.locale,
      eventType,
      category: NOTIFICATION_EVENTS[eventType].category,
      contentEnc: this.box.encrypt(JSON.stringify(content), emailContentContext(tenantId, id)),
      dedupKey: `${dedupKey}:${p.user.id}`.slice(0, 200),
    };
  }

  /** Notifie les destinataires, dans la transaction de l'appelant */
  async notify(tx: TenantTransaction, input: NotifyInput): Promise<void> {
    const tenantId = input.tenantId ?? this.tenantId();
    const excluded = new Set(input.exclude?.filter((v): v is string => !!v));
    const ids = [...new Set(input.recipients.filter((v): v is string => !!v && !excluded.has(v)))];
    if (!ids.length) return;
    const definition: { category: NotificationCategory; emailOnly?: boolean } =
      NOTIFICATION_EVENTS[input.eventType];
    const users = await tx.user.findMany({
      where: { id: { in: ids }, status: 'ACTIVE' },
      select: { id: true, email: true, displayName: true, locale: true },
    });
    if (!users.length) return;
    const mandatory = MANDATORY_NOTIFICATION_CATEGORIES.includes(definition.category);
    const emailing = await this.canEmail(tx, tenantId);
    const optedOut = new Set(
      mandatory || !emailing
        ? []
        : (
            await tx.notificationPreference.findMany({
              where: { userId: { in: users.map((u) => u.id) }, category: definition.category },
              select: { userId: true, email: true },
            })
          )
            .filter((p) => !p.email)
            .map((p) => p.userId),
    );
    const link = input.link ?? null;
    const prepared = await this.prepare(
      tx,
      tenantId,
      input.eventType,
      users,
      input.values,
      link,
      null,
    );
    if (!definition.emailOnly) {
      await tx.notification.createMany({
        data: prepared.map((p) => ({
          tenantId,
          userId: p.user.id,
          eventType: input.eventType,
          category: definition.category,
          title: p.text.title,
          body: p.text.body,
          link,
          entityType: input.entity?.type ?? null,
          entityId: input.entity?.id ?? null,
          dedupKey: input.dedupKey.slice(0, 200),
        })),
        skipDuplicates: true,
      });
    }
    if (emailing) {
      const emails = prepared
        .filter((p) => !optedOut.has(p.user.id))
        .map((p) => this.emailRow(tenantId, input.eventType, p, p.fromName, input.dedupKey));
      if (emails.length) {
        await tx.emailMessage.createMany({ data: emails, skipDuplicates: true });
        this.runner.kick(tenantId);
      }
    }
  }

  /**
   * Lien d'activation ou de réinitialisation par e-mail (ADR-066) : jamais conservé en clair
   * (contenu chiffré, effacé après l'envoi). Utilisable aussi par l'espace SuperAdmin (rôle
   * ghr_platform : lecture des textes du client, ajout dans la file). Renvoie `MANUAL` quand
   * aucun envoi n'est configuré : le lien est alors remis à l'administrateur.
   */
  async deliverLink(
    tx: Tx,
    input: {
      tenantId: string;
      userId: string;
      eventType: 'security.invitation' | 'security.password_reset';
      url: string;
      expiresAt: Date;
      dedupKey: string;
    },
  ): Promise<'EMAIL' | 'MANUAL'> {
    if (!(await this.canEmail(tx, input.tenantId))) return 'MANUAL';
    // Colonnes d'identité seulement (lisibles aussi par le rôle ghr_platform)
    const user = await tx.user.findUniqueOrThrow({
      where: { id: input.userId },
      select: { id: true, email: true, displayName: true, locale: true },
    });
    const [p] = await this.prepare(
      tx,
      input.tenantId,
      input.eventType,
      [user],
      { expiresAt: { datetime: input.expiresAt.toISOString() } },
      null,
      () => input.url,
    );
    await tx.emailMessage.createMany({
      data: [this.emailRow(input.tenantId, input.eventType, p!, p!.fromName, input.dedupKey)],
      skipDuplicates: true,
    });
    this.runner.kick(input.tenantId);
    return 'EMAIL';
  }

  /**
   * E-mail à une personne sans compte (candidat, ADR-072) : texte personnalisable du client,
   * jamais de notification dans l'application. Sans envoi configuré : rien n'est mis en file.
   */
  async emailExternal(
    tx: Tx,
    input: {
      tenantId?: string;
      eventType: NotificationEventType;
      to: { email: string; name: string; locale: string | null };
      values: NotificationValues;
      dedupKey: string;
    },
  ): Promise<boolean> {
    const tenantId = input.tenantId ?? this.tenantId();
    if (!(await this.canEmail(tx, tenantId))) return false;
    const recipient = {
      id: 'external',
      email: input.to.email,
      displayName: input.to.name,
      locale: input.to.locale,
    };
    const [p] = await this.prepare(
      tx,
      tenantId,
      input.eventType,
      [recipient],
      input.values,
      null,
      null,
    );
    const row = this.emailRow(tenantId, input.eventType, p!, p!.fromName, input.dedupKey);
    await tx.emailMessage.createMany({ data: [{ ...row, userId: null }], skipDuplicates: true });
    this.runner.kick(tenantId);
    return true;
  }

  /** Relances des validations du client (valeurs par défaut sans paramétrage) */
  async reminderSettings(tx: TenantTransaction) {
    const row = await tx.notificationSetting.findUnique({ where: { tenantId: this.tenantId() } });
    return {
      reminderAfterDays: row?.reminderAfterDays ?? 2,
      reminderRepeatDays: row?.reminderRepeatDays ?? 2,
      reminderMax: row?.reminderMax ?? 3,
    };
  }

  /** Aperçu d'un texte (données d'exemple, mise en page du client) */
  async preview(
    tx: TenantTransaction,
    input: {
      eventType: NotificationEventType;
      locale: Locale;
      text: { title: string; body: string };
      values: NotificationValues;
      link: string | null;
    },
  ) {
    const look = await this.tenantLook(tx, this.tenantId());
    const text = renderNotification({
      eventType: input.eventType,
      locale: input.locale,
      custom: input.text,
      values: { recipientName: 'Sara Alami', ...input.values, tenantName: look.name },
    });
    const email = buildEmail({
      eventType: input.eventType,
      locale: input.locale,
      tenantName: look.name,
      brandColor: look.color,
      title: text.title,
      body: text.body,
      actionUrl: input.link ? this.appUrl(input.locale, input.link) : null,
    });
    return { title: text.title, body: text.body, html: email.html };
  }

  // -------------------------------------------------------------------------
  // Mes notifications
  // -------------------------------------------------------------------------
  private toDto(r: Prisma.NotificationGetPayload<object>): NotificationDto {
    return {
      id: r.id,
      eventType: r.eventType,
      category: r.category as NotificationCategory,
      title: r.title,
      body: r.body,
      link: r.link,
      createdAt: r.createdAt.toISOString(),
      readAt: iso(r.readAt),
    };
  }

  async list(query: {
    limit: number;
    cursor?: string | undefined;
    unread: boolean;
  }): Promise<CursorPage<NotificationDto>> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) =>
      toCursorPage(
        await tx.notification.findMany({
          ...cursorArgs(query, 'createdAt'),
          where: { userId: actor.userId, ...(query.unread ? { readAt: null } : {}) },
        }),
        query.limit,
        (r) => this.toDto(r),
      ),
    );
  }

  async summary(): Promise<NotificationSummary> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => ({
      unread: await tx.notification.count({ where: { userId: actor.userId, readAt: null } }),
    }));
  }

  /** Marque comme lue (ses propres notifications seulement ; sinon : sans effet) */
  async markRead(id: string): Promise<NotificationSummary> {
    const actor = currentTenantActor();
    await this.db.run((tx) =>
      tx.notification.updateMany({
        where: { id, userId: actor.userId, readAt: null },
        data: { readAt: new Date() },
      }),
    );
    return this.summary();
  }

  async markAllRead(): Promise<NotificationSummary> {
    const actor = currentTenantActor();
    await this.db.run((tx) =>
      tx.notification.updateMany({
        where: { userId: actor.userId, readAt: null },
        data: { readAt: new Date() },
      }),
    );
    return this.summary();
  }

  async preferences(): Promise<NotificationPreference[]> {
    const actor = currentTenantActor();
    const rows = await this.db.run((tx) =>
      tx.notificationPreference.findMany({ where: { userId: actor.userId } }),
    );
    return NOTIFICATION_CATEGORIES.map((category) => {
      const locked = MANDATORY_NOTIFICATION_CATEGORIES.includes(category);
      return {
        category,
        locked,
        email: locked || (rows.find((r) => r.category === category)?.email ?? true),
      };
    });
  }

  /** Choix de l'e-mail par catégorie ; celui de la sécurité reste toujours actif */
  async setPreferences(input: UpdateNotificationPreferences): Promise<NotificationPreference[]> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      for (const p of input.preferences) {
        if (MANDATORY_NOTIFICATION_CATEGORIES.includes(p.category)) continue;
        await tx.notificationPreference.upsert({
          where: {
            tenantId_userId_category: {
              tenantId: actor.tenantId,
              userId: actor.userId,
              category: p.category,
            },
          },
          create: {
            tenantId: actor.tenantId,
            userId: actor.userId,
            category: p.category,
            email: p.email,
          },
          update: { email: p.email },
        });
      }
    });
    return this.preferences();
  }
}
