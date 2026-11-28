/**
 * Serveur d'envoi propre à un client (ADR-084), avec un VRAI serveur SMTP local (STARTTLS,
 * authentification, certificat d'une autorité de test) : réglages (mot de passe chiffré, jamais
 * renvoyé), test d'envoi, activation après un test réussi seulement, envois du client par SON
 * serveur alors que l'installation n'en a pas, désactivation à chaque modification, isolation,
 * droits, vue du SuperAdmin sans identifiant.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { MailRunner, MailTransport } from '../src/modules/notifications/index.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  createRole,
  assign,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
  useMailbox,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';
import { testSmtpTls } from './tls-test-certs.js';

const S = '/api/v1/notifications/mail-server';
// Autorité et certificat de test fabriqués à chaque exécution (aucune clé versionnée)
const TLS = testSmtpTls();
const CA = TLS.ca;
/** Port SMTP accepté par les réglages (25, 465, 587, 2525) */
const SMTP_PORT = 2525;

interface Received {
  from: string;
  to: string[];
  data: string;
}

let app: NestExpressApplication;
let superadmin: Browser;
let smtp: SMTPServer;
const received: Received[] = [];
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

beforeAll(async () => {
  smtp = new SMTPServer({
    key: TLS.key,
    cert: TLS.cert,
    authMethods: ['PLAIN', 'LOGIN'],
    onAuth(auth, _session, callback) {
      if (auth.username === 'rh@atlas.example' && auth.password === 'Relais-Atlas-2026!') {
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
        });
        callback();
      });
    },
  });
  await new Promise<void>((resolve, reject) => {
    smtp.once('error', reject);
    smtp.listen(SMTP_PORT, '127.0.0.1', resolve);
  });
  // L'installation n'a AUCUN serveur : seuls les clients qui ont le leur envoient
  app = await createApp(
    testConfig({
      MAIL_TRANSPORT: 'disabled',
      MAIL_TENANT_SMTP_ALLOW_PRIVATE: 'true',
      MAIL_TENANT_SMTP_EXTRA_CA: Buffer.from(CA).toString('base64'),
    }),
  );
  await app.init();
  // mail.test.local (nom du certificat) → serveur local
  app.get(MailTransport).lookup = () => Promise.resolve([{ address: '127.0.0.1' }]);
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  useMailbox(null);
  await app.close();
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
  await platform.$disconnect();
  await owner.$disconnect();
});

const settings = {
  host: 'mail.test.local',
  port: SMTP_PORT,
  security: 'STARTTLS',
  username: 'rh@atlas.example',
  password: 'Relais-Atlas-2026!',
  fromAddress: 'rh@atlas.example',
  fromName: 'Atlas RH',
  replyTo: 'contact@atlas.example',
};

const rule = (body: { code: string; errors?: { code: string }[] }) => ({
  code: body.code,
  rule: body.errors?.[0]?.code,
});

