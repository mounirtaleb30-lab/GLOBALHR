/**
 * Mot de passe provisoire fixé par l'administrateur (ADR-069) — chaîne HTTP complète, base
 * de test réelle, e-mails en fichiers. Saisi ou généré, il ferme les sessions, expire après
 * 72 h et doit être remplacé à la connexion suivante, APRÈS la double authentification.
 */
import 'reflect-metadata';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode, TEMPORARY_PASSWORD_TTL_HOURS } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { MailRunner } from '../src/modules/notifications/index.js';
import { fileMailbox, linkIn, mailsTo } from './mail-helpers.js';
import {
  Authenticator,
  Browser,
  createPlatformAccount,
  enrollAndSignIn,
  platformDb,
} from './platform-helpers.js';
import {
  assign,
  createRole,
  inviteAndActivate,
  parseInvitation,
  tenantSignIn,
  tenantWithAdmin,
  useMailbox,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const AUTH = '/api/v1/auth';
const USERS = '/api/v1/iam/users';
const GENERATED = /^[a-km-zA-HJ-NP-Z2-9]{4}(-[a-km-zA-HJ-NP-Z2-9]{4}){3}$/;

let app: NestExpressApplication;
let superadmin: Browser;
const dir = mkdtempSync(join(tmpdir(), 'ghr-tmp-pwd-'));
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;

beforeAll(async () => {
  app = await createApp(testConfig({ MAIL_TRANSPORT: 'file', MAIL_FILE_DIR: dir }));
  await app.init();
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

const login = (slug: string, email: string, password: string, browser = new Browser(app)) =>
  browser.send('post', `${AUTH}/login`, { tenant: slug, email, password });

describe('Mot de passe provisoire (fixé par l’administrateur)', () => {
  it('généré : affiché une fois, sessions fermées, MFA puis changement obligatoire, puis session', async () => {
    const { tenantId, slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    // L'utilisateur a enrôlé la MFA et a une session ouverte
    const session = new Browser(app);
    await tenantSignIn(session, user);
    const setup = await session.send('post', '/api/v1/account/mfa/setup').expect(200);
    const authenticator = new Authenticator(setup.body.secret);
    await session
      .send('post', '/api/v1/account/mfa/activate', { code: authenticator.next() })
      .expect(200);

    const before = Date.now();
    const issued = await browser.send('post', `${USERS}/${user.userId}/temporary-password`, {});
    expect(issued.status).toBe(200);
    expect(issued.headers['cache-control']).toBe('no-store');
    const temporary = issued.body.password as string;
    expect(temporary).toMatch(GENERATED);
    const expiresAt = Date.parse(issued.body.expiresAt);
    expect(expiresAt - before).toBeGreaterThanOrEqual(
      TEMPORARY_PASSWORD_TTL_HOURS * 3_600_000 - 5_000,
    );
    expect(expiresAt - before).toBeLessThanOrEqual(
      TEMPORARY_PASSWORD_TTL_HOURS * 3_600_000 + 60_000,
    );

    const detail = await browser.send('get', `${USERS}/${user.userId}`).expect(200);
    expect(detail.body.mustChangePassword).toBe(true);
    expect(detail.body.temporaryPasswordExpiresAt).toBe(issued.body.expiresAt);

    // Sessions fermées ; l'ancien mot de passe ne vaut plus
    await session.send('get', '/api/v1/account/me').expect(401);
    await login(slug, user.email, user.password).expect(401);

    // E-mail de sécurité : prévenu, mais le mot de passe n'y figure JAMAIS
    await app.get(MailRunner).processTenant(tenantId);
    const notice = mailsTo(dir, user.email).find((m) => /provisoire/i.test(m.subject));
    expect(notice).toBeDefined();
    expect(notice!.content).not.toContain(temporary);

    // Connexion : la double authentification d'abord, puis le changement — aucune session avant
    const browserUser = new Browser(app);
    const first = await login(slug, user.email, temporary, browserUser).expect(200);
    expect(first.body.step).toBe('MFA_VERIFY');
    const verified = await browserUser
      .send('post', `${AUTH}/mfa/verify`, {
        challengeToken: first.body.challengeToken,
        code: authenticator.next(),
      })
      .expect(200);
    expect(verified.body.step).toBe('PASSWORD_CHANGE');
    expect(verified.body.passwordMinLength).toBe(12);
    expect(verified.body.user).toBeUndefined();
    await browserUser.send('get', '/api/v1/account/me').expect(401);
    const challengeToken = verified.body.challengeToken as string;

    // Le provisoire ne peut pas être conservé, ni l'ancien mot de passe réutilisé (historique)
    for (const newPassword of [temporary, user.password]) {
      const refused = await browserUser
        .send('post', `${AUTH}/password/required`, { challengeToken, newPassword })
        .expect(400);
      expect(code(refused)).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);
    }
    // Un jeton d'une autre étape ne sert pas ici
    await browserUser
      .send('post', `${AUTH}/password/required`, {
        challengeToken: first.body.challengeToken,
        newPassword: 'Mon-Choix-Atlas-2026!',
      })
      .expect(401);

    const done = await browserUser
      .send('post', `${AUTH}/password/required`, {
        challengeToken,
        newPassword: 'Mon-Choix-Atlas-2026!',
      })
      .expect(200);
    expect(done.body.step).toBe('DONE');
    expect(done.body.user.email).toBe(user.email);
    await browserUser.send('get', '/api/v1/account/me').expect(200);
    // L'étape ne sert qu'une fois
    const replay = await new Browser(app)
      .send('post', `${AUTH}/password/required`, {
        challengeToken,
        newPassword: 'Autre-Choix-Atlas-2026!',
      })
      .expect(401);
    expect(code(replay)).toBe(ErrorCode.CHALLENGE_EXPIRED);

    // Ensuite : connexion normale, plus de changement demandé ; le provisoire ne vaut plus
    await login(slug, user.email, temporary).expect(401);
    const again = new Browser(app);
    const next = await login(slug, user.email, 'Mon-Choix-Atlas-2026!', again).expect(200);
    expect(next.body.step).toBe('MFA_VERIFY');
    const final = await again
      .send('post', `${AUTH}/mfa/verify`, {
        challengeToken: next.body.challengeToken,
        code: authenticator.next(),
      })
      .expect(200);
    expect(final.body.step).toBe('DONE');
    const after = await browser.send('get', `${USERS}/${user.userId}`).expect(200);
    expect(after.body.mustChangePassword).toBe(false);
    expect(after.body.temporaryPasswordExpiresAt).toBeNull();

    // Journal d'audit : action de l'administrateur et changement par l'utilisateur
    const audit = await runInTenantContext(owner, { tenantId }, (tx) =>
      tx.auditLog.findMany({
        where: {
          entityId: user.userId,
          action: { in: ['user.temporary_password_set', 'auth.password_changed'] },
        },
        select: { action: true, afterData: true },
        orderBy: { occurredAt: 'asc' },
      }),
    );
    expect(audit.map((a) => a.action)).toEqual([
      'user.temporary_password_set',
      'auth.password_changed',
    ]);
    expect(audit[0]!.afterData).toMatchObject({ generated: true, activated: false });
    expect(JSON.stringify(audit)).not.toContain(temporary);
  });

  it('saisi : contrôlé par la politique, active un compte invité sans e-mail d’activation', async () => {
    const { tenantId, slug, browser } = await tenantWithAdmin(app, superadmin);
    const email = `sans-mail@${slug}.test`;
    const invited = await browser
      .send('post', USERS, { email, displayName: 'Agent de terrain' })
      .expect(201);
    const userId = invited.body.userId as string;
    await app.get(MailRunner).processTenant(tenantId); // e-mail d'activation envoyé
    const link = linkIn(mailsTo(dir, email).at(-1)!, 'activation');

    const tooShort = await browser
      .send('post', `${USERS}/${userId}/temporary-password`, { password: 'court' })
      .expect(400);
    expect(code(tooShort)).toBe(ErrorCode.VALIDATION_FAILED);
    for (const password of ['password1234', 'sans-mail-2026-atlas']) {
      const weak = await browser
        .send('post', `${USERS}/${userId}/temporary-password`, { password })
        .expect(400);
      expect(code(weak)).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);
    }

    const chosen = 'Provisoire-Atlas-2026';
    const issued = await browser
      .send('post', `${USERS}/${userId}/temporary-password`, { password: chosen })
      .expect(200);
    expect(issued.body.password).toBeNull(); // jamais renvoyé quand l'administrateur l'a saisi

    const detail = await browser.send('get', `${USERS}/${userId}`).expect(200);
    expect(detail.body.status).toBe('ACTIVE');
    expect(detail.body.invitation.state).toBe('REVOKED');
    // Le lien d'activation envoyé auparavant ne sert plus
    await new Browser(app)
      .send('post', `${AUTH}/invitations/lookup`, parseInvitation(link))
      .expect(400);

    // Compte non privilégié : pas de MFA exigée, le changement vient directement
    const user = new Browser(app);
    const first = await login(slug, email, chosen, user).expect(200);
    expect(first.body.step).toBe('PASSWORD_CHANGE');
    const done = await user
      .send('post', `${AUTH}/password/required`, {
        challengeToken: first.body.challengeToken,
        newPassword: 'Terrain-Atlas-2026!',
      })
      .expect(200);
    expect(done.body.step).toBe('DONE');
  });

  it('expire après 72 h : connexion refusée avec un motif explicite, puis un nouveau provisoire', async () => {
    const { tenantId, slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    const issued = await browser
      .send('post', `${USERS}/${user.userId}/temporary-password`, {})
      .expect(200);
    await runInTenantContext(owner, { tenantId }, (tx) =>
      tx.user.update({
        where: { tenantId_id: { tenantId, id: user.userId } },
        data: { temporaryPasswordExpiresAt: new Date(Date.now() - 60_000) },
      }),
    );
    const expired = await login(slug, user.email, issued.body.password).expect(401);
    expect(code(expired)).toBe(ErrorCode.TEMPORARY_PASSWORD_EXPIRED);
    // Un mauvais mot de passe ne révèle rien de l'expiration
    const wrong = await login(slug, user.email, 'Mauvais-Atlas-2026!').expect(401);
    expect(code(wrong)).toBe(ErrorCode.INVALID_CREDENTIALS);

    const renewed = await browser
      .send('post', `${USERS}/${user.userId}/temporary-password`, {})
      .expect(200);
    await login(slug, user.email, issued.body.password).expect(401);
    const ok = await login(slug, user.email, renewed.body.password).expect(200);
    expect(ok.body.step).toBe('PASSWORD_CHANGE');

    // La base refuse une échéance sans changement exigé
    await expect(
      runInTenantContext(owner, { tenantId }, (tx) =>
        tx.user.update({
          where: { tenantId_id: { tenantId, id: user.userId } },
          data: { mustChangePassword: false },
        }),
      ),
    ).rejects.toThrow(/ck_users_temporary_password/);
  });

  it('droits : jamais pour soi, ni pour un compte désactivé, ni sur plus privilégié que soi', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const selfId = (await browser.send('get', '/api/v1/account/me').expect(200)).body.id as string;
    const self = await browser
      .send('post', `${USERS}/${selfId}/temporary-password`, {})
      .expect(403);
    expect(code(self)).toBe(ErrorCode.SOD_VIOLATION);

    const disabled = await inviteAndActivate(app, browser, slug);
    await browser.send('post', `${USERS}/${disabled.userId}/deactivate`).expect(200);
    const notActive = await browser
      .send('post', `${USERS}/${disabled.userId}/temporary-password`, {})
      .expect(422);
    expect(code(notActive)).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    const roles = (await browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
      id: string;
      code: string;
    }[];
    const roleId = (c: string) => roles.find((r) => r.code === c)!.id;
    const employee = await inviteAndActivate(app, browser, slug, 'Salarié');
    await assign(browser, employee.userId, roleId('EMPLOYEE'), [{ type: 'SELF' }]);
    const hrDirector = await inviteAndActivate(app, browser, slug, 'DRH');
    await assign(browser, hrDirector.userId, roleId('HR_DIRECTOR'), [{ type: 'TENANT' }]);

    // Rôle système DRH : n'a pas ce droit (réservé à l'administration des comptes)
    const drh = new Browser(app);
    await tenantSignIn(drh, hrDirector);
    const denied = await drh
      .send('post', `${USERS}/${employee.userId}/temporary-password`, {})
      .expect(403);
    expect(code(denied)).toBe(ErrorCode.FORBIDDEN);

    // Support de premier niveau : le droit seul, sur tout le client
    const support = await inviteAndActivate(app, browser, slug, 'Support');
    const role = await createRole(browser, ['iam.user:read', 'iam.user:reset_password']);
    await assign(browser, support.userId, role.id);
    const helpdesk = new Browser(app);
    await tenantSignIn(helpdesk, support);
    const plain = await inviteAndActivate(app, browser, slug, 'Sans rôle');
    const ok = await helpdesk
      .send('post', `${USERS}/${plain.userId}/temporary-password`, {})
      .expect(200);
    expect(ok.body.password).toMatch(GENERATED);
    // … mais jamais sur un compte qui détient des droits qu'il n'a pas (salarié, DRH, admin)
    for (const target of [employee.userId, hrDirector.userId, selfId]) {
      const outranked = await helpdesk
        .send('post', `${USERS}/${target}/temporary-password`, {})
        .expect(403);
      expect(code(outranked)).toBe(ErrorCode.FORBIDDEN);
    }
  });
});
