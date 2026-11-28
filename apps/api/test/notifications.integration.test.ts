/**
 * Notifications (ADR-066) avec un VRAI envoi d'e-mails (fichiers .eml) : validateur prévenu,
 * demandeur prévenu de la décision, textes personnalisés par le client, préférences (la
 * sécurité ne se désactive pas), relances des validations, liens d'activation et de
 * réinitialisation par e-mail (jamais renvoyés, jamais conservés en clair), isolation.
 */
import 'reflect-metadata';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode, NOTIFICATION_EVENT_TYPES } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { MailRunner } from '../src/modules/notifications/index.js';
import { L, leaveHelpers, plus, request_ } from './leave-helpers.js';
import { fileMailbox, linkIn, mailsTo } from './mail-helpers.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  acceptInvitation,
  inviteAndActivate,
  provisionTenant,
  tenantSignIn,
  tenantWithAdmin,
  useMailbox,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const N = '/api/v1/notifications';
const A = '/api/v1/account';
const W = '/api/v1/workflow';

let app: NestExpressApplication;
let superadmin: Browser;
let mail: MailRunner;
const dir = mkdtempSync(join(tmpdir(), 'ghr-mail-'));
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});
const { user, world, leaveWorkflow } = leaveHelpers(() => ({ app, superadmin }));

beforeAll(async () => {
  app = await createApp(testConfig({ MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: dir }));
  await app.init();
  mail = app.get(MailRunner);
  useMailbox(fileMailbox(app, dir, platform));
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  useMailbox(null);
  await app.close();
  await platform.$disconnect();
  await owner.$disconnect();
});

type Session = { send: Browser['send'] };
const notifications = async (s: Session) =>
  (await s.send('get', `${A}/notifications`).expect(200)).body.data as {
    id: string;
    eventType: string;
    category: string;
    title: string;
    body: string;
    link: string | null;
    readAt: string | null;
  }[];
const unread = async (s: Session) =>
  (await s.send('get', `${A}/notifications/summary`).expect(200)).body.unread as number;
const emailOf = async (admin: Session, userId: string) =>
  (await admin.send('get', `/api/v1/iam/users/${userId}`).expect(200)).body.email as string;

/** Absence de Bob soumise au circuit « manager N+1 » (Alice) */
async function leaveScenario() {
  const w = await world();
  await leaveWorkflow(w.t);
  const alice = await user(w.t, ['leave.request:read'], [{ type: 'MANAGED_DIRECT' }], w.alice.id);
  const bob = await user(
    w.t,
    ['leave.request:read', 'leave.request:create'],
    [{ type: 'SELF' }],
    w.bob.id,
  );
  const submit = (start = w.monday) =>
    bob.session
      .send(
        'post',
        `${L}/requests`,
        request_(w.bob.employmentId, w.types.MAL, start, plus(start, 1), { reason: 'Grippe' }),
      )
      .expect(201);
  return { ...w, aliceUser: alice, bobUser: bob, submit };
}

