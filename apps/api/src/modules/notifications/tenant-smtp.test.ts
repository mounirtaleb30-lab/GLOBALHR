import type { AddressInfo } from 'node:net';
import { SMTPServer, type SMTPServerOptions } from 'smtp-server';
import { afterEach, describe, expect, it } from 'vitest';
import { testSmtpTls } from '../../../test/tls-test-certs.js';
import type { AppConfig } from '../../config/app-config.js';
import { MailTransport } from './mail-transport.js';
import {
  MailServerFailure,
  type TenantSmtpServer,
  classifySmtpError,
  readExtraCa,
  resolveSmtpHost,
  tenantSmtpOptions,
} from './tenant-smtp.js';

// Autorité et certificat de test fabriqués à chaque exécution (aucune clé versionnée)
const { ca: CA, cert: CERT, key: KEY } = testSmtpTls();

const server = (overrides: Partial<TenantSmtpServer> = {}): TenantSmtpServer => ({
  host: 'mail.test.local',
  port: 587,
  security: 'STARTTLS',
  username: 'rh@atlas.example',
  password: 'S3cret!pass',
  fromAddress: 'rh@atlas.example',
  fromName: 'Atlas RH',
  replyTo: 'contact@atlas.example',
  ...overrides,
});

describe('Adresse du serveur d’un client', () => {
  const lookupTo =
    (...addresses: string[]) =>
    () =>
      Promise.resolve(addresses.map((address) => ({ address })));

  it('accepte une adresse publique et vise l’adresse contrôlée', async () => {
    expect(await resolveSmtpHost('smtp.example.com', false, lookupTo('203.0.113.10'))).toBe(
      '203.0.113.10',
    );
    expect(await resolveSmtpHost('198.51.100.7', false)).toBe('198.51.100.7');
  });

  it('refuse le réseau interne, même si une seule des adresses y mène', async () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.2', '169.254.169.254', '::1']) {
      await expect(resolveSmtpHost('smtp.example.com', false, lookupTo(ip))).rejects.toMatchObject({
        failure: 'HOST_NOT_ALLOWED',
      });
    }
    await expect(
      resolveSmtpHost('smtp.example.com', false, lookupTo('203.0.113.10', '10.1.2.3')),
    ).rejects.toMatchObject({ failure: 'HOST_NOT_ALLOWED' });
    await expect(resolveSmtpHost('127.0.0.1', false)).rejects.toBeInstanceOf(MailServerFailure);
  });

  it('autorise le réseau interne si l’installation le permet (relais sur site)', async () => {
    expect(await resolveSmtpHost('relay.local', true, lookupTo('10.0.0.25'))).toBe('10.0.0.25');
  });

  it('signale un nom introuvable', async () => {
    const fail = () => Promise.reject(new Error('getaddrinfo ENOTFOUND nope.invalid'));
    await expect(resolveSmtpHost('nope.invalid', false, fail)).rejects.toMatchObject({
      failure: 'HOST_NOT_FOUND',
    });
    await expect(resolveSmtpHost('empty.example', false, lookupTo())).rejects.toMatchObject({
      failure: 'HOST_NOT_FOUND',
    });
  });
});

describe('Options de connexion', () => {
  it('exige le chiffrement et vérifie le certificat pour le nom du serveur', () => {
    const starttls = tenantSmtpOptions(server(), '203.0.113.10', null);
    expect(starttls).toMatchObject({
      host: '203.0.113.10',
      secure: false,
      requireTLS: true,
      servername: 'mail.test.local',
      auth: { user: 'rh@atlas.example', pass: 'S3cret!pass' },
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: 'mail.test.local' },
    });
    expect(starttls.tls).not.toHaveProperty('ca');
    const tls = tenantSmtpOptions(
      server({ security: 'TLS', port: 465, username: null, password: null }),
      '203.0.113.10',
      CA,
    );
    expect(tls).toMatchObject({ secure: true, requireTLS: false });
    expect(tls).not.toHaveProperty('auth');
    // Autorité supplémentaire AJOUTÉE aux autorités publiques (pas à leur place)
    expect(tls.tls.ca!.length).toBeGreaterThan(100);
    expect(tls.tls.ca).toContain(CA);
  });

  it('lit une autorité en PEM ou en base64, refuse le reste', () => {
    expect(readExtraCa('')).toBeNull();
    expect(readExtraCa(undefined)).toBeNull();
    expect(readExtraCa(CA)).toBe(CA.trim());
    expect(readExtraCa(Buffer.from(CA).toString('base64'))).toContain('BEGIN CERTIFICATE');
    expect(() => readExtraCa('bm90IGEgY2VydA==')).toThrow(/PEM/);
  });
});

