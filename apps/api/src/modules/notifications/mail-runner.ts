import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { SecretBox } from '../../core/security/crypto.js';
import { appMetrics } from '../../core/observability/metrics.js';
import { MailTransport } from './mail-transport.js';
import { TenantMailServerService } from './tenant-mail-server.service.js';
import type { TenantSmtpServer } from './tenant-smtp.js';

/** Bail d'un e-mail en cours d'envoi : au-delà, une autre instance le reprend */
const LEASE_SECONDS = 120;
const BATCH = 20;
const PURGE_EVERY_MS = 3_600_000;

interface Claimed {
  id: string;
  user_id: string | null;
  to_address: string;
  locale: string;
  content_enc: string;
  attempts: number;
}

/** Contexte de chiffrement du contenu d'un e-mail en file (lié au client et au message) */
export const emailContentContext = (tenantId: string, id: string) => `email:${tenantId}:${id}`;

/** Délai avant nouvelle tentative : 1 min, 5 min, 25 min… borné à 6 heures */
export function mailRetryDelaySeconds(attempt: number): number {
  return Math.min(6 * 3600, 60 * 5 ** Math.max(0, attempt - 1));
}

/**
 * Envoi des e-mails (ADR-066), dans l'API : la table `email_messages` est la file d'attente
 * (comme les imports et les calculs de paie — le worker ne détient pas les clés). Un e-mail
 * est pris sous bail, déchiffré, envoyé, puis son contenu est EFFACÉ (envoyé, échoué ou
 * annulé) : seules les métadonnées restent au journal. Livraison « au moins une fois » : un
 * arrêt brutal entre l'envoi et l'enregistrement peut provoquer un second envoi (même
 * Message-ID).
 */
