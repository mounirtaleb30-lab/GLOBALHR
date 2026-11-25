/**
 * Limites de débit (ADR-080, audit GHR-06) : limite PAR CLIENT après authentification (un
 * client très actif ne bloque pas les autres) ; avec Redis, la limite est PARTAGÉE par toutes
 * les instances de l'API (deux applications, un seul compteur).
 */
import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const platform = platformDb();
const opened: NestExpressApplication[] = [];
const redisUrl = process.env['TEST_REDIS_URL'] ?? '';

async function app(overrides: Record<string, string>) {
  const a = await createApp(testConfig(overrides));
  await a.init();
  opened.push(a);
  return a;
}

/** Requêtes authentifiées jusqu'au refus : nombre de réponses 200 avant le 429 */
async function untilLimited(browser: Browser, max = 40): Promise<number> {
  for (let i = 0; i < max; i++) {
    const res = await browser.send('get', '/api/v1/iam/users');
    if (res.status === 429) {
      expect(JSON.parse(res.text).code).toBe('RATE_LIMITED');
      return i;
    }
    expect(res.status).toBe(200);
  }
  throw new Error('never rate limited');
}

let superadmin: Browser;
beforeAll(async () => {
  const base = await app({});
  superadmin = new Browser(base);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await Promise.all(opened.map((a) => a.close()));
  await platform.$disconnect();
});

describe('Limite par client', () => {
  it('bloque le client au-delà de sa limite, sans gêner un autre client', async () => {
    const limited = await app({ TENANT_RATE_LIMIT_MAX: '12', RATE_LIMIT_MAX: '10000' });
    const provisioner = new Browser(limited);
    await enrollAndSignIn(provisioner, await createPlatformAccount(platform));
    const busy = await tenantWithAdmin(limited, provisioner);
    const calm = await tenantWithAdmin(limited, provisioner);
    const allowed = await untilLimited(busy.browser);
    expect(allowed).toBeLessThanOrEqual(12);
    await calm.browser.send('get', '/api/v1/iam/users').expect(200);
  });

  it.runIf(redisUrl)('Redis : une seule limite pour toutes les instances', async () => {
    const config = { TENANT_RATE_LIMIT_MAX: '10', RATE_LIMIT_MAX: '10000', REDIS_URL: redisUrl };
    const first = await app(config);
    const second = await app(config);
    const provisioner = new Browser(first);
    await enrollAndSignIn(provisioner, await createPlatformAccount(platform));
    const t = await tenantWithAdmin(first, provisioner);
    const other = new Browser(second);
    await tenantSignIn(other, t.admin);
    // Les requêtes alternent entre les deux instances : le total est compté ensemble
    let ok = 0;
    for (let i = 0; i < 30; i++) {
      const res = await (i % 2 === 0 ? t.browser : other).send('get', '/api/v1/iam/users');
      if (res.status === 429) break;
      ok++;
    }
    expect(ok).toBeLessThanOrEqual(10);
  });
});
