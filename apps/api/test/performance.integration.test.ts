/**
 * Objectifs de temps de réponse (ADR-080), vérifiés en CI sur un client de 200 personnes :
 * chaque mesure enchaîne des requêtes concurrentes et compare le 95e centile à son objectif.
 * Objectifs volontairement tenables sur une machine de CI ; la charge réelle se mesure avec
 * k6 sur la pile complète (infra/perf).
 */
import 'reflect-metadata';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANALYTICS_TABS, REPORT_DATASETS, REPORT_DATASET_DEFINITIONS } from '@ghr/contracts';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { countQueries, installQueryCounter } from './query-counter.js';
import { addDays, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

/** Objectifs (millisecondes, 95e centile) */
export const SLO_P95_MS = {
  employeesList: 400,
  employeeDetail: 300,
  reportPreview: 800,
  analyticsModule: 2500,
} as const;

/**
 * Budget d'allers-retours SQL par appel (ADR-082), tous modules actifs. Avec une base distante,
 * chaque requête coûte la latence du réseau : mesuré le 25/11/2026 (avant → après) — vue
 * d'ensemble 124 → 41, onglets 24-47 → 13-18, aperçus de rapport 26-30 → 11-13.
 */
export const QUERY_BUDGET = {
  analyticsOverview: 48,
  analyticsTab: 21,
  reportPreview: 15,
} as const;

const ALL_MODULES = [
  'contract',
  'leave',
  'payroll',
  'time',
  'training',
  'skill',
  'performance',
  'talent',
  'recruitment',
];

const PEOPLE = 200;
let app: NestExpressApplication;
let browser: Browser;
let employeeIds: string[] = [];
const platform = platformDb();
const results: Record<string, { p50: number; p95: number; max: number; n: number }> = {};

const month = (offset: number) => addDays(offset * 30).slice(0, 7);

async function measure(
  name: keyof typeof SLO_P95_MS,
  request: (i: number) => Promise<{ status: number }>,
  total = 40,
  concurrency = 4,
) {
  // Échauffement (caches, plans de requête)
  for (let i = 0; i < 3; i++) await request(i);
  const durations: number[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const i = next++;
        const start = performance.now();
        const res = await request(i);
        durations.push(performance.now() - start);
        expect(res.status).toBe(200);
      }
    }),
  );
  durations.sort((a, b) => a - b);
  const at = (q: number) =>
    Math.round(durations[Math.min(durations.length - 1, Math.floor(q * durations.length))]!);
  results[name] = {
    p50: at(0.5),
    p95: at(0.95),
    max: Math.round(durations.at(-1)!),
    n: durations.length,
  };
  return results[name]!;
}

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  const superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  const t = await tenantWithAdmin(app, superadmin, { modules: ALL_MODULES });
  browser = t.browser;
  const company = (
    await browser
      .send('post', '/api/v1/organization/companies', {
        code: 'PERF',
        legalName: 'Performance SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: addDays(-2000),
      })
      .expect(201)
  ).body.id as string;
  const ids: string[] = [];
  for (let batch = 0; batch < PEOPLE / 10; batch++) {
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, k) =>
        browser
          .send('post', '/api/v1/employees', {
            firstName: `Prénom${batch * 10 + k}`,
            lastName: `Charge${batch}`,
            companyId: company,
            hireDate: addDays(-1500 + batch * 30),
            gender: k % 2 ? 'FEMALE' : 'MALE',
            birthDate: `19${70 + (k % 30)}-0${1 + (k % 9)}-15`,
          })
          .expect(201),
      ),
    );
    ids.push(...created.map((r) => r.body.id as string));
  }
  employeeIds = ids;
}, 300_000);

afterAll(async () => {
  const out = resolve(import.meta.dirname, '../test-results');
  mkdirSync(out, { recursive: true });
  writeFileSync(
    resolve(out, 'performance.json'),
    `${JSON.stringify({ date: new Date().toISOString(), people: PEOPLE, slo: SLO_P95_MS, results }, null, 2)}\n`,
  );
  console.table(results);
  await app.close();
  await platform.$disconnect();
});

