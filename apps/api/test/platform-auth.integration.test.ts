/**
 * Authentification de l'espace SuperAdmin — chaîne HTTP complète, base de test réelle.
 * docs/07-strategie-securite.md §3, docs/05 §6 (PERM-*)
 */
import 'reflect-metadata';
import { ErrorCode, PLATFORM_COOKIES } from '@ghr/contracts';
import type { PrismaClient } from '@ghr/database';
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
  signIn,
  unique,
} from './platform-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let db: PrismaClient;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  db = platformDb();
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

const LOGIN = '/api/v1/platform/auth/login';

describe('Première connexion : MFA obligatoire puis changement du mot de passe', () => {
  it('impose l’enrôlement MFA, refuse un mauvais code, puis exige un mot de passe robuste', async () => {
    const account = await createPlatformAccount(db);
    const browser = new Browser(app);

    const login = await browser
      .send('post', LOGIN, { email: account.email, password: account.password })
      .expect(200);
    expect(login.body.step).toBe('MFA_SETUP');
    expect(login.headers['set-cookie']).toBeUndefined(); // aucune session avant la fin du parcours

    const setup = await browser
      .send('post', '/api/v1/platform/auth/mfa/setup', {
        challengeToken: login.body.challengeToken,
      })
      .expect(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.otpauthUri).toContain('otpauth://totp/');

    // Le secret est chiffré en base, jamais stocké en clair
    const stored = await db.platformUser.findUniqueOrThrow({ where: { email: account.email } });
    expect(stored.mfaSecretEnc).toMatch(/^v1\./);
    expect(stored.mfaSecretEnc).not.toContain(setup.body.secret);

    const wrong = await browser
      .send('post', '/api/v1/platform/auth/mfa/activate', {
        challengeToken: login.body.challengeToken,
        code: '000000',
      })
      .expect(401);
    expect(JSON.parse(wrong.text).code).toBe(ErrorCode.INVALID_MFA_CODE);

    const auth = new Authenticator(setup.body.secret);
    const activate = await browser
      .send('post', '/api/v1/platform/auth/mfa/activate', {
        challengeToken: login.body.challengeToken,
        code: auth.next(),
      })
      .expect(200);
    expect(activate.body.step).toBe('PASSWORD_CHANGE');
    expect(activate.body.recoveryCodes).toHaveLength(10);

    // Trop court pour le contrat (< 12) → validation de forme
    const short = await browser
      .send('post', '/api/v1/platform/auth/password', {
        challengeToken: activate.body.challengeToken,
        newPassword: 'Short-pw-1',
      })
      .expect(400);
    expect(JSON.parse(short.text).code).toBe(ErrorCode.VALIDATION_FAILED);

    // 13 caractères : admis par le contrat, refusé par la politique plateforme (≥ 14)
    const tooShortForPlatform = await browser
      .send('post', '/api/v1/platform/auth/password', {
        challengeToken: activate.body.challengeToken,
        newPassword: 'Vague-Atlas-7',
      })
      .expect(400);
    expect(JSON.parse(tooShortForPlatform.text).code).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);

    const containsName = await browser
      .send('post', '/api/v1/platform/auth/password', {
        challengeToken: activate.body.challengeToken,
        newPassword: `${account.email.split('@')[0]}-2026!`,
      })
      .expect(400);
    expect(JSON.parse(containsName.text).code).toBe(ErrorCode.PASSWORD_POLICY_VIOLATION);

    const done = await browser
      .send('post', '/api/v1/platform/auth/password', {
        challengeToken: activate.body.challengeToken,
        newPassword: STRONG_PASSWORD,
      })
      .expect(200);
    expect(done.body.step).toBe('DONE');
    expect(done.body.user).toMatchObject({
      email: account.email,
      role: 'SUPERADMIN',
      mfaEnabled: true,
    });

    // Cookies : httpOnly, SameSite=Strict, Secure, chemins restreints
    const cookies = parseSetCookies(done.headers);
    const access = cookies.get(PLATFORM_COOKIES.access)!;
    const refresh = cookies.get(PLATFORM_COOKIES.refresh)!;
    const csrf = cookies.get(PLATFORM_COOKIES.csrf)!;
    expect(access.attributes).toEqual(
      expect.arrayContaining(['Path=/api', 'HttpOnly', 'Secure', 'SameSite=Strict']),
    );
    expect(refresh.attributes).toEqual(
      expect.arrayContaining([
        'Path=/api/v1/platform/auth',
        'HttpOnly',
        'Secure',
        'SameSite=Strict',
      ]),
    );
    expect(csrf.attributes).not.toContain('HttpOnly');

    const me = await browser.send('get', '/api/v1/platform/auth/me').expect(200);
    expect(me.body.email).toBe(account.email);
  });
});

