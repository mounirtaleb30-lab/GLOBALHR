import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import {
  type HostLookup,
  type TenantSmtpServer,
  readExtraCa,
  resolveSmtpHost,
  tenantSmtpOptions,
} from './tenant-smtp.js';

export interface OutgoingMail {
  id: string;
  fromName: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  locale: string;
}

/** Expéditeur d'un client (son propre serveur, ADR-084) */
interface Sender {
  address: string;
  name: string | null;
  replyTo: string | null;
}

/**
 * Envoi d'un e-mail (ADR-066) : serveur SMTP (STARTTLS exigé par défaut) ou, en
 * développement, fichier .eml lisible par un client de messagerie. Bibliothèque nodemailer
 * (JavaScript pur, aucun exécutable natif). Un client peut avoir son propre serveur
 * (ADR-084) : `sendVia`.
 */
@Injectable()
export class MailTransport {
  private transporter: Transporter | null = null;
  private readonly extraCa: string | null;
  /** Résolution DNS (remplaçable dans les tests) */
  lookup: HostLookup | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.extraCa = readExtraCa(config.MAIL_TENANT_SMTP_EXTRA_CA);
  }

  get mode(): AppConfig['mailTransport'] {
    return this.config.mailTransport;
  }

  get enabled(): boolean {
    return this.config.mailTransport !== 'disabled';
  }

  private smtp(): Transporter {
    this.transporter ??= nodemailer.createTransport({
      host: this.config.MAIL_SMTP_HOST,
      port: this.config.MAIL_SMTP_PORT,
      secure: this.config.MAIL_SMTP_SECURE,
      requireTLS: !this.config.MAIL_SMTP_SECURE && this.config.MAIL_SMTP_REQUIRE_TLS,
      ...(this.config.MAIL_SMTP_USER
        ? { auth: { user: this.config.MAIL_SMTP_USER, pass: this.config.MAIL_SMTP_PASSWORD } }
        : {}),
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    return this.transporter;
  }

  private message(mail: OutgoingMail, sender?: Sender) {
    const address = sender?.address ?? this.config.MAIL_FROM;
    const domain = address.split('@')[1] ?? 'localhost';
    return {
      from: { name: sender?.name || mail.fromName, address },
      ...(sender?.replyTo ? { replyTo: sender.replyTo } : {}),
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      // Identifiant stable : un renvoi après reprise garde le même Message-ID
      messageId: `<${mail.id}@${domain}>`,
      headers: { 'Content-Language': mail.locale, 'Auto-Submitted': 'auto-generated' },
    };
  }

  /** Envoie le message ; renvoie l'identifiant du fournisseur (ou le fichier écrit) */
  async send(mail: OutgoingMail): Promise<string> {
    if (this.config.mailTransport === 'smtp') {
      const info = (await this.smtp().sendMail(this.message(mail))) as { messageId?: string };
      return info.messageId ?? mail.id;
    }
    if (this.config.mailTransport === 'file') {
      const built = (await nodemailer
        .createTransport({ streamTransport: true, buffer: true, newline: 'windows' })
        .sendMail(this.message(mail))) as { message: Buffer };
      await mkdir(this.config.mailFileDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = join(this.config.mailFileDir, `${stamp}_${mail.id}.eml`);
      await writeFile(file, built.message);
      return file;
    }
    throw new Error('E-mail delivery is disabled');
  }

  /**
   * Envoi par le serveur d'un client (ADR-084) : adresse contrôlée (jamais le réseau interne
   * sans autorisation de l'installation), connexion chiffrée et certificat vérifié. Une
   * connexion par envoi (rien n'est gardé ouvert entre deux lots).
   */
  async sendVia(server: TenantSmtpServer, mail: OutgoingMail): Promise<string> {
    const address = await resolveSmtpHost(
      server.host,
      this.config.MAIL_TENANT_SMTP_ALLOW_PRIVATE,
      this.lookup,
    );
    const transporter = nodemailer.createTransport(
      tenantSmtpOptions(server, address, this.extraCa),
    );
    try {
      const info = (await transporter.sendMail(
        this.message(mail, {
          address: server.fromAddress,
          name: server.fromName,
          replyTo: server.replyTo,
        }),
      )) as { messageId?: string };
      return info.messageId ?? mail.id;
    } finally {
      transporter.close();
    }
  }
}
