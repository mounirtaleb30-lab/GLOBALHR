import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';

export interface OutgoingMail {
  id: string;
  fromName: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  locale: string;
}

/**
 * Envoi d'un e-mail (ADR-066) : serveur SMTP (STARTTLS exigé par défaut) ou, en
 * développement, fichier .eml lisible par un client de messagerie. Bibliothèque nodemailer
 * (JavaScript pur, aucun exécutable natif).
 */
@Injectable()
export class MailTransport {
  private transporter: Transporter | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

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

  private message(mail: OutgoingMail) {
    const domain = this.config.MAIL_FROM.split('@')[1] ?? 'localhost';
    return {
      from: { name: mail.fromName, address: this.config.MAIL_FROM },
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
}