describe('Enrôlement MFA : secret stable (régression « code Google Authenticator refusé »)', () => {
  it('renvoie le même secret pour des appels concurrents (double exécution des effets React)', async () => {
    const account = await createPlatformAccount(db);
    const browser = new Browser(app);
    const login = await browser
      .send('post', LOGIN, { email: account.email, password: account.password })
      .expect(200);
    const [a, b] = await Promise.all([
      browser
        .send('post', '/api/v1/platform/auth/mfa/setup', {
          challengeToken: login.body.challengeToken,
        })
        .expect(200),
      browser
        .send('post', '/api/v1/platform/auth/mfa/setup', {
          challengeToken: login.body.challengeToken,
        })
        .expect(200),
    ]);
    expect(a.body.secret).toBe(b.body.secret);
    // Le secret affiché est bien celui qui est enregistré : le code de l'application est accepté
    await browser
      .send('post', '/api/v1/platform/auth/mfa/activate', {
        challengeToken: login.body.challengeToken,
        code: new Authenticator(b.body.secret).next(),
      })
      .expect(200);
  });

  it('conserve le secret déjà scanné si l’utilisateur recommence la connexion avant d’activer', async () => {
    const account = await createPlatformAccount(db);
    const browser = new Browser(app);
    const first = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    const scanned = await browser.send('post', '/api/v1/platform/auth/mfa/setup', {
      challengeToken: first.body.challengeToken,
    });
    const second = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    const again = await browser.send('post', '/api/v1/platform/auth/mfa/setup', {
      challengeToken: second.body.challengeToken,
    });
    expect(again.body.secret).toBe(scanned.body.secret);
    await browser
      .send('post', '/api/v1/platform/auth/mfa/activate', {
        challengeToken: second.body.challengeToken,
        code: new Authenticator(scanned.body.secret).next(),
      })
      .expect(200);
  });
});

describe('Protection des identifiants', () => {
  it('répond de façon identique pour un compte inconnu et un mauvais mot de passe', async () => {
    const account = await createPlatformAccount(db);
    const unknown = await request(app.getHttpServer())
      .post(LOGIN)
      .send({ email: 'nobody@platform.test', password: 'whatever-123' })
      .expect(401);
    const wrong = await request(app.getHttpServer())
      .post(LOGIN)
      .send({ email: account.email, password: 'wrong-password-1' })
      .expect(401);
    const strip = (t: string) => {
      const { requestId: _r, ...rest } = JSON.parse(t) as Record<string, unknown>;
      return rest;
    };
    expect(strip(unknown.text)).toEqual(strip(wrong.text));
    expect(JSON.parse(wrong.text).code).toBe(ErrorCode.INVALID_CREDENTIALS);
  });

  it('verrouille le compte après 5 échecs, même avec le bon mot de passe ensuite', async () => {
    const account = await createPlatformAccount(db);
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post(LOGIN)
        .send({ email: account.email, password: `bad-password-${i}` })
        .expect(401);
    }
    await request(app.getHttpServer())
      .post(LOGIN)
      .send({ email: account.email, password: account.password })
      .expect(401);
    const user = await db.platformUser.findUniqueOrThrow({ where: { email: account.email } });
    expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    const audit = await db.platformAuditLog.findFirst({
      where: { actorEmail: account.email, action: 'platform.auth.account_locked' },
    });
    expect(audit).not.toBeNull();
  });

  it('applique la limite de débit dédiée aux routes d’authentification', async () => {
    const strict = await createApp(testConfig({ AUTH_RATE_LIMIT_MAX: '3' }));
    await strict.init();
    try {
      const agent = request(strict.getHttpServer());
      for (let i = 0; i < 3; i++)
        await agent
          .post(LOGIN)
          .send({ email: 'x@platform.test', password: 'whatever-1234' })
          .expect(401);
      const res = await agent
        .post(LOGIN)
        .send({ email: 'x@platform.test', password: 'whatever-1234' })
        .expect(429);
      expect(JSON.parse(res.text).code).toBe(ErrorCode.RATE_LIMITED);
    } finally {
      await strict.close();
    }
  });
});