describe('Validations et décisions', () => {
  it('prévient le validateur puis le demandeur, dans l’application et par e-mail', async () => {
    const s = await leaveScenario();
    const aliceEmail = await emailOf(s.t.browser, s.aliceUser.userId);
    const bobEmail = await emailOf(s.t.browser, s.bobUser.userId);
    // Texte personnalisé par le client (français)
    await s.t.browser
      .send('put', `${N}/templates/workflow.task_assigned/fr`, {
        title: 'À valider : {{requestType}} — {{initiatorName}}',
        body: 'Bonjour {{recipientName}}, {{summary}} attend votre décision.',
      })
      .expect(200);

    await s.submit();
    // Le validateur (manager N+1) est prévenu ; le demandeur ne l'est pas de sa propre demande
    const [task] = await notifications(s.aliceUser.session);
    expect(task).toMatchObject({
      eventType: 'workflow.task_assigned',
      category: 'TASKS',
      link: '/app/tasks',
      readAt: null,
    });
    expect(task!.title.startsWith('À valider : ')).toBe(true);
    expect(await unread(s.bobUser.session)).toBe(0);

    // E-mail réellement produit (fichier .eml), contenu effacé de la base après l'envoi
    expect(await mail.processTenant(s.t.tenantId)).toBeGreaterThanOrEqual(1);
    // (son e-mail d'activation de compte mis à part)
    const toAlice = mailsTo(dir, aliceEmail).filter((m) => !m.subject.startsWith('Activez'));
    expect(toAlice).toHaveLength(1);
    expect(toAlice[0]!.subject).toBe(task!.title);
    expect(toAlice[0]!.content).toContain('/fr/app/tasks');
    // Le motif saisi (donnée sensible) ne figure jamais dans l'e-mail
    expect(toAlice[0]!.content).not.toContain('Grippe');
    const log = (await s.t.browser.send('get', `${N}/emails`).expect(200)).body.data as {
      toAddress: string;
      status: string;
      eventType: string;
    }[];
    const entry = log.find((e) => e.toAddress === aliceEmail)!;
    expect(entry).toMatchObject({ status: 'SENT', eventType: 'workflow.task_assigned' });
    expect(Object.keys(entry)).not.toContain('content');
    const stored = await runInTenantContext(owner, { tenantId: s.t.tenantId }, (tx) =>
      tx.emailMessage.findMany({ select: { status: true, contentEnc: true } }),
    );
    expect(stored.every((m) => m.status !== 'SENT' || m.contentEnc === null)).toBe(true);

    // Bob coupe les e-mails de ses demandes ; la sécurité reste active
    const prefs = await s.bobUser.session
      .send('put', `${A}/notification-preferences`, {
        preferences: [
          { category: 'REQUESTS', email: false },
          { category: 'SECURITY', email: false },
        ],
      })
      .expect(200);
    expect(prefs.body).toEqual(
      expect.arrayContaining([
        { category: 'REQUESTS', email: false, locked: false },
        { category: 'SECURITY', email: true, locked: true },
      ]),
    );

    // Une autre personne ne marque pas comme lue la notification d'Alice
    await s.bobUser.session.send('post', `${A}/notifications/${task!.id}/read`).expect(200);
    expect(await unread(s.aliceUser.session)).toBe(1);

    // Décision d'Alice : Bob est prévenu dans l'application, sans e-mail (sa préférence)
    const tasks = await s.aliceUser.session.send('get', `${W}/tasks`).expect(200);
    await s.aliceUser.session
      .send('post', `${W}/tasks/${tasks.body.data[0].id}/decision`, {
        decision: 'APPROVE',
        comment: 'Bon rétablissement',
      })
      .expect(200);
    const [decided] = await notifications(s.bobUser.session);
    expect(decided).toMatchObject({ eventType: 'workflow.request_approved', link: '/app/leave' });
    expect(decided!.body).toContain('Bon rétablissement');
    await mail.processTenant(s.t.tenantId);
    expect(mailsTo(dir, bobEmail).filter((m) => !m.subject.startsWith('Activez'))).toHaveLength(0);

    // Lu / tout lu
    expect(
      (await s.aliceUser.session.send('post', `${A}/notifications/${task!.id}/read`).expect(200))
        .body,
    ).toEqual({ unread: 0 });
    expect(
      (await s.bobUser.session.send('post', `${A}/notifications/read-all`).expect(200)).body,
    ).toEqual({ unread: 0 });
    const onlyUnread = await s.aliceUser.session
      .send('get', `${A}/notifications?unread=true`)
      .expect(200);
    expect(onlyUnread.body.data).toHaveLength(0);
  });
});