describe('Serveur d’envoi du client', () => {
  it('se règle, se teste, s’active, puis envoie les e-mails du client', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const before = await t.browser.send('get', S).expect(200);
    expect(before.body).toMatchObject({ allowed: true, configured: false, enabled: false });
    const notif = await t.browser.send('get', '/api/v1/notifications/settings').expect(200);
    expect(notif.body).toMatchObject({ delivery: 'DISABLED', ownServer: false });

    // Identifiant sans mot de passe : refusé ; port hors liste : refusé
    const noPassword = await t.browser
      .send('put', S, { ...settings, password: undefined })
      .expect(422);
    expect(rule(noPassword.body)).toEqual({
      code: ErrorCode.MAIL_SERVER_VIOLATION,
      rule: 'PASSWORD_REQUIRED',
    });
    await t.browser.send('put', S, { ...settings, port: 5432 }).expect(400);
    await t.browser.send('put', S, { ...settings, host: 'https://mail.test.local' }).expect(400);

    const saved = await t.browser.send('put', S, settings).expect(200);
    expect(saved.body).toMatchObject({
      configured: true,
      enabled: false,
      host: 'mail.test.local',
      username: 'rh@atlas.example',
      hasPassword: true,
      lastTest: null,
    });
    expect(JSON.stringify(saved.body)).not.toContain('Relais-Atlas-2026!');
    // Chiffré par la clé de données du client (jamais en clair en base)
    const row = await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.tenantMailServer.findUniqueOrThrow({ where: { tenantId: t.tenantId } }),
    );
    expect(row.passwordEnc).toMatch(/^k\d+\./);
    expect(row.passwordEnc).not.toContain('Relais');

    // Activation avant un test réussi : refusée
    const early = await t.browser.send('post', `${S}/enable`).expect(409);
    expect(rule(early.body).rule).toBe('TEST_REQUIRED');

    // Test : e-mail réel à la personne connectée, par le serveur du client
    const tested = await t.browser.send('post', `${S}/test`).expect(200);
    expect(tested.body.lastTest).toMatchObject({ ok: true, failure: null });
    const test = received.at(-1)!;
    expect(test).toMatchObject({ from: 'rh@atlas.example', to: [t.admin.email] });
    expect(test.data).toMatch(/^From: Atlas RH <rh@atlas\.example>/m);
    // Pas deux tests coup sur coup
    const tooSoon = await t.browser.send('post', `${S}/test`).expect(429);
    expect(rule(tooSoon.body).rule).toBe('TEST_TOO_SOON');

    const enabled = await t.browser.send('post', `${S}/enable`).expect(200);
    expect(enabled.body.enabled).toBe(true);
    const after = await t.browser.send('get', '/api/v1/notifications/settings').expect(200);
    expect(after.body).toMatchObject({ delivery: 'DISABLED', ownServer: true });

    // Invitation : le lien part désormais par e-mail (il n'est plus remis à l'administrateur)
    const email = `user-${Date.now()}@${t.slug}.test`;
    const invited = await t.browser
      .send('post', '/api/v1/iam/users', { email, displayName: 'Nadia Sefrioui' })
      .expect(201);
    expect(invited.body.invitationUrl ?? null).toBeNull();
    expect(await app.get(MailRunner).processTenant(t.tenantId)).toBe(1);
    const invitation = received.at(-1)!;
    expect(invitation).toMatchObject({ from: 'rh@atlas.example', to: [email] });
    expect(invitation.data).toMatch(/^Reply-To: contact@atlas\.example/m);
    // Corps en quoted-printable : sauts de ligne souples retirés, « =3D » décodé
    const decoded = invitation.data.replace(/=\r?\n/g, '').replace(/=3D/g, '=');
    expect(decoded).toMatch(/activation#tenant=[^&]+&amp;token=/);
    const log = await t.browser.send('get', '/api/v1/notifications/emails').expect(200);
    expect(log.body.data[0]).toMatchObject({ toAddress: email, status: 'SENT' });

    // Toute modification désactive le serveur jusqu'au prochain test
    const changed = await t.browser
      .send('put', S, { ...settings, password: undefined, fromName: null })
      .expect(200);
    expect(changed.body).toMatchObject({
      enabled: false,
      lastTest: null,
      hasPassword: true,
      fromName: null,
    });

    // Mot de passe refusé : test en échec, cause donnée, mot de passe jamais répété
    await t.browser.send('put', S, { ...settings, password: 'Mauvais-Secret-99' }).expect(200);
    const failed = await t.browser.send('post', `${S}/test`).expect(200);
    expect(failed.body.lastTest).toMatchObject({ ok: false, failure: 'AUTH' });
    expect(JSON.stringify(failed.body)).not.toContain('Mauvais-Secret-99');
    await t.browser.send('post', `${S}/enable`).expect(409);

    // Journal d'audit : réglages, tests, activation (jamais le mot de passe)
    const audit = (
      await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
        tx.auditLog.findMany({
          where: { action: { startsWith: 'notification.mail_server_' } },
          orderBy: { occurredAt: 'asc' },
          select: { action: true, afterData: true },
        }),
      )
    ).map((a) => ({ action: a.action, after: a.afterData }));
    expect(audit.map((a) => a.action)).toEqual([
      'notification.mail_server_saved',
      'notification.mail_server_tested',
      'notification.mail_server_enabled',
      'notification.mail_server_saved',
      'notification.mail_server_saved',
      'notification.mail_server_tested',
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/Relais-Atlas|Mauvais-Secret/);
    expect(audit[3]!.after).toMatchObject({ disabled: true });

    // Vue du SuperAdmin : état seulement
    const seen = await superadmin
      .send('get', `/api/v1/platform/tenants/${t.tenantId}/mail-server`)
      .expect(200);
    expect(seen.body).toMatchObject({
      configured: true,
      enabled: false,
      host: 'mail.test.local',
      fromAddress: 'rh@atlas.example',
      lastTest: { ok: false, failure: 'AUTH' },
    });
    expect(seen.body).not.toHaveProperty('username');

    // Suppression : retour au serveur de l'installation (ici : aucun → liens remis)
    await t.browser.send('delete', S).expect(200);
    expect((await t.browser.send('get', S).expect(200)).body.configured).toBe(false);
    const manual = await t.browser
      .send('post', '/api/v1/iam/users', {
        email: `user2-${Date.now()}@${t.slug}.test`,
        displayName: 'Omar Lahlou',
      })
      .expect(201);
    expect(manual.body.invitationUrl).toMatch(/activation#tenant=/);
  });

  it('les e-mails en file d’un serveur désactivé entre-temps sont annulés (aucun serveur)', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    await t.browser.send('put', S, settings).expect(200);
    await t.browser.send('post', `${S}/test`).expect(200);
    await t.browser.send('post', `${S}/enable`).expect(200);
    const email = `queued-${Date.now()}@${t.slug}.test`;
    await t.browser
      .send('post', '/api/v1/iam/users', { email, displayName: 'Salma Berrada' })
      .expect(201);
    await t.browser.send('post', `${S}/disable`).expect(200);
    const count = received.length;
    await app.get(MailRunner).processTenant(t.tenantId);
    expect(received.length).toBe(count);
    const log = await t.browser.send('get', '/api/v1/notifications/emails').expect(200);
    expect(log.body.data[0]).toMatchObject({
      toAddress: email,
      status: 'CANCELLED',
      lastError: 'No e-mail server',
    });
  });

  it('isole chaque client et exige le droit de paramétrer les notifications', async () => {
    const a = await tenantWithAdmin(app, superadmin);
    const b = await tenantWithAdmin(app, superadmin);
    await a.browser.send('put', S, settings).expect(200);
    expect((await b.browser.send('get', S).expect(200)).body.configured).toBe(false);
    // Un utilisateur sans le droit : refusé
    const role = await createRole(a.browser, ['leave.request:read']);
    const user = await inviteAndActivate(app, a.browser, a.slug);
    await assign(a.browser, user.userId, role.id);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    await session.send('get', S).expect(403);
    await session.send('put', S, settings).expect(403);
  });
});