describe('Second facteur', () => {
  it('n’accepte un jeton d’étape qu’une seule fois', async () => {
    const browser = new Browser(app);
    const account = await enrollAndSignIn(browser, await createPlatformAccount(db));
    const login = await browser
      .send('post', LOGIN, { email: account.email, password: account.password })
      .expect(200);
    await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: login.body.challengeToken,
        code: account.authenticator!.next(),
      })
      .expect(200);
    const replay = await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: login.body.challengeToken,
        code: account.authenticator!.next(),
      })
      .expect(401);
    expect(JSON.parse(replay.text).code).toBe(ErrorCode.CHALLENGE_EXPIRED);
  });

  it('refuse le rejeu d’un code TOTP déjà utilisé', async () => {
    const browser = new Browser(app);
    const account = await enrollAndSignIn(browser, await createPlatformAccount(db));
    const code = account.authenticator!.next();
    const first = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: first.body.challengeToken,
        code,
      })
      .expect(200);
    const second = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    const replay = await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: second.body.challengeToken,
        code,
      })
      .expect(401);
    expect(JSON.parse(replay.text).code).toBe(ErrorCode.INVALID_MFA_CODE);
  });

  it('accepte chaque code de secours une seule fois', async () => {
    const browser = new Browser(app);
    const account = await enrollAndSignIn(browser, await createPlatformAccount(db));
    const recoveryCode = account.recoveryCodes![0]!;
    const first = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: first.body.challengeToken,
        recoveryCode,
      })
      .expect(200);
    const second = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: second.body.challengeToken,
        recoveryCode,
      })
      .expect(401);
  });

  it('invalide le défi après 5 codes erronés', async () => {
    const browser = new Browser(app);
    const account = await enrollAndSignIn(browser, await createPlatformAccount(db));
    const login = await browser.send('post', LOGIN, {
      email: account.email,
      password: account.password,
    });
    for (let i = 0; i < 5; i++) {
      await browser
        .send('post', '/api/v1/platform/auth/mfa/verify', {
          challengeToken: login.body.challengeToken,
          code: '000000',
        })
        .expect(401);
    }
    const res = await browser
      .send('post', '/api/v1/platform/auth/mfa/verify', {
        challengeToken: login.body.challengeToken,
        code: account.authenticator!.next(),
      })
      .expect(401);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.CHALLENGE_EXPIRED);
  });
});

describe('Session : rotation, réutilisation, déconnexion', () => {
  it('renouvelle les jetons et révoque la session si un jeton de rafraîchissement est rejoué', async () => {
    const browser = new Browser(app);
    await enrollAndSignIn(browser, await createPlatformAccount(db));
    const stolenRefresh = browser.jar.get(PLATFORM_COOKIES.refresh)!;

    await browser.send('post', '/api/v1/platform/auth/refresh').expect(204);
    expect(browser.jar.get(PLATFORM_COOKIES.refresh)).not.toBe(stolenRefresh);
    await browser.send('get', '/api/v1/platform/auth/me').expect(200);

    // L'attaquant rejoue l'ancien jeton : la session entière est révoquée
    const attacker = await request(app.getHttpServer())
      .post('/api/v1/platform/auth/refresh')
      .set('Cookie', `${PLATFORM_COOKIES.refresh}=${encodeURIComponent(stolenRefresh)}`)
      .expect(401);
    expect(JSON.parse(attacker.text).code).toBe(ErrorCode.SESSION_EXPIRED);
    const me = await browser.send('get', '/api/v1/platform/auth/me').expect(401);
    expect(JSON.parse(me.text).code).toBe(ErrorCode.SESSION_EXPIRED);
    expect(
      await db.platformAuditLog.count({ where: { action: 'platform.auth.refresh_token_reuse' } }),
    ).toBeGreaterThan(0);
  });

  it('révoque immédiatement la session à la déconnexion', async () => {
    const browser = new Browser(app);
    await enrollAndSignIn(browser, await createPlatformAccount(db));
    const access = browser.jar.get(PLATFORM_COOKIES.access)!;
    await browser.send('post', '/api/v1/platform/auth/logout').expect(204);
    expect(browser.jar.has(PLATFORM_COOKIES.access)).toBe(false);
    // Le jeton d'accès, bien que non expiré, n'est plus accepté
    await request(app.getHttpServer())
      .get('/api/v1/platform/auth/me')
      .set('Cookie', `${PLATFORM_COOKIES.access}=${access}`)
      .expect(401);
  });
});