describe('Paramétrage des textes', () => {
  it('contrôle les variables, échappe l’aperçu, revient au standard ; droits et isolation', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const templates = await t.browser.send('get', `${N}/templates`).expect(200);
    expect(templates.body).toHaveLength(NOTIFICATION_EVENT_TYPES.length);

    const invalid = await t.browser
      .send('put', `${N}/templates/workflow.task_assigned/fr`, {
        title: 'Salaire : {{salary}}',
        body: 'Bonjour {{recipientName}',
      })
      .expect(422);
    expect(invalid.body.code).toBe(ErrorCode.NOTIFICATION_TEMPLATE_INVALID);
    expect(invalid.body.errors).toEqual([
      expect.objectContaining({ path: 'title', code: 'UNKNOWN_VARIABLE' }),
      expect.objectContaining({ path: 'body', code: 'MALFORMED' }),
    ]);
    // Une seule ligne pour le titre (objet de l'e-mail)
    await t.browser
      .send('put', `${N}/templates/workflow.task_assigned/fr`, {
        title: 'a\r\nBcc: x@y.z',
        body: 'b',
      })
      .expect(400);

    const saved = await t.browser
      .send('put', `${N}/templates/workflow.task_assigned/ar`, {
        title: 'للمصادقة: {{summary}}',
        body: 'مرحبًا {{recipientName}}',
      })
      .expect(200);
    expect(saved.body.texts.find((x: { locale: string }) => x.locale === 'ar')).toMatchObject({
      customized: true,
      title: 'للمصادقة: {{summary}}',
    });

    const preview = await t.browser
      .send('post', `${N}/templates/preview`, {
        eventType: 'workflow.task_assigned',
        locale: 'fr',
        title: '<b>{{initiatorName}}</b>',
        body: '<script>alert(1)</script> {{summary}}',
      })
      .expect(200);
    expect(preview.body.title).toBe('<b>Sara Alami</b>');
    expect(preview.body.html).toContain('&lt;b&gt;Sara Alami&lt;/b&gt;');
    expect(preview.body.html).not.toContain('<script>');

    const reset = await t.browser
      .send('delete', `${N}/templates/workflow.task_assigned/ar`)
      .expect(200);
    const ar = reset.body.texts.find((x: { locale: string }) => x.locale === 'ar');
    expect(ar).toMatchObject({ customized: false });
    expect(ar.title).toBe(ar.defaultTitle);

    // Relances : bornes contrôlées ; mode d'envoi de l'instance
    expect((await t.browser.send('get', `${N}/settings`).expect(200)).body).toEqual({
      reminderAfterDays: 2,
      reminderRepeatDays: 2,
      reminderMax: 3,
      delivery: 'FILE',
      ownServer: false,
    });
    await t.browser
      .send('put', `${N}/settings`, {
        reminderAfterDays: 99,
        reminderRepeatDays: 1,
        reminderMax: 1,
      })
      .expect(400);

    // Sans le droit : refus ; un autre client ne voit pas les textes de celui-ci
    const plain = await inviteAndActivate(app, t.browser, t.slug);
    const session = new Browser(app);
    await tenantSignIn(session, plain);
    await session.send('get', `${N}/templates`).expect(403);
    await session.send('get', `${N}/emails`).expect(403);
    await session.send('post', `${W}/reminders/run`).expect(403);
    await t.browser
      .send('put', `${N}/templates/import.completed/fr`, { title: 'Fini {{fileName}}', body: 'OK' })
      .expect(200);
    const other = await tenantWithAdmin(app, superadmin);
    const theirs = await other.browser.send('get', `${N}/templates`).expect(200);
    expect(
      theirs.body
        .find((x: { eventType: string }) => x.eventType === 'import.completed')
        .texts.every((x: { customized: boolean }) => !x.customized),
    ).toBe(true);
    // Aucune notification d'un client n'est visible d'un autre
    expect((await notifications(other.browser)).some((n) => n.title.includes(t.slug))).toBe(false);
  });
});

describe('Relances des validations', () => {
  it('relance après le délai du client, une fois par échéance, au plus N fois', async () => {
    const s = await leaveScenario();
    await s.t.browser
      .send('put', `${N}/settings`, { reminderAfterDays: 1, reminderRepeatDays: 1, reminderMax: 2 })
      .expect(200);
    await s.submit();
    const run = async () =>
      (await s.t.browser.send('post', `${W}/reminders/run`).expect(200)).body.reminders as number;
    const age = (hours: number) =>
      runInTenantContext(
        owner,
        { tenantId: s.t.tenantId },
        (tx) =>
          tx.$executeRaw`UPDATE workflow_tasks SET created_at = now() - make_interval(hours => ${hours})
                       WHERE status = 'OPEN'`,
      );
    expect(await run()).toBe(0); // trop récente

    await age(30);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0); // déjà relancée pour cette échéance
    const reminder = (await notifications(s.aliceUser.session)).find(
      (n) => n.eventType === 'workflow.task_reminder',
    );
    expect(reminder!.title).toMatch(/^Relance/);

    await age(50);
    expect(await run()).toBe(1);
    await age(200);
    expect(await run()).toBe(0); // nombre maximal atteint
    expect(
      (await notifications(s.aliceUser.session)).filter(
        (n) => n.eventType === 'workflow.task_reminder',
      ),
    ).toHaveLength(2);

    // Relances désactivées par le client
    await s.t.browser
      .send('put', `${N}/settings`, { reminderAfterDays: 0, reminderRepeatDays: 1, reminderMax: 1 })
      .expect(200);
    await s.submit(plus(s.monday, 7));
    await age(500);
    expect(await run()).toBe(0);
  });
});

