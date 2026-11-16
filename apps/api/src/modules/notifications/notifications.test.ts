import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../../config/app-config.js';
import { mailRetryDelaySeconds } from './mail-runner.js';
import { MailTransport } from './mail-transport.js';
import { buildEmail, formatValue, renderNotification, singleLine } from './notification-render.js';

describe('Rendu des notifications', () => {
  it('met en forme les valeurs dans la langue du destinataire', () => {
    expect(formatValue({ date: '2026-12-01' }, 'fr')).toBe('1 décembre 2026');
    expect(formatValue({ date: '2026-12-01' }, 'en')).toBe('1 December 2026');
    expect(formatValue({ month: '2026-11' }, 'fr')).toBe('novembre 2026');
    expect(formatValue({ labels: { fr: 'Congés', en: 'Leave' } }, 'en')).toBe('Leave');
    expect(formatValue({ labels: { fr: 'Congés' } }, 'ar')).toBe('Congés');
    // Séparateur des milliers français : espace fine insécable
    expect(formatValue(1234.5, 'fr')).toBe('1\u202f234,5');
    expect(formatValue('', 'fr')).toBeUndefined();
  });

  it('rend le texte standard ou celui du client, sur une ligne pour le titre', () => {
    const standard = renderNotification({
      eventType: 'workflow.request_rejected',
      locale: 'fr',
      values: { requestType: 'Demande', summary: 'Absence', recipientName: 'Sara' },
    });
    expect(standard.title).toBe('Demande refusée : Absence');
    expect(standard.body).not.toContain('Commentaire'); // bloc sans valeur retiré
    const custom = renderNotification({
      eventType: 'workflow.request_rejected',
      locale: 'fr',
      custom: { title: 'Refus\n{{summary}}', body: 'Motif : {{comment}}' },
      values: { summary: 'Absence\r\nBcc: pirate@x.y', comment: 'Effectif' },
    });
    expect(custom.title).toBe('Refus Absence Bcc: pirate@x.y');
    expect(custom.body).toBe('Motif : Effectif');
    expect(singleLine('a'.repeat(400), 300)).toHaveLength(300);
  });

  it('échappe le HTML de l’e-mail et oriente le texte arabe de droite à gauche', () => {
    const email = buildEmail({
      eventType: 'workflow.task_assigned',
      locale: 'ar',
      tenantName: 'Atlas <SA>',
      brandColor: '#0f766e',
      title: '<img src=x onerror=alert(1)>',
      body: 'سطر\n"x" & y',
      actionUrl: 'https://rh.example/ar/app/tasks?a=1&b="2"',
    });
    expect(email.html).toContain('dir="rtl"');
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(email.html).toContain('Atlas &lt;SA&gt;');
    expect(email.html).toContain('href="https://rh.example/ar/app/tasks?a=1&amp;b=&quot;2&quot;"');
    expect(email.text).toContain('https://rh.example/ar/app/tasks');
    const security = buildEmail({
      eventType: 'security.password_changed',
      locale: 'fr',
      tenantName: 'Atlas',
      brandColor: null,
      title: 'Mot de passe modifié',
      body: 'Bonjour',
      actionUrl: null,
    });
    expect(security.text).toContain('toujours envoyé');
  });

  it('espace les nouvelles tentatives d’envoi (borné à 6 heures)', () => {
    expect(mailRetryDelaySeconds(1)).toBe(60);
    expect(mailRetryDelaySeconds(2)).toBe(300);
    expect(mailRetryDelaySeconds(10)).toBe(6 * 3600);
  });
});

describe('Envoi réel des e-mails', () => {
  const received: { from: string; to: string[]; data: string }[] = [];
  let server: SMTPServer;
  let port = 0;

  beforeAll(async () => {
    server = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, session, callback) {
        let data = '';
        stream.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
        stream.on('end', () => {
          received.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: session.envelope.rcptTo.map((r) => r.address),
            data,
          });
          callback();
        });
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const config = (overrides: Partial<AppConfig>) =>
    ({
      MAIL_FROM: 'rh@atlas.example',
      MAIL_SMTP_HOST: '127.0.0.1',
      MAIL_SMTP_PORT: port,
      MAIL_SMTP_SECURE: false,
      MAIL_SMTP_REQUIRE_TLS: false,
      MAIL_SMTP_USER: '',
      MAIL_SMTP_PASSWORD: '',
      ...overrides,
    }) as AppConfig;

  const message = {
    id: '0190f1d2-0000-7000-8000-000000000001',
    fromName: 'Atlas RH',
    to: 'sara@atlas.example',
    subject: 'Demande à valider',
    text: 'Bonjour Sara',
    html: '<p>Bonjour Sara</p>',
    locale: 'fr',
  };

  it('envoie par SMTP avec un Message-ID stable et l’expéditeur du client', async () => {
    const transport = new MailTransport(config({ mailTransport: 'smtp' }));
    await transport.send(message);
    expect(received).toHaveLength(1);
    expect(received[0]!.to).toEqual(['sara@atlas.example']);
    expect(received[0]!.from).toBe('rh@atlas.example');
    expect(received[0]!.data).toContain(`Message-ID: <${message.id}@atlas.example>`);
    expect(received[0]!.data).toContain('From: Atlas RH <rh@atlas.example>');
    expect(received[0]!.data).toContain('Auto-Submitted: auto-generated');
  });

  it('refuse un envoi en clair quand STARTTLS est exigé', async () => {
    const transport = new MailTransport(
      config({ mailTransport: 'smtp', MAIL_SMTP_REQUIRE_TLS: true }),
    );
    await expect(transport.send(message)).rejects.toThrow();
    expect(received).toHaveLength(1);
  });

  it('écrit un fichier .eml en développement ; rien quand l’envoi est désactivé', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ghr-eml-'));
    const file = await new MailTransport(config({ mailTransport: 'file', mailFileDir: dir })).send(
      message,
    );
    expect(file.startsWith(dir)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('Subject: =?UTF-8?Q?Demande_=C3=A0_valider?=');
    const disabled = new MailTransport(config({ mailTransport: 'disabled' }));
    expect(disabled.enabled).toBe(false);
    await expect(disabled.send(message)).rejects.toThrow('disabled');
  });
});
