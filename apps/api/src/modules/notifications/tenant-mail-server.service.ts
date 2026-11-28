import { randomUUID } from 'node:crypto';
import {
  ErrorCode,
  type Locale,
  type MailServer,
  type MailServerSecurity,
  type MailServerTestFailure,
  type SaveMailServer,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { iso } from '../../core/http/pagination.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { MailTransport } from './mail-transport.js';
import { asLocale } from './notification-render.js';
import { type TenantSmtpServer, classifySmtpError } from './tenant-smtp.js';

type Row = Prisma.TenantMailServerGetPayload<object>;

/** Contexte de chiffrement du mot de passe (lié au client par la clé et l'AAD) */
const PASSWORD_CONTEXT = 'mail_server.password';
/** Délai minimal entre deux tests (le serveur du client n'est pas un relais à volonté) */
const TEST_COOLDOWN_MS = 15_000;

const violation = (rule: string, message: string, status = 409) =>
  new DomainError(ErrorCode.MAIL_SERVER_VIOLATION, status, message, [
    { path: '', code: rule, message },
  ]);

const RESET_TEST = {
  enabled: false,
  lastTestAt: null,
  lastTestOk: null,
  lastTestCode: null,
  lastTestInfo: null,
} as const;

const TEST_TEXT: Record<Locale, { subject: string; body: string }> = {
  fr: {
    subject: 'Test d’envoi — {tenant}',
    body: 'Cet e-mail confirme que le serveur {host} envoie bien les e-mails de {tenant}. Vous pouvez maintenant l’activer.',
  },
  en: {
    subject: 'Test e-mail — {tenant}',
    body: 'This e-mail confirms that the server {host} sends the e-mails of {tenant}. You can now turn it on.',
  },
  ar: {
    subject: 'رسالة اختبار — {tenant}',
    body: 'تؤكد هذه الرسالة أن الخادم {host} يرسل رسائل {tenant}. يمكنكم الآن تفعيله.',
  },
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Serveur d'envoi propre à un client (ADR-084, `notification.settings:manage`) : ses e-mails
 * partent par SON serveur SMTP, avec son adresse d'expédition. Mot de passe chiffré par la
 * clé de données du client, jamais renvoyé. Activation seulement après un test réussi ; toute
 * modification (ou un test en échec) le désactive : les e-mails repartent alors par le
 * serveur de l'installation, s'il y en a un.
 */
@Injectable()
export class TenantMailServerService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly db: TenantDatabase,
    private readonly cipher: TenantDataCipher,
    private readonly transport: MailTransport,
  ) {}

  get allowed(): boolean {
    return this.config.MAIL_TENANT_SERVERS_ENABLED;
  }

  private toDto(row: Row | null): MailServer {
    return {
      allowed: this.allowed,
      configured: !!row,
      enabled: !!row?.enabled && this.allowed,
      host: row?.host ?? null,
      port: row?.port ?? null,
      security: (row?.security as MailServerSecurity | undefined) ?? null,
      username: row?.username ?? null,
      hasPassword: !!row?.passwordEnc,
      fromAddress: row?.fromAddress ?? null,
      fromName: row?.fromName ?? null,
      replyTo: row?.replyTo ?? null,
      lastTest: row?.lastTestAt
        ? {
            at: row.lastTestAt.toISOString(),
            ok: !!row.lastTestOk,
            failure: (row.lastTestCode as MailServerTestFailure | null) ?? null,
            detail: row.lastTestInfo,
          }
        : null,
      updatedAt: iso(row?.updatedAt),
    };
  }

  private audit(tx: TenantTransaction, action: string, after: object) {
    const { tenantId } = currentTenantActor();
    return recordUserAudit(tx, tenantId, {
      module: 'notifications',
      action,
      entityType: 'tenant',
      entityId: tenantId,
      after,
    });
  }

  private assertAllowed() {
    if (!this.allowed) {
      throw violation(
        'NOT_ALLOWED',
        'This installation sends every e-mail through its own server.',
        403,
      );
    }
  }

  private load(tx: TenantTransaction) {
    return tx.tenantMailServer.findUnique({ where: { tenantId: currentTenantActor().tenantId } });
  }

  async get(): Promise<MailServer> {
    return this.toDto(await this.db.run((tx) => this.load(tx)));
  }

  async save(input: SaveMailServer): Promise<MailServer> {
    this.assertAllowed();
    const actor = currentTenantActor();
    if (!input.username && input.password !== undefined) {
      throw violation('PASSWORD_WITHOUT_USERNAME', 'A password needs a user name.', 422);
    }
    return this.db.run(async (tx) => {
      const current = await this.load(tx);
      const keepPassword = input.username && input.password === undefined;
      if (keepPassword && !current?.passwordEnc) {
        throw violation('PASSWORD_REQUIRED', 'Enter the password of this account.', 422);
      }
      const passwordEnc = !input.username
        ? null
        : input.password !== undefined
          ? await this.cipher.encrypt(tx, actor.tenantId, input.password, PASSWORD_CONTEXT)
          : current!.passwordEnc;
      const fields = {
        host: input.host,
        port: input.port,
        security: input.security,
        username: input.username,
        fromAddress: input.fromAddress,
        fromName: input.fromName,
        replyTo: input.replyTo,
      };
      const changed =
        !current ||
        input.password !== undefined ||
        (Object.keys(fields) as (keyof typeof fields)[]).some((k) => current[k] !== fields[k]);
      const data = {
        ...fields,
        passwordEnc,
        updatedBy: actor.userId,
        ...(changed ? RESET_TEST : {}),
      };
      const row = await tx.tenantMailServer.upsert({
        where: { tenantId: actor.tenantId },
        create: { tenantId: actor.tenantId, ...data },
        update: data,
      });
      await this.audit(tx, 'notification.mail_server_saved', {
        ...fields,
        passwordChanged: input.password !== undefined,
        disabled: changed && !!current?.enabled,
      });
      return this.toDto(row);
    });
  }

  /**
   * E-mail de test envoyé à la personne connectée, par le serveur ENREGISTRÉ. La connexion au
   * serveur se fait hors transaction ; le résultat est conservé (et un échec désactive).
   */
  async test(): Promise<MailServer> {
    this.assertAllowed();
    const actor = currentTenantActor();
    const prepared = await this.db.run(async (tx) => {
      const row = await this.load(tx);
      if (!row) throw violation('NOT_CONFIGURED', 'Save the server settings first.');
      if (row.lastTestAt && Date.now() - row.lastTestAt.getTime() < TEST_COOLDOWN_MS) {
        throw violation('TEST_TOO_SOON', 'Wait a few seconds before testing again.', 429);
      }
      const me = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { email: true, locale: true },
      });
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: actor.tenantId },
        select: { name: true, defaultLocale: true },
      });
      return { server: await this.decrypted(tx, row), me, tenant };
    });
    const { server, me, tenant } = prepared;
    const locale = asLocale(me.locale, asLocale(tenant.defaultLocale));
    const fill = (s: string) =>
      s.replaceAll('{tenant}', tenant.name).replaceAll('{host}', server.host);
    const text = TEST_TEXT[locale];
    let failure: { failure: MailServerTestFailure; detail: string } | null = null;
    try {
      await this.transport.sendVia(server, {
        id: randomUUID(),
        fromName: tenant.name,
        to: me.email,
        subject: fill(text.subject),
        text: fill(text.body),
        html: `<p dir="${locale === 'ar' ? 'rtl' : 'ltr'}">${escapeHtml(fill(text.body))}</p>`,
        locale,
      });
    } catch (error) {
      failure = classifySmtpError(error, [server.password, server.username]);
    }
    return this.db.run(async (tx) => {
      const row = await tx.tenantMailServer.update({
        where: { tenantId: actor.tenantId },
        data: {
          lastTestAt: new Date(),
          lastTestOk: !failure,
          lastTestCode: failure?.failure ?? null,
          lastTestInfo: failure?.detail ?? null,
          ...(failure ? { enabled: false } : {}),
        },
      });
      await this.audit(tx, 'notification.mail_server_tested', {
        ok: !failure,
        failure: failure?.failure ?? null,
        to: me.email,
      });
      return this.toDto(row);
    });
  }

  async setEnabled(enabled: boolean): Promise<MailServer> {
    if (enabled) this.assertAllowed();
    return this.db.run(async (tx) => {
      const row = await this.load(tx);
      if (!row) throw violation('NOT_CONFIGURED', 'Save the server settings first.');
      if (enabled && !row.lastTestOk) {
        throw violation('TEST_REQUIRED', 'Send a successful test e-mail before turning it on.');
      }
      if (row.enabled === enabled) return this.toDto(row);
      const next = await tx.tenantMailServer.update({
        where: { tenantId: row.tenantId },
        data: { enabled, updatedBy: currentTenantActor().userId },
      });
      await this.audit(
        tx,
        enabled ? 'notification.mail_server_enabled' : 'notification.mail_server_disabled',
        { host: row.host },
      );
      return this.toDto(next);
    });
  }

  async remove(): Promise<MailServer> {
    return this.db.run(async (tx) => {
      const removed = await tx.tenantMailServer.deleteMany({
        where: { tenantId: currentTenantActor().tenantId },
      });
      if (removed.count) await this.audit(tx, 'notification.mail_server_removed', {});
      return this.toDto(null);
    });
  }

  private async decrypted(tx: TenantTransaction, row: Row): Promise<TenantSmtpServer> {
    return {
      host: row.host,
      port: row.port,
      security: row.security as MailServerSecurity,
      username: row.username,
      password: row.passwordEnc
        ? await this.cipher.decrypt(tx, row.tenantId, row.passwordEnc, PASSWORD_CONTEXT)
        : null,
      fromAddress: row.fromAddress,
      fromName: row.fromName,
      replyTo: row.replyTo,
    };
  }

  /** Serveur à utiliser pour les envois du client (activé), sinon null */
  async forDelivery(tx: TenantTransaction, tenantId: string): Promise<TenantSmtpServer | null> {
    if (!this.allowed) return null;
    const row = await tx.tenantMailServer.findUnique({ where: { tenantId } });
    return row?.enabled ? this.decrypted(tx, row) : null;
  }
}

/**
 * Le client envoie-t-il par son propre serveur ? Colonne `enabled` seule : lisible aussi par
 * le rôle de la plateforme (invitation d'un administrateur par le SuperAdmin).
 */
export async function ownMailServerEnabled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  config: Pick<AppConfig, 'MAIL_TENANT_SERVERS_ENABLED'>,
): Promise<boolean> {
  if (!config.MAIL_TENANT_SERVERS_ENABLED) return false;
  const row = await tx.tenantMailServer.findUnique({
    where: { tenantId },
    select: { enabled: true },
  });
  return row?.enabled ?? false;
}
