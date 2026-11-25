/**
 * Rotation de la clé maître (ADR-080, audit GHR-01) : les données chiffrées sous l'ancienne
 * clé restent lisibles pendant la transition, puis le rechiffrement les place sous la nouvelle
 * clé — l'API redémarrée avec la SEULE nouvelle clé lit tout (TOTP, données C3). Le test
 * revient ensuite à la clé d'origine (base de test partagée par les autres suites).
 */
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { decodeMasterKey } from '../src/core/security/crypto.js';
import { rotateMasterKey } from '../src/core/security/master-key-rotation.js';
import {
  Browser,
  createPlatformAccount,
  enrollAndSignIn,
  platformDb,
  signIn,
} from './platform-helpers.js';
import { addDays, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const platform = platformDb();
const urls = {
  ownerUrl: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  platformUrl: process.env['TEST_PLATFORM_DATABASE_URL'] ?? '',
};
const original = testConfig().PLATFORM_ENCRYPTION_KEY;
const next = randomBytes(32).toString('base64');
const opened: NestExpressApplication[] = [];

async function app(overrides: Record<string, string> = {}) {
  const a = await createApp(testConfig(overrides));
  await a.init();
  opened.push(a);
  return a;
}

beforeAll(() => {
  expect(urls.ownerUrl && urls.platformUrl).toBeTruthy();
});

afterAll(async () => {
  // Retour à la clé d'origine, quoi qu'il arrive (suites suivantes)
  await rotateMasterKey({
    ...urls,
    current: decodeMasterKey(original),
    previous: [decodeMasterKey(next)],
    check: false,
  });
  await Promise.all(opened.map((a) => a.close()));
  await platform.$disconnect();
});

describe('Rotation de la clé maître', () => {
  it('rechiffre sous la nouvelle clé, sans perte ; idempotent ; contrôle final vide', async () => {
    // Données créées sous la clé d'origine : SuperAdmin (TOTP), client, salaire (C3)
    const before = await app();
    const superadmin = new Browser(before);
    const account = await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
    const t = await tenantWithAdmin(before, superadmin, {
      modules: ['leave', 'contract', 'payroll'],
    });
    const company = (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code: 'MA01',
          legalName: 'Rotation SA',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: addDays(-400),
        })
        .expect(201)
    ).body.id as string;
    const hired = await t.browser
      .send('post', '/api/v1/employees', {
        firstName: 'Rania',
        lastName: 'Clé',
        companyId: company,
        hireDate: addDays(-300),
      })
      .expect(201);
    const employmentId = hired.body.employments[0].id as string;
    await t.browser
      .send('post', `/api/v1/payroll/employments/${employmentId}/pay-profiles`, {
        validFrom: addDays(-300),
        baseSalary: '7777.77',
        dependents: 1,
        pensionRate: '0',
      })
      .expect(201);

    // Nouvelle clé : l'ancienne reste « précédente » ; tout ce qui existait est à rechiffrer
    const keys = {
      current: decodeMasterKey(next),
      previous: [decodeMasterKey(original)],
    };
    const pending = await rotateMasterKey({ ...urls, ...keys, check: true });
    expect(pending.dataKeys).toBeGreaterThan(0);
    expect(pending.platformTotp).toBeGreaterThan(0);
    const done = await rotateMasterKey({ ...urls, ...keys, check: false });
    expect(done).toEqual(pending);
    // Idempotent : plus rien sous l'ancienne clé
    expect(Object.values(await rotateMasterKey({ ...urls, ...keys, check: true }))).toEqual([
      0, 0, 0, 0, 0,
    ]);

    // API avec la SEULE nouvelle clé : connexion MFA du SuperAdmin et salaire déchiffré
    const after = await app({ PLATFORM_ENCRYPTION_KEY: next });
    expect((await signIn(new Browser(after), account)).status).toBe(200);
    const tenantAdmin = new Browser(after);
    await tenantSignIn(tenantAdmin, t.admin);
    const profiles = (
      await tenantAdmin
        .send('get', `/api/v1/payroll/employments/${employmentId}/pay-profiles`)
        .expect(200)
    ).body as { baseSalary: string }[];
    expect(profiles.map((p) => p.baseSalary)).toEqual(['7777.77']);
  });
});