@Injectable()
export class MailRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly instance = `api-${randomUUID()}`;
  private readonly pending = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private lastPurge = 0;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly box: SecretBox,
    private readonly transport: MailTransport,
    private readonly servers: TenantMailServerService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(MailRunner.name);
  }

  private get active(): boolean {
    // Actif aussi sans serveur d'installation : un client peut avoir le sien (ADR-084)
    return (
      this.config.MAIL_RUNNER_ENABLED &&
      (this.transport.enabled || this.servers.allowed) &&
      !this.stopping
    );
  }

  onApplicationBootstrap(): void {
    if (!this.active) return;
    this.logger.info({ transport: this.transport.mode }, 'Mail runner started');
    const tick = () => {
      if (this.stopping) return;
      void this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Mail sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, this.config.MAIL_POLL_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, Math.min(2000, this.config.MAIL_POLL_INTERVAL_MS));
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.queue;
  }

  /**
   * Demande d'envoi (après une mise en file) : la transaction appelante n'est peut-être pas
   * encore validée — l'envoi est tenté peu après, et la recherche périodique rattrape le reste.
   */
  kick(tenantId: string): void {
    if (!this.active) return;
    setTimeout(() => this.schedule(tenantId), 300).unref();
  }

  private schedule(tenantId: string): void {
    if (!this.active || this.pending.has(tenantId)) return;
    this.pending.add(tenantId);
    this.queue = this.queue
      .then(async () => {
        await this.processTenant(tenantId);
      })
      .catch((error: unknown) => this.logger.error({ err: error, tenantId }, 'Mail batch failed'))
      .finally(() => this.pending.delete(tenantId));
  }

  /** E-mails à envoyer de chaque client (et purge périodique du journal) */
  async sweep(): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: { in: ['ACTIVE', 'PROVISIONING'] } },
      select: { id: true },
    });
    const purge = Date.now() - this.lastPurge > PURGE_EVERY_MS;
    for (const { id } of tenants) {
      if (this.stopping) return;
      if (purge) await this.inTenant(id, (tx) => this.purge(tx));
      await this.processTenant(id);
    }
    if (purge) this.lastPurge = Date.now();
  }

  private inTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return RequestContext.run({ requestId: `mail-${randomUUID()}`, tenantId }, () =>
      this.db.run(fn),
    );
  }

  /** Minimisation : journal des envois et notifications au-delà de leur durée de conservation */
  private async purge(tx: TenantTransaction): Promise<void> {
    const day = 86_400_000;
    await tx.emailMessage.deleteMany({
      where: {
        status: { not: 'QUEUED' },
        createdAt: { lt: new Date(Date.now() - this.config.MAIL_LOG_RETENTION_DAYS * day) },
      },
    });
    await tx.notification.deleteMany({
      where: {
        createdAt: { lt: new Date(Date.now() - this.config.NOTIFICATIONS_RETENTION_DAYS * day) },
      },
    });
  }

  /** Envoie les e-mails disponibles d'un client, par lots ; renvoie le nombre traité */
  async processTenant(tenantId: string): Promise<number> {
    let total = 0;
    // Serveur propre du client (mot de passe déchiffré le temps du traitement), sinon null
    let server: TenantSmtpServer | null | undefined;
    for (;;) {
      if (this.stopping) return total;
      const batch = await this.inTenant(
        tenantId,
        (tx) => tx.$queryRaw<Claimed[]>`
          UPDATE email_messages
          SET locked_by = ${this.instance}, locked_at = now(), attempts = attempts + 1
          WHERE id IN (
            SELECT id FROM email_messages
            WHERE status = 'QUEUED' AND available_at <= now()
              AND (locked_at IS NULL OR locked_at < now() - make_interval(secs => ${LEASE_SECONDS}))
            ORDER BY available_at, id
            LIMIT ${BATCH}
            FOR UPDATE SKIP LOCKED)
          RETURNING id, user_id, to_address, locale, content_enc, attempts`,
      );
      if (!batch.length) return total;
      if (server === undefined) {
        server = await this.inTenant(tenantId, (tx) => this.servers.forDelivery(tx, tenantId));
      }
      for (const mail of batch) await this.deliver(tenantId, mail, server);
      total += batch.length;
    }
  }

  private async deliver(
    tenantId: string,
    mail: Claimed,
    server: TenantSmtpServer | null,
  ): Promise<void> {
    const done = (data: Record<string, unknown>) =>
      this.inTenant(tenantId, (tx) =>
        tx.emailMessage.updateMany({
          where: { id: mail.id, lockedBy: this.instance, status: 'QUEUED' },
          data: { lockedBy: null, lockedAt: null, ...data },
        }),
      );
    // Compte désactivé depuis la mise en file : l'e-mail n'est plus envoyé
    if (mail.user_id) {
      const user = await this.inTenant(tenantId, (tx) =>
        tx.user.findUnique({ where: { id: mail.user_id! }, select: { status: true } }),
      );
      if (!user || user.status === 'DISABLED') {
        await done({ status: 'CANCELLED', contentEnc: null, lastError: 'Recipient disabled' });
        return;
      }
    }
    // Ni serveur du client (désactivé depuis la mise en file) ni serveur de l'installation
    if (!server && !this.transport.enabled) {
      await done({ status: 'CANCELLED', contentEnc: null, lastError: 'No e-mail server' });
      return;
    }
    try {
      const content = JSON.parse(
        this.box.decrypt(mail.content_enc, emailContentContext(tenantId, mail.id)),
      ) as { fromName: string; subject: string; text: string; html: string };
      const outgoing = {
        id: mail.id,
        fromName: content.fromName,
        to: mail.to_address,
        subject: content.subject,
        text: content.text,
        html: content.html,
        locale: mail.locale,
      };
      const providerId = server
        ? await this.transport.sendVia(server, outgoing)
        : await this.transport.send(outgoing);
      await done({
        status: 'SENT',
        sentAt: new Date(),
        contentEnc: null,
        lastError: null,
        providerMessageId: providerId.slice(0, 300),
      });
      appMetrics.jobDone('emails', 'SENT');
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      const exhausted = mail.attempts >= this.config.MAIL_MAX_ATTEMPTS;
      appMetrics.jobDone('emails', exhausted ? 'FAILED' : 'RETRY');
      this.logger[exhausted ? 'error' : 'warn'](
        { emailId: mail.id, tenantId, attempts: mail.attempts, err: error },
        exhausted ? 'E-mail delivery failed (gave up)' : 'E-mail delivery failed, retry scheduled',
      );
      await done(
        exhausted
          ? { status: 'FAILED', contentEnc: null, lastError: message }
          : {
              lastError: message,
              availableAt: new Date(Date.now() + mailRetryDelaySeconds(mail.attempts) * 1000),
            },
      );
    }
  }
}
