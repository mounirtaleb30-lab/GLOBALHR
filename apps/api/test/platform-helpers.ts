import { CSRF_HEADER, PLATFORM_COOKIES, TENANT_COOKIES } from '@ghr/contracts';
import { createPrismaClient, type PrismaClient } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { hashPassword } from '../src/core/security/password.js';
import { base32Decode, hotp, timeStep } from '../src/core/security/totp.js';

export const STRONG_PASSWORD = 'Cèdre-Atlas-Horizon-2026!';

export const unique = (prefix: string) => `${prefix}-${uuidv7().slice(-10)}`;

export interface ParsedCookie {
  value: string;
  attributes: string[];
}

/** Lit les en-têtes Set-Cookie d'une réponse */
export function parseSetCookies(headers: Record<string, unknown>): Map<string, ParsedCookie> {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
  const map = new Map<string, ParsedCookie>();
  for (const line of list) {
    const [pair, ...attributes] = line.split(';').map((s) => s.trim());
    const index = pair!.indexOf('=');
    map.set(pair!.slice(0, index), {
      value: decodeURIComponent(pair!.slice(index + 1)),
      attributes,
    });
  }
  return map;
}

/**
 * Navigateur minimal : conserve les cookies (y compris Secure, la connexion de test étant
 * en HTTP) et renvoie le jeton anti-CSRF dans l'en-tête attendu, comme le fera le web.
 */
export class Browser {
  readonly jar = new Map<string, string>();

  constructor(private readonly app: NestExpressApplication) {}

  private cookieHeader(): string {
    return [...this.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  }

  absorb(res: request.Response): request.Response {
    for (const [name, cookie] of parseSetCookies(res.headers)) {
      const expired =
        cookie.attributes.some((a) => /^Expires=Thu, 01 Jan 1970/i.test(a)) || cookie.value === '';
      if (expired) this.jar.delete(name);
      else this.jar.set(name, cookie.value);
    }
    return res;
  }

  send(
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
    options: { csrf?: boolean } = {},
  ): Promise<request.Response> & { expect(status: number): Promise<request.Response> } {
    let req = request(this.app.getHttpServer())[method](path).set('Cookie', this.cookieHeader());
    // Le web renvoie le jeton anti-CSRF de l'espace visé (éditeur ou client)
    const csrf = this.jar.get(
      path.startsWith('/api/v1/platform/') ? PLATFORM_COOKIES.csrf : TENANT_COOKIES.csrf,
    );
    if (method !== 'get' && options.csrf !== false && csrf) req = req.set(CSRF_HEADER, csrf);
    const promise = Promise.resolve(body ? req.send(body) : req).then((res) => this.absorb(res));
    return this.expectable(method, path, promise);
  }

  /**
   * Requête à contenu BINAIRE : envoi d'un fichier (corps application/octet-stream) et/ou
   * réception d'un contenu binaire (`res.body` est alors un Buffer)
   */
  binary(
    method: 'get' | 'post' | 'put',
    path: string,
    content?: Buffer | string,
    headers: Record<string, string> = {},
  ): Promise<request.Response> & { expect(status: number): Promise<request.Response> } {
    let req = request(this.app.getHttpServer())[method](path).set('Cookie', this.cookieHeader());
    // Jeton anti-CSRF de l'espace visé, comme send()
    const csrf = this.jar.get(
      path.startsWith('/api/v1/platform/') ? PLATFORM_COOKIES.csrf : TENANT_COOKIES.csrf,
    );
    if (method !== 'get' && csrf) req = req.set(CSRF_HEADER, csrf);
    for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
    req = req.buffer(true).parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
    // Type explicite (ex. JSON) conservé ; sinon : fichier brut
    const typed = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
    const sent = content
      ? (typed ? req : req.set('Content-Type', 'application/octet-stream')).send(content)
      : req;
    return this.expectable(
      method,
      path,
      Promise.resolve(sent).then((res) => this.absorb(res)),
    );
  }

  private expectable(
    method: string,
    path: string,
    promise: Promise<request.Response>,
  ): Promise<request.Response> & { expect(status: number): Promise<request.Response> } {
    const text = (res: request.Response) =>
      Buffer.isBuffer(res.body) ? res.body.toString('utf8').slice(0, 500) : res.text;
    return Object.assign(promise, {
      expect: (status: number) =>
        promise.then((res) => {
          if (res.status !== status)
            throw new Error(
              `${method.toUpperCase()} ${path}: expected ${status}, got ${res.status} — ${text(res)}`,
            );
          return res;
        }),
    });
  }
}

/** Code TOTP valide strictement postérieur au dernier pas utilisé (anti-rejeu) */
export class Authenticator {
  private lastStep: number | null = null;