describe('Objectifs de temps de réponse (95e centile)', () => {
  it(`liste des collaborateurs (50 par page) < ${SLO_P95_MS.employeesList} ms`, async () => {
    const r = await measure('employeesList', (i) =>
      browser.send('get', `/api/v1/employees?limit=50${i % 2 ? '&q=Charge1' : ''}`),
    );
    expect(r.p95).toBeLessThan(SLO_P95_MS.employeesList);
  });

  it(`fiche d'un collaborateur < ${SLO_P95_MS.employeeDetail} ms`, async () => {
    const r = await measure('employeeDetail', (i) =>
      browser.send('get', `/api/v1/employees/${employeeIds[i % employeeIds.length]}`),
    );
    expect(r.p95).toBeLessThan(SLO_P95_MS.employeeDetail);
  });

  it(`aperçu d'un rapport (synthèse sur 200 personnes) < ${SLO_P95_MS.reportPreview} ms`, async () => {
    const r = await measure(
      'reportPreview',
      () =>
        browser.send('post', '/api/v1/reports/preview', {
          definition: {
            dataset: 'EMPLOYEES',
            mode: 'SUMMARY',
            groupBy: ['GENDER'],
            measures: [{ field: '*', fn: 'COUNT' }],
          },
        }),
      20,
      2,
    );
    expect(r.p95).toBeLessThan(SLO_P95_MS.reportPreview);
  });

  it(`onglet « Effectifs » du tableau de bord sur 12 mois < ${SLO_P95_MS.analyticsModule} ms`, async () => {
    const r = await measure(
      'analyticsModule',
      () =>
        browser.send('post', '/api/v1/analytics/module', {
          tab: 'PEOPLE',
          range: { from: month(-11), to: month(0) },
        }),
      12,
      2,
    );
    expect(r.p95).toBeLessThan(SLO_P95_MS.analyticsModule);
  });
});

describe('Budget d’allers-retours SQL par appel (ADR-082)', () => {
  const range = () => ({ from: month(-11), to: month(0) });
  let uninstall: () => void = () => undefined;
  beforeAll(() => {
    uninstall = installQueryCounter();
  });
  afterAll(() => uninstall());

  /** Appel isolé (aucun autre en cours) : le compteur ne mesure que lui */
  const budget = async (call: () => ReturnType<Browser['send']>, max: number) => {
    await call(); // échauffement (caches applicatifs)
    const { result, queries } = await countQueries(() => call());
    expect(result.status).toBe(200);
    expect(queries).toBeGreaterThan(0); // compteur bien branché
    expect(queries).toBeLessThanOrEqual(max);
    return queries;
  };

  it(`vue d'ensemble du tableau de bord ≤ ${QUERY_BUDGET.analyticsOverview} requêtes`, async () => {
    await budget(
      () => browser.send('post', '/api/v1/analytics/query', { range: range(), locale: 'fr' }),
      QUERY_BUDGET.analyticsOverview,
    );
  });

  it(`chaque onglet du tableau de bord ≤ ${QUERY_BUDGET.analyticsTab} requêtes`, async () => {
    for (const tab of ANALYTICS_TABS)
      await budget(
        () =>
          browser.send('post', '/api/v1/analytics/module', { tab, range: range(), locale: 'fr' }),
        QUERY_BUDGET.analyticsTab,
      );
  });

  it(`aperçu d'un rapport (chaque source) ≤ ${QUERY_BUDGET.reportPreview} requêtes`, async () => {
    for (const dataset of REPORT_DATASETS)
      await budget(
        () =>
          browser.send('post', '/api/v1/reports/preview', {
            definition: {
              dataset,
              mode: 'LIST',
              columns: Object.keys(REPORT_DATASET_DEFINITIONS[dataset].fields).slice(0, 12),
            },
          }),
        QUERY_BUDGET.reportPreview,
      );
  });
});