describe('Cause d’un échec', () => {
  it('classe les erreurs nodemailer sans révéler de secret', () => {
    const err = (code: string, message: string, extra: object = {}) =>
      Object.assign(new Error(message), { code, ...extra });
    expect(
      classifySmtpError(err('EAUTH', 'Invalid login: 535 bad S3cret!pass'), ['S3cret!pass']),
    ).toEqual({ failure: 'AUTH', detail: 'Invalid login: 535 bad ***' });
    expect(classifySmtpError(err('ETLS', 'Error upgrading connection with STARTTLS')).failure).toBe(
      'TLS',
    );
    expect(
      classifySmtpError(
        err('ESOCKET', 'self-signed certificate', { originalCode: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
      ).failure,
    ).toBe('TLS');
    expect(
      classifySmtpError(err('ESOCKET', 'connect ECONNREFUSED', { originalCode: 'ECONNREFUSED' }))
        .failure,
    ).toBe('CONNECTION');
    expect(classifySmtpError(err('ETIMEDOUT', 'Timeout')).failure).toBe('TIMEOUT');
    expect(
      classifySmtpError(err('EENVELOPE', '550 relay denied', { command: 'RCPT TO' })).failure,
    ).toBe('RECIPIENT_REFUSED');
    expect(
      classifySmtpError(err('EENVELOPE', '553 sender not owned', { command: 'MAIL FROM' })).failure,
    ).toBe('SENDER_REFUSED');
    expect(classifySmtpError(new MailServerFailure('HOST_NOT_ALLOWED', 'internal'))).toEqual({
      failure: 'HOST_NOT_ALLOWED',
      detail: 'internal',
    });
    expect(classifySmtpError('boom').failure).toBe('UNKNOWN');
  });
});

describe('Envoi réel par le serveur d’un client (STARTTLS, certificat vérifié)', () => {
  type Received = { from: string; to: string[]; data: string; user: string | undefined };
  let smtp: SMTPServer | null = null;

  afterEach(async () => {
    if (smtp) await new Promise<void>((resolve) => smtp!.close(() => resolve()));
    smtp = null;
  });

  async function start(options: Partial<SMTPServerOptions> = {}) {
    const received: Received[] = [];
    smtp = new SMTPServer({
      key: KEY,
      cert: CERT,
      authMethods: ['PLAIN', 'LOGIN'],
      onAuth(auth, _session, callback) {
        if (auth.username === 'rh@atlas.example' && auth.password === 'S3cret!pass') {
          callback(null, { user: auth.username });
        } else callback(new Error('535 Authentication failed'));
      },
      onData(stream, session, callback) {
        let data = '';
        stream.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
        stream.on('end', () => {
          received.push({
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: session.envelope.rcptTo.map((r) => r.address),
            data,
            user: session.user as string | undefined,
          });
          callback();
        });
      },
      ...options,
    });
    await new Promise<void>((resolve) => smtp!.listen(0, '127.0.0.1', resolve));
    return { port: (smtp.server.address() as AddressInfo).port, received };
  }

  const transport = (allowPrivate = true, ca = CA) => {
    const t = new MailTransport({
      MAIL_FROM: 'no-reply@platform.example',
      MAIL_TENANT_SMTP_ALLOW_PRIVATE: allowPrivate,
      MAIL_TENANT_SMTP_EXTRA_CA: ca,
    } as AppConfig);
    t.lookup = () => Promise.resolve([{ address: '127.0.0.1' }]);
    return t;
  };

  const mail = {
    id: '0190f1d2-0000-7000-8000-0000000000aa',
    fromName: 'Groupe Atlas',
    to: 'sara@atlas.example',
    subject: 'Demande à valider',
    text: 'Bonjour Sara',
    html: '<p>Bonjour Sara</p>',
    locale: 'fr',
  };

  it('envoie chiffré, authentifié, avec l’adresse et le nom d’expéditeur du client', async () => {
    const { port, received } = await start();
    await transport().sendVia(server({ port }), mail);
    expect(received).toHaveLength(1);
    const [got] = received;
    expect(got).toMatchObject({ from: 'rh@atlas.example', to: ['sara@atlas.example'] });
    expect(got!.user).toBe('rh@atlas.example');
    expect(got!.data).toMatch(/^From: Atlas RH <rh@atlas\.example>/m);
    expect(got!.data).toMatch(/^Reply-To: contact@atlas\.example/m);
    expect(got!.data).toContain('Message-ID: <0190f1d2-0000-7000-8000-0000000000aa@atlas.example>');
    // Sans nom d'expéditeur propre : le nom du client
    await transport().sendVia(server({ port, fromName: null, replyTo: null }), mail);
    expect(received[1]!.data).toMatch(/^From: Groupe Atlas <rh@atlas\.example>/m);
    expect(received[1]!.data).not.toMatch(/^Reply-To:/m);
  });

  it('refuse un serveur qui ne propose pas STARTTLS (jamais d’envoi en clair)', async () => {
    const { port, received } = await start({ disabledCommands: ['STARTTLS'] });
    const error = await transport()
      .sendVia(server({ port }), mail)
      .catch((e: unknown) => e);
    expect(classifySmtpError(error).failure).toBe('TLS');
    expect(received).toHaveLength(0);
  });

  it('refuse un certificat qui n’est pas celui du nom configuré, ou non reconnu', async () => {
    const { port, received } = await start();
    const wrongName = await transport()
      .sendVia(server({ port, host: 'other.test.local' }), mail)
      .catch((e: unknown) => e);
    expect(classifySmtpError(wrongName).failure).toBe('TLS');
    const unknownCa = await transport(true, '')
      .sendVia(server({ port }), mail)
      .catch((e: unknown) => e);
    expect(classifySmtpError(unknownCa).failure).toBe('TLS');
    expect(received).toHaveLength(0);
  });

  it('signale un mot de passe refusé sans le répéter', async () => {
    const { port } = await start();
    const error = await transport()
      .sendVia(server({ port, password: 'wrong-pass-123' }), mail)
      .catch((e: unknown) => e);
    const result = classifySmtpError(error, ['wrong-pass-123']);
    expect(result.failure).toBe('AUTH');
    expect(result.detail).not.toContain('wrong-pass-123');
  });

  it('ne joint pas le réseau interne sans autorisation de l’installation', async () => {
    const { port, received } = await start();
    const error = await transport(false)
      .sendVia(server({ port }), mail)
      .catch((e: unknown) => e);
    expect(classifySmtpError(error).failure).toBe('HOST_NOT_ALLOWED');
    expect(received).toHaveLength(0);
  });
});
