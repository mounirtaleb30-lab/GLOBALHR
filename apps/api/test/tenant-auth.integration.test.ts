/**
 * Authentification des utilisateurs clients — chaîne HTTP complète, base de test réelle.
 * Invitation → activation → connexion (MFA selon la politique) → session → refresh → logout.
 * docs/07-strategie-securite.md §3, docs/05 §6
 */
import 'reflect-metadata';
import { ErrorCode, PLATFORM_COOKIES, TENANT_COOKIES } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import {
  Authenticator,
  Browser,
  STRONG_PASSWORD,
  createPlatformAccount,
  enrollAndSignIn,
  parseSetCookies,
  platformDb,
} from './platform-helpers.js';
import {
  acceptInvitation,
  inviteAndActivate,
  parseInvitation,
  provisionTenant,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
const db = platformDb();

const AUTH = '/api/v1/auth';
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(db));
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('Activation par invitation', () => {
  it('vérifie le lien, impose la politique de mot de passe et ne sert qu’une fois', async () => {
    const { result, slug } = await provisionTenant(superadmin);
    const { tenant, token } = parseInvitation(result.invitation.invitationUrl!);
    expect(tenant).toBe(slug);
    const anonymous = new Browser(app);

    const info = await anonymous
      .send('post', `${AUTH}/invitations/lookup`, { tenant, token })
      .expect(200);
    expect(info.body).toMatchObject({ email: result.invitation.email, passwordMinLength: 12 });

    const weak = await anonymous
      .send('post', `${AUTH}/invitations/accept`, { tenant, token, password: 'admin1234567' })
      .expect(400);
    expect(code(weak)).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);

    await anonymous
      .send('post', `${AUTH}/invitations/accept`, { tenant, token, password: STRONG_PASSWORD })
      .expect(200);
    const replay = await anonymous
      .send('post', `${AUTH}/invitations/accept`, { tenant, token, password: STRONG_PASSWORD })
      .expect(400);
    expect(code(replay)).toBe(ErrorCode.INVITATION_INVALID);
    await anonymous.send('post', `${AUTH}/invitations/lookup`, { tenant, token }).expect(400);
  });

  it('refuse un jeton présenté avec le slug d’un autre tenant', async () => {
    const a = await provisionTenant(superadmin);
    const b = await provisionTenant(superadmin);
    const { token } = parseInvitation(a.result.invitation.invitationUrl!);
    const res = await new Browser(app)
      .send('post', `${AUTH}/invitations/lookup`, { tenant: b.slug, token })
      .expect(400);
    expect(code(res)).toBe(ErrorCode.INVITATION_INVALID);
  });
});