describe('Contrôle d’accès', () => {
  it('refuse toute route plateforme sans session (401)', async () => {
    await request(app.getHttpServer()).get('/api/v1/platform/clients').expect(401);
    await request(app.getHttpServer()).get('/api/v1/platform/dashboard').expect(401);
  });

  it('refuse un jeton forgé ou altéré', async () => {
    const browser = new Browser(app);
    await enrollAndSignIn(browser, await createPlatformAccount(db));
    const [header, payload, signature] = browser.jar.get(PLATFORM_COOKIES.access)!.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload!, 'base64url').toString()),
        role: 'SUPERADMIN',
        sub: '0195f2a0-0000-7000-8000-000000000999',
      }),
    ).toString('base64url');
    await request(app.getHttpServer())
      .get('/api/v1/platform/auth/me')
      .set('Cookie', `${PLATFORM_COOKIES.access}=${header}.${forgedPayload}.${signature}`)
      .expect(401);
  });

  it('exige le jeton anti-CSRF lié à la session pour toute écriture', async () => {
    const browser = new Browser(app);
    await enrollAndSignIn(browser, await createPlatformAccount(db));
    const client = { name: unique('Client CSRF'), legalName: 'CSRF SA', countryCode: 'MA' };

    const missing = await browser
      .send('post', '/api/v1/platform/clients', client, { csrf: false })
      .expect(403);
    expect(JSON.parse(missing.text).code).toBe(ErrorCode.CSRF_TOKEN_INVALID);

    // Le jeton CSRF d'une autre session n'est pas accepté
    const other = new Browser(app);
    await enrollAndSignIn(other, await createPlatformAccount(db));
    const res = await request(app.getHttpServer())
      .post('/api/v1/platform/clients')
      .set('Cookie', `${PLATFORM_COOKIES.access}=${browser.jar.get(PLATFORM_COOKIES.access)}`)
      .set('x-csrf-token', other.jar.get(PLATFORM_COOKIES.csrf)!)
      .send(client)
      .expect(403);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.CSRF_TOKEN_INVALID);

    await browser.send('post', '/api/v1/platform/clients', client).expect(201);
  });

  it('limite le rôle SUPPORT à la lecture', async () => {
    const browser = new Browser(app);
    await enrollAndSignIn(browser, await createPlatformAccount(db, 'SUPPORT'));
    await browser.send('get', '/api/v1/platform/clients').expect(200);
    await browser.send('get', '/api/v1/platform/audit-logs').expect(200);
    const res = await browser
      .send('post', '/api/v1/platform/clients', { name: 'X', legalName: 'X SA', countryCode: 'MA' })
      .expect(403);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.FORBIDDEN);
  });

  it('ne laisse jamais fuiter le hash du mot de passe ni le secret MFA', async () => {
    const browser = new Browser(app);
    const account = await enrollAndSignIn(browser, await createPlatformAccount(db));
    const me = await browser.send('get', '/api/v1/platform/auth/me');
    expect(me.text).not.toMatch(/argon2|passwordHash|mfaSecret/);
    const audit = await browser.send('get', `/api/v1/platform/audit-logs?limit=100`);
    expect(audit.text).not.toContain(account.password);
    expect(audit.text).not.toMatch(/argon2id/);
  });

  it('gère des sessions simultanées indépendantes pour un même compte', async () => {
    const account = await createPlatformAccount(db);
    const first = new Browser(app);
    const enrolled = await enrollAndSignIn(first, account);
    const second = new Browser(app);
    await signIn(second, enrolled);
    await second.send('get', '/api/v1/platform/auth/me').expect(200);
    await first.send('get', '/api/v1/platform/auth/me').expect(200);
  });
});
