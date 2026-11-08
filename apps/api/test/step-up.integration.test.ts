/**
 * Ré-authentification avant les actions critiques (ADR-047), dans les deux espaces.
 */
import 'reflect-metadata';
import { ErrorCode, PLATFORM_COOKIES, TENANT_COOKIES } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext, type PrismaClient } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { AccessTokenService } from '../src/core/security/access-token.js';
import {
  Browser,
  STRONG_PASSWORD,
  createPlatformAccount,
  enrollAndSignIn,
  platformDb,
  type TestAccount,
} from './platform-helpers.js';
import { inviteAndActivate, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let superadminAccount: TestAccount;
let owner: PrismaClient;
const platform = platformDb();

const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;
const elevenMinutesAgo = () => new Date(Date.now() - 11 * 60_000);

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  superadminAccount = await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await Promise.all([owner.$disconnect(), platform.$disconnect()]);
});

/** Identifiant de session porté par le jeton d'accès du navigateur */
async function sessionOf(browser: Browser, cookie: string, realm: 'platform' | 'tenant') {
  const tokens = app.get(AccessTokenService);
  const token = browser.jar.get(cookie)!;
  return realm === 'tenant'
    ? (await tokens.verifyTenant(token)).sid
    : (await tokens.verifyPlatform(token)).sid;
}

describe('Espace client', () => {
  it('exige une authentification récente pour une action critique, puis la rejoue après ré-authentification', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    const critical = () => t.browser.send('post', `/api/v1/iam/users/${user.userId}/deactivate`);

    // Juste après la connexion : la connexion vaut authentification récente
    const sid = await sessionOf(t.browser, TENANT_COOKIES.access, 'tenant');
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.userSession.update({
        where: { id: sid },
        data: { reauthenticatedAt: elevenMinutesAgo() },
      }),
    );
    const blocked = await critical().expect(403);
    expect(code(blocked)).toBe(ErrorCode.REAUTH_REQUIRED);
    // Une action non critique n'est pas concernée
    await t.browser.send('get', '/api/v1/iam/users').expect(200);

    // Mauvais mot de passe, puis code MFA manquant (administrateur enrôlé) : refus
    const bad = await t.browser
      .send('post', '/api/v1/account/reauth', { password: 'mauvais' })
      .expect(401);
    expect(code(bad)).toBe(ErrorCode.INVALID_CREDENTIALS);
    const noCode = await t.browser
      .send('post', '/api/v1/account/reauth', { password: t.admin.password })
      .expect(401);
    expect(code(noCode)).toBe(ErrorCode.INVALID_MFA_CODE);

    await t.browser
      .send('post', '/api/v1/account/reauth', {
        password: t.admin.password,
        code: t.admin.authenticator!.next(),
      })
      .expect(204);
    await critical().expect(200);

    const audit = await t.browser.send('get', '/api/v1/audit/logs?action=auth.reauth').expect(200);
    expect(audit.body.data.map((e: { outcome: string }) => e.outcome)).toEqual(
      expect.arrayContaining(['SUCCESS', 'FAILURE']),
    );
  });

  it('refuse la ré-authentification à un utilisateur sans permission : le 403 reste FORBIDDEN', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    const session = new Browser(app);
    await session
      .send('post', '/api/v1/auth/login', {
        tenant: t.slug,
        email: user.email,
        password: user.password,
      })
      .expect(200);
    const sid = await sessionOf(session, TENANT_COOKIES.access, 'tenant');
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.userSession.update({
        where: { id: sid },
        data: { reauthenticatedAt: elevenMinutesAgo() },
      }),
    );
    // Sans la permission, la demande de ré-authentification n'est pas proposée
    const res = await session
      .send('put', '/api/v1/iam/security-policy', { passwordMinLength: 14 })
      .expect(403);
    expect(code(res)).toBe(ErrorCode.FORBIDDEN);
    // Utilisateur sans MFA : le mot de passe suffit
    await session.send('post', '/api/v1/account/reauth', { password: STRONG_PASSWORD }).expect(204);
  });
});

describe('Espace éditeur', () => {
  it('exige mot de passe ET code TOTP avant une action critique', async () => {
    const sid = await sessionOf(superadmin, PLATFORM_COOKIES.access, 'platform');
    await platform.platformSession.update({
      where: { id: sid },
      data: { reauthenticatedAt: elevenMinutesAgo() },
    });
    const blocked = await superadmin
      .send('put', '/api/v1/platform/settings/invitations.ttlHours', { value: 48 })
      .expect(403);
    expect(code(blocked)).toBe(ErrorCode.REAUTH_REQUIRED);

    const noCode = await superadmin
      .send('post', '/api/v1/platform/auth/reauth', { password: superadminAccount.password })
      .expect(401);
    expect(code(noCode)).toBe(ErrorCode.INVALID_MFA_CODE);
    await superadmin
      .send('post', '/api/v1/platform/auth/reauth', {
        password: superadminAccount.password,
        code: superadminAccount.authenticator!.next(),
      })
      .expect(204);
    await superadmin
      .send('put', '/api/v1/platform/settings/invitations.ttlHours', { value: 72 })
      .expect(200);
  });
});