describe('Liens de connexion et e-mails de sécurité', () => {
  it('envoie les liens par e-mail sans jamais les renvoyer ni les conserver en clair', async () => {
    // Administrateur créé par le SuperAdmin : lien par e-mail (rôle ghr_platform)
    const { result, slug, adminEmail } = await provisionTenant(superadmin);
    expect(result.invitation).toMatchObject({ delivery: 'EMAIL', invitationUrl: null });
    const browser = new Browser(app);
    const admin = await tenantSignIn(browser, await acceptInvitation(app, result.invitation));
    expect(mailsTo(dir, adminEmail)[0]!.subject).toContain('Activez votre compte');
    // Double authentification activée (administrateur) : e-mail de sécurité
    const security = await notifications(browser);
    expect(security.map((n) => n.eventType)).toContain('security.mfa_enabled');

    // Invitation par l'administration du client : lien jamais renvoyé, contenu chiffré
    const email = `invite@${slug}.test`;
    const invited = await browser
      .send('post', '/api/v1/iam/users', { email, displayName: 'Nadia Invitée' })
      .expect(201);
    expect(invited.body).toMatchObject({ delivery: 'EMAIL', invitationUrl: null });
    const queued = await runInTenantContext(owner, { tenantId: result.tenant.id }, (tx) =>
      tx.emailMessage.findFirstOrThrow({
        where: { toAddress: email },
        select: { status: true, contentEnc: true },
      }),
    );
    expect(queued.status).toBe('QUEUED');
    expect(queued.contentEnc).not.toContain('token');
    expect(queued.contentEnc).not.toContain('activation');
    const account = await acceptInvitation(app, invited.body);
    const sent = await runInTenantContext(owner, { tenantId: result.tenant.id }, (tx) =>
      tx.emailMessage.findFirstOrThrow({ where: { toAddress: email } }),
    );
    expect(sent).toMatchObject({ status: 'SENT', contentEnc: null });

    // Réinitialisation : lien par e-mail ; le nouveau mot de passe déclenche l'e-mail de sécurité
    const reset = await browser
      .send('post', `/api/v1/iam/users/${invited.body.userId}/password-reset`)
      .expect(200);
    expect(reset.body).toMatchObject({ delivery: 'EMAIL', invitationUrl: null });
    await mail.processTenant(result.tenant.id);
    const link = linkIn(mailsTo(dir, email).at(-1)!, 'reset-password');
    const fragment = new URLSearchParams(new URL(link).hash.slice(1));
    await new Browser(app)
      .send('post', '/api/v1/auth/password-reset/accept', {
        tenant: fragment.get('tenant'),
        token: fragment.get('token'),
        password: `${account.password}-Neuf`,
      })
      .expect(200);
    await mail.processTenant(result.tenant.id);
    expect(mailsTo(dir, email).at(-1)!.subject).toBe('Votre mot de passe a été modifié');
    expect(admin.email).toBe(adminEmail);
  });

  it('n’envoie plus l’e-mail d’un compte désactivé entre-temps', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const email = `late@${t.slug}.test`;
    const invited = await t.browser
      .send('post', '/api/v1/iam/users', { email, displayName: 'Compte Désactivé' })
      .expect(201);
    await t.browser.send('post', `/api/v1/iam/users/${invited.body.userId}/deactivate`).expect(200);
    await mail.processTenant(t.tenantId);
    expect(mailsTo(dir, email)).toHaveLength(0);
    const log = (await t.browser.send('get', `${N}/emails?status=CANCELLED`).expect(200)).body.data;
    expect(log).toEqual([expect.objectContaining({ toAddress: email, status: 'CANCELLED' })]);
  });
});