describe('Connexion', () => {
  it('impose la MFA au rôle privilégié, renvoie un secret stable et ouvre une session', async () => {
    const { result, slug } = await provisionTenant(superadmin);
    const account = await acceptInvitation(app, result.invitation);
    const browser = new Browser(app);

    const login = await browser
      .send('post', `${AUTH}/login`, {
        tenant: slug,
        email: account.email,
        password: account.password,
      })
      .expect(200);
    expect(login.body.step).toBe('MFA_SETUP');
    expect(login.headers['set-cookie']).toBeUndefined();

    // Double appel (StrictMode, rechargement) : même secret — régression Phase 3
    const first = await browser
      .send('post', `${AUTH}/mfa/setup`, { challengeToken: login.body.challengeToken })
      .expect(200);
    const second = await browser
      .send('post', `${AUTH}/mfa/setup`, { challengeToken: login.body.challengeToken })
      .expect(200);
    expect(second.body.secret).toBe(first.body.secret);

    const authenticator = new Authenticator(first.body.secret);
    const wrong = await browser
      .send('post', `${AUTH}/mfa/activate`, {
        challengeToken: login.body.challengeToken,
        code: '000000',
      })
      .expect(401);
    expect(code(wrong)).toBe(ErrorCode.INVALID_MFA_CODE);

    const done = await browser
      .send('post', `${AUTH}/mfa/activate`, {
        challengeToken: login.body.challengeToken,
        code: authenticator.next(),
      })
      .expect(200);
    expect(done.body.step).toBe('DONE');
    expect(done.body.recoveryCodes).toHaveLength(10);
    const cookies = parseSetCookies(done.headers);
    expect(cookies.get(TENANT_COOKIES.access)?.attributes).toEqual(
      expect.arrayContaining(['HttpOnly', 'SameSite=Strict']),
    );
    expect(cookies.get(TENANT_COOKIES.refresh)?.attributes).toContain('Path=/api/v1/auth');
    expect(cookies.has(PLATFORM_COOKIES.access)).toBe(false);

    const me = await browser.send('get', '/api/v1/account/me').expect(200);
    expect(me.body).toMatchObject({ email: account.email, mfaEnabled: true, tenant: { slug } });
    const caps = await browser.send('get', '/api/v1/account/capabilities').expect(200);
    expect(caps.body.permissions).toContain('iam.user:invite');

    // Le défi est consommé : il ne peut pas servir une seconde fois
    await browser
      .send('post', `${AUTH}/mfa/activate`, {
        challengeToken: login.body.challengeToken,
        code: authenticator.next(),
      })
      .expect(401);

    // Connexion suivante : vérification MFA, code de secours à usage unique
    const again = new Browser(app);
    const step = await again
      .send('post', `${AUTH}/login`, {
        tenant: slug,
        email: account.email,
        password: account.password,
      })
      .expect(200);
    expect(step.body.step).toBe('MFA_VERIFY');
    const recoveryCode = done.body.recoveryCodes[0];
    await again
      .send('post', `${AUTH}/mfa/verify`, {
        challengeToken: step.body.challengeToken,
        recoveryCode,
      })
      .expect(200);
    const third = await new Browser(app)
      .send('post', `${AUTH}/login`, {
        tenant: slug,
        email: account.email,
        password: account.password,
      })
      .expect(200);
    await new Browser(app)
      .send('post', `${AUTH}/mfa/verify`, {
        challengeToken: third.body.challengeToken,
        recoveryCode,
      })
      .expect(401);
  });

  it('répond de façon identique pour un espace inconnu, un compte inconnu ou un mauvais mot de passe', async () => {
    const { slug, admin } = await tenantWithAdmin(app, superadmin);
    const anonymous = new Browser(app);
    const attempts = [
      { tenant: 'espace-inexistant', email: admin.email, password: admin.password },
      { tenant: slug, email: `inconnu@${slug}.test`, password: admin.password },
      { tenant: slug, email: admin.email, password: 'mauvais-mot-de-passe' },
    ];
    for (const body of attempts) {
      const res = await anonymous.send('post', `${AUTH}/login`, body).expect(401);
      expect(code(res)).toBe(ErrorCode.INVALID_CREDENTIALS);
    }
  });

  it('verrouille le compte après le seuil d’échecs de la politique', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    await browser.send('put', '/api/v1/iam/security-policy', { lockoutThreshold: 3 }).expect(200);
    const user = await inviteAndActivate(app, browser, slug);
    const anonymous = new Browser(app);
    for (let i = 0; i < 3; i++) {
      await anonymous
        .send('post', `${AUTH}/login`, {
          tenant: slug,
          email: user.email,
          password: 'mauvais-mot-de-passe',
        })
        .expect(401);
    }
    // Verrouillé : même le bon mot de passe est refusé, sans révéler le verrouillage
    const locked = await anonymous
      .send('post', `${AUTH}/login`, { tenant: slug, email: user.email, password: user.password })
      .expect(401);
    expect(code(locked)).toBe(ErrorCode.INVALID_CREDENTIALS);

    const detail = await browser.send('get', `/api/v1/iam/users/${user.userId}`).expect(200);
    expect(detail.body.status).toBe('LOCKED');
    await browser.send('post', `/api/v1/iam/users/${user.userId}/unlock`).expect(200);
    await tenantSignIn(new Browser(app), user);
  });

  it('bloque la connexion et chaque requête d’un tenant suspendu', async () => {
    const { tenantId, slug, admin, browser } = await tenantWithAdmin(app, superadmin);
    await browser.send('get', '/api/v1/account/me').expect(200);
    await superadmin
      .send('post', `/api/v1/platform/tenants/${tenantId}/suspend`, { reason: 'Impayé' })
      .expect(200);

    const blocked = await browser.send('get', '/api/v1/account/me').expect(403);
    expect(code(blocked)).toBe(ErrorCode.TENANT_SUSPENDED);
    const refresh = await browser.send('post', `${AUTH}/refresh`).expect(403);
    expect(code(refresh)).toBe(ErrorCode.TENANT_SUSPENDED);
    const login = await new Browser(app)
      .send('post', `${AUTH}/login`, { tenant: slug, email: admin.email, password: admin.password })
      .expect(403);
    expect(code(login)).toBe(ErrorCode.TENANT_SUSPENDED);
    // Mauvais mot de passe : la suspension n'est pas révélée
    const bad = await new Browser(app)
      .send('post', `${AUTH}/login`, {
        tenant: slug,
        email: admin.email,
        password: 'mauvais-mot-de-passe',
      })
      .expect(401);
    expect(code(bad)).toBe(ErrorCode.INVALID_CREDENTIALS);

    await superadmin.send('post', `/api/v1/platform/tenants/${tenantId}/reactivate`).expect(200);
    await tenantSignIn(new Browser(app), admin);
  });
});