  constructor(readonly secret: string) {}

  next(): string {
    const current = timeStep(Date.now());
    const step = Math.max(current - 1, (this.lastStep ?? current - 2) + 1);
    if (step > current + 1) throw new Error('No fresh TOTP step available: wait 30 s');
    this.lastStep = step;
    return hotp(base32Decode(this.secret), step);
  }
}

export interface TestAccount {
  email: string;
  password: string;
  authenticator?: Authenticator;
  recoveryCodes?: string[];
}

export function platformDb(): PrismaClient {
  return createPrismaClient({
    connectionString: process.env['TEST_PLATFORM_DATABASE_URL'] ?? '',
    poolMax: 2,
  });
}

/** Crée un compte plateforme (mot de passe à changer, MFA non activée) */
export async function createPlatformAccount(
  db: PrismaClient,
  role: 'SUPERADMIN' | 'SUPPORT' = 'SUPERADMIN',
): Promise<TestAccount> {
  const email = `${unique(role.toLowerCase())}@platform.test`;
  const password = 'Temporary-Password-0001';
  await db.platformUser.create({
    data: {
      email,
      displayName: `Test ${role}`,
      role,
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
    },
  });
  return { email, password };
}

/**
 * Premier parcours complet : identifiants → enrôlement MFA → nouveau mot de passe → session.
 * Le navigateur sort connecté.
 */
export async function enrollAndSignIn(
  browser: Browser,
  account: TestAccount,
): Promise<TestAccount> {
  const login = await browser.send('post', '/api/v1/platform/auth/login', {
    email: account.email,
    password: account.password,
  });
  if (login.body.step !== 'MFA_SETUP')
    throw new Error(`Unexpected step ${JSON.stringify(login.body)}`);
  const setup = await browser.send('post', '/api/v1/platform/auth/mfa/setup', {
    challengeToken: login.body.challengeToken,
  });
  const authenticator = new Authenticator(setup.body.secret);
  const activate = await browser.send('post', '/api/v1/platform/auth/mfa/activate', {
    challengeToken: login.body.challengeToken,
    code: authenticator.next(),
  });
  const done = await browser.send('post', '/api/v1/platform/auth/password', {
    challengeToken: activate.body.challengeToken,
    newPassword: STRONG_PASSWORD,
  });
  if (done.body.step !== 'DONE') throw new Error(`Sign-in failed: ${done.text}`);
  return {
    email: account.email,
    password: STRONG_PASSWORD,
    authenticator,
    recoveryCodes: activate.body.recoveryCodes,
  };
}

/** Connexion d'un compte déjà enrôlé (identifiants + TOTP) */
export async function signIn(browser: Browser, account: TestAccount): Promise<request.Response> {
  const login = await browser.send('post', '/api/v1/platform/auth/login', {
    email: account.email,
    password: account.password,
  });
  if (login.body.step !== 'MFA_VERIFY') throw new Error(`Unexpected step ${login.text}`);
  return browser.send('post', '/api/v1/platform/auth/mfa/verify', {
    challengeToken: login.body.challengeToken,
    code: account.authenticator!.next(),
  });
}