describe('Session', () => {
  it('fait tourner le jeton de rafraîchissement et révoque la session en cas de réutilisation', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    const stolen = session.jar.get(TENANT_COOKIES.refresh)!;

    await session.send('post', `${AUTH}/refresh`).expect(204);
    expect(session.jar.get(TENANT_COOKIES.refresh)).not.toBe(stolen);

    // Rejeu de l'ancien jeton : toute la session est révoquée
    const attacker = new Browser(app);
    attacker.jar.set(TENANT_COOKIES.refresh, stolen);
    await attacker.send('post', `${AUTH}/refresh`).expect(401);
    await session.send('post', `${AUTH}/refresh`).expect(401);
  });

  it('exige le jeton anti-CSRF lié à la session pour toute écriture', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const email = `csrf@${slug}.test`;
    const res = await browser
      .send('post', '/api/v1/iam/users', { email, displayName: 'X' }, { csrf: false })
      .expect(403);
    expect(code(res)).toBe(ErrorCode.CSRF_TOKEN_INVALID);
  });

  it('cloisonne les espaces : une session client n’ouvre pas l’espace éditeur, et inversement', async () => {
    const { browser } = await tenantWithAdmin(app, superadmin);
    await browser.send('get', '/api/v1/platform/auth/me').expect(401);
    await superadmin.send('get', '/api/v1/account/me').expect(401);
  });

  it('déconnecte et révoque la session côté serveur', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    const access = session.jar.get(TENANT_COOKIES.access)!;
    await session.send('post', `${AUTH}/logout`).expect(204);
    // Le jeton d'accès encore valide cryptographiquement est refusé (session révoquée)
    const replay = new Browser(app);
    replay.jar.set(TENANT_COOKIES.access, access);
    await replay.send('get', '/api/v1/account/me').expect(401);
  });
});

describe('Mon compte', () => {
  it('change le mot de passe (historique), ferme les autres sessions et gère mes sessions', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    const laptop = new Browser(app);
    const phone = new Browser(app);
    await tenantSignIn(laptop, user);
    await tenantSignIn(phone, user);

    const sessions = await laptop.send('get', '/api/v1/account/sessions').expect(200);
    expect(sessions.body).toHaveLength(2);
    expect(sessions.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    const reuse = await laptop
      .send('post', '/api/v1/account/password', {
        currentPassword: user.password,
        newPassword: user.password,
      })
      .expect(400);
    expect(code(reuse)).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);
    await laptop
      .send('post', '/api/v1/account/password', {
        currentPassword: 'mauvais',
        newPassword: 'Nouveau-Mot-De-Passe-2026',
      })
      .expect(401);
    await laptop
      .send('post', '/api/v1/account/password', {
        currentPassword: user.password,
        newPassword: 'Nouveau-Mot-De-Passe-2026',
      })
      .expect(204);

    await phone.send('get', '/api/v1/account/me').expect(401);
    await laptop.send('get', '/api/v1/account/me').expect(200);
    const remaining = await laptop.send('get', '/api/v1/account/sessions').expect(200);
    expect(remaining.body).toHaveLength(1);

    // Une session d'un autre utilisateur n'est pas « la mienne »
    const other = await laptop
      .send('delete', `/api/v1/account/sessions/0195f2a0-0000-7000-8000-000000000001`)
      .expect(404);
    expect(code(other)).toBe(ErrorCode.NOT_FOUND);
  });

  it('permet l’enrôlement MFA volontaire depuis le compte', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    const session = new Browser(app);
    await tenantSignIn(session, user); // aucun rôle privilégié : pas de MFA exigée
    const setup = await session.send('post', '/api/v1/account/mfa/setup').expect(200);
    const authenticator = new Authenticator(setup.body.secret);
    const activated = await session
      .send('post', '/api/v1/account/mfa/activate', { code: authenticator.next() })
      .expect(200);
    expect(activated.body.recoveryCodes).toHaveLength(10);
    await session.send('post', '/api/v1/account/mfa/setup').expect(422);

    const next = await new Browser(app)
      .send('post', `${AUTH}/login`, { tenant: slug, email: user.email, password: user.password })
      .expect(200);
    expect(next.body.step).toBe('MFA_VERIFY');
  });
});

describe('Réinitialisation du mot de passe (lien émis par l’administrateur)', () => {
  it('émet un lien unique : nouveau mot de passe, sessions fermées, verrouillage levé, MFA conservée', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, browser, slug);
    // L'utilisateur a enrôlé la MFA et a une session ouverte
    const session = new Browser(app);
    await tenantSignIn(session, user);
    const setup = await session.send('post', '/api/v1/account/mfa/setup').expect(200);
    const authenticator = new Authenticator(setup.body.secret);
    await session
      .send('post', '/api/v1/account/mfa/activate', { code: authenticator.next() })
      .expect(200);

    const issued = await browser
      .send('post', `/api/v1/iam/users/${user.userId}/password-reset`)
      .expect(200);
    expect(issued.body.invitationUrl).toContain(`/fr/reset-password#tenant=${slug}&token=`);
    const { tenant, token } = parseInvitation(issued.body.invitationUrl);

    // Un lien de réinitialisation ne sert pas d'invitation (et inversement)
    await new Browser(app)
      .send('post', `${AUTH}/invitations/lookup`, { tenant, token })
      .expect(400);
    const info = await new Browser(app)
      .send('post', `${AUTH}/password-reset/lookup`, { tenant, token })
      .expect(200);
    expect(info.body.email).toBe(user.email);

    // Le mot de passe actuel ne peut pas être réutilisé (historique)
    const reuse = await new Browser(app)
      .send('post', `${AUTH}/password-reset/accept`, { tenant, token, password: user.password })
      .expect(400);
    expect(code(reuse)).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);

    const newPassword = 'Nouveau-Depart-Atlas-2026!';
    await new Browser(app)
      .send('post', `${AUTH}/password-reset/accept`, { tenant, token, password: newPassword })
      .expect(200);
    await new Browser(app)
      .send('post', `${AUTH}/password-reset/accept`, {
        tenant,
        token,
        password: 'Autre-Essai-Atlas-2026!',
      })
      .expect(400);

    await session.send('get', '/api/v1/account/me').expect(401); // sessions fermées
    await new Browser(app)
      .send('post', `${AUTH}/login`, { tenant: slug, email: user.email, password: user.password })
      .expect(401);
    const login = await new Browser(app)
      .send('post', `${AUTH}/login`, { tenant: slug, email: user.email, password: newPassword })
      .expect(200);
    expect(login.body.step).toBe('MFA_VERIFY'); // la double authentification n'est pas contournée
  });

  it('refuse le lien pour soi-même, pour un compte non actif, et révoque le lien précédent', async () => {
    const { slug, browser } = await tenantWithAdmin(app, superadmin);
    const selfId = (await browser.send('get', '/api/v1/account/me').expect(200)).body.id as string;
    const self = await browser
      .send('post', `/api/v1/iam/users/${selfId}/password-reset`)
      .expect(403);
    expect(code(self)).toBe(ErrorCode.SOD_VIOLATION);

    const invited = await browser
      .send('post', '/api/v1/iam/users', {
        email: `pending@${slug}.test`,
        displayName: 'En attente',
      })
      .expect(201);
    const notActive = await browser
      .send('post', `/api/v1/iam/users/${invited.body.userId}/password-reset`)
      .expect(422);
    expect(code(notActive)).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    const user = await inviteAndActivate(app, browser, slug);
    const first = await browser
      .send('post', `/api/v1/iam/users/${user.userId}/password-reset`)
      .expect(200);
    await browser.send('post', `/api/v1/iam/users/${user.userId}/password-reset`).expect(200);
    const old = parseInvitation(first.body.invitationUrl);
    await new Browser(app).send('post', `${AUTH}/password-reset/lookup`, old).expect(400);

    // Le lien n'altère pas l'état d'invitation affiché pour l'utilisateur
    const detail = await browser.send('get', `/api/v1/iam/users/${user.userId}`).expect(200);
    expect(detail.body.invitation.state).toBe('ACCEPTED');
  });
});
