/**
 * Rapports personnalisés (ADR-078) : catalogue, modèles, liste / synthèse / tableau croisé,
 * filtres et périodes, partage avec un rôle et calcul avec les droits de chacun, données
 * sensibles, propriétaire seul pour modifier, envoi programmé (lien), export Excel, isolation.
 */
import 'reflect-metadata';
import { REPORT_TEMPLATES } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { ReportsRunner } from '../src/modules/reports/index.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const R = '/api/v1/reports';
const E = '/api/v1/employees';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
type Result = {
  columns: { field: string; fn: string | null }[];
  rows: (string | number | boolean | null)[][];
  sourceRows: number;
  totals: (number | null)[] | null;
  pivot: {
    rowKeys: unknown[];
    columnKeys: unknown[];
    cells: (number | null)[][];
    total: number;
  } | null;
  sensitivity: string;
};

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract'] });
  const company = async (code: string) =>
    (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code,
          legalName: `${code} SA`,
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: addDays(-900),
        })
        .expect(201)
    ).body.id as string;
  const ma = await company('MA01');
  const ma2 = await company('MA02');
  const hire = async (firstName: string, companyId: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Rapport',
        companyId,
        hireDate: addDays(-400),
        ...extra,
      })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const alice = await hire('Alice', ma, { gender: 'FEMALE', birthDate: '1980-03-01' });
  const bob = await hire('Bob', ma, {
    gender: 'MALE',
    assignment: { managerEmploymentId: alice.employmentId },
  });
  const chloe = await hire('Chloé', ma2, { gender: 'FEMALE' });
  return { t, ma, ma2, alice, bob, chloe };
}

let w: Awaited<ReturnType<typeof world>>;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
}, 240_000);

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

const create = async (b: Browser, name: string, definition: object, extra: object = {}) =>
  (await b.send('post', R, { name, definition, ...extra }).expect(201)).body as {
    id: string;
    sensitivity: string;
  };
const run = async (b: Browser, id: string) =>
  (await b.send('post', `${R}/${id}/run`).expect(200)).body as Result;

describe('Rapports — conception et calcul', () => {
  it('catalogue : sources et champs accessibles, dont les données personnelles', async () => {
    const c = (await w.t.browser.send('get', `${R}/catalog`).expect(200)).body as {
      datasets: { code: string; fields: { code: string }[] }[];
      canDesign: boolean;
    };
    expect(c.canDesign).toBe(true);
    const employees = c.datasets.find((d) => d.code === 'EMPLOYEES')!;
    expect(employees.fields.map((f) => f.code)).toEqual(
      expect.arrayContaining(['FULL_NAME', 'GENDER', 'NEXT_BIRTHDAY']),
    );
    // Module paie non activé : source absente
    expect(c.datasets.map((d) => d.code)).not.toContain('PAYROLL');
  });

  it('liste depuis un modèle, filtres, tri ; nom unique par propriétaire', async () => {
    const report = await create(w.t.browser, 'Liste du personnel', REPORT_TEMPLATES.STAFF_LIST, {
      templateCode: 'STAFF_LIST',
    });
    const r = await run(w.t.browser, report.id);
    expect(r.sourceRows).toBe(3);
    expect(r.columns.map((c) => c.field)).toContain('FULL_NAME');
    const names = r.rows.map((x) => x[1]);
    expect(names).toEqual(
      expect.arrayContaining(['Alice Rapport', 'Bob Rapport', 'Chloé Rapport']),
    );
    const filtered = await create(w.t.browser, 'Société MA02', {
      dataset: 'EMPLOYEES',
      columns: ['FULL_NAME', 'COMPANY'],
      filters: [{ field: 'COMPANY', op: 'CONTAINS', value: 'ma02' }],
    });
    expect((await run(w.t.browser, filtered.id)).rows).toEqual([['Chloé Rapport', 'MA02 SA']]);
    const dup = await w.t.browser
      .send('post', R, { name: 'liste du personnel', definition: REPORT_TEMPLATES.STAFF_LIST })
      .expect(409);
    expect(dup.body.errors[0].code).toBe('NAME_TAKEN');
  });

  it('synthèse avec totaux, tableau croisé, champ inconnu refusé', async () => {
    const summary = await create(w.t.browser, 'Effectif par société', {
      dataset: 'EMPLOYEES',
      mode: 'SUMMARY',
      groupBy: ['COMPANY'],
      measures: [
        { field: '*', fn: 'COUNT' },
        { field: 'FTE', fn: 'SUM' },
      ],
    });
    const s = await run(w.t.browser, summary.id);
    expect(s.rows).toEqual([
      ['MA01 SA', 2, 2],
      ['MA02 SA', 1, 1],
    ]);
    expect(s.totals).toEqual([3, 3]);
    const pivot = await create(w.t.browser, 'Société × genre', {
      dataset: 'EMPLOYEES',
      mode: 'PIVOT',
      pivot: { rows: 'COMPANY', columns: 'GENDER', measure: { field: '*', fn: 'COUNT' } },
    });
    expect(pivot.sensitivity).toBe('C2');
    const p = (await run(w.t.browser, pivot.id)).pivot!;
    expect(p.columnKeys).toEqual(['FEMALE', 'MALE']);
    expect(p.cells).toEqual([
      [1, 1],
      [1, null],
    ]);
    expect(p.total).toBe(3);
    const bad = await w.t.browser
      .send('post', `${R}/preview`, {
        definition: { dataset: 'EMPLOYEES', columns: ['SALARY'] },
      })
      .expect(422);
    expect(bad.body.errors[0].code).toBe('INVALID_DEFINITION');
  });
});

describe('Rapports — partage et droits', () => {
  it('partagé avec un rôle : calculé avec le périmètre de chacun ; propriétaire seul pour modifier', async () => {
    const role = await createRole(w.t.browser, ['report.shared:read', 'employee.record:read']);
    const account = await inviteAndActivate(app, w.t.browser, w.t.slug);
    await w.t.browser.send('patch', `${E}/${w.alice.id}`, { userId: account.userId }).expect(200);
    await assign(w.t.browser, account.userId, role.id, [{ type: 'MANAGED_DIRECT' }]);
    const manager = new Browser(app);
    await tenantSignIn(manager, account);

    const shared = await create(
      w.t.browser,
      'Équipe',
      { dataset: 'EMPLOYEES', columns: ['FULL_NAME'] },
      { sharedRoleIds: [role.id] },
    );
    const notShared = await create(w.t.browser, 'Privé', {
      dataset: 'EMPLOYEES',
      columns: ['FULL_NAME'],
    });
    const list = (await manager.send('get', R).expect(200)).body as { id: string }[];
    expect(list.map((r) => r.id)).toEqual([shared.id]);
    // Son équipe (Bob) et son propre dossier, pas tout le client (Chloé exclue)
    expect((await run(manager, shared.id)).rows.map((r) => r[0]).sort()).toEqual([
      'Alice Rapport',
      'Bob Rapport',
    ]);
    await manager.send('post', `${R}/${notShared.id}/run`).expect(404);
    await manager
      .send('put', `${R}/${shared.id}`, { name: 'X', definition: REPORT_TEMPLATES.STAFF_LIST })
      .expect(403);

    // Données personnelles : seulement les dossiers dont on peut lire les données sensibles
    const sensitive = await create(
      w.t.browser,
      'Équipe et genre',
      { dataset: 'EMPLOYEES', columns: ['FULL_NAME', 'GENDER'] },
      { sharedRoleIds: [role.id] },
    );
    // Données sensibles lisibles sur son seul dossier : Bob disparaît
    expect((await run(manager, sensitive.id)).rows).toEqual([['Alice Rapport', 'FEMALE']]);
  });

  it('sans permission de consultation : refusé ; autre client : aucun rapport', async () => {
    const role = await createRole(w.t.browser, ['employee.record:read']);
    const account = await inviteAndActivate(app, w.t.browser, w.t.slug);
    await assign(w.t.browser, account.userId, role.id);
    const reader = new Browser(app);
    await tenantSignIn(reader, account);
    await reader.send('get', R).expect(403);
    const other = await tenantWithAdmin(app, superadmin);
    expect((await other.browser.send('get', R).expect(200)).body).toEqual([]);
  });
});

describe('Rapports — envoi programmé et export', () => {
  it('programmé : notification avec lien une fois par échéance ; export Excel', async () => {
    const report = await create(
      w.t.browser,
      'Absences du mois',
      REPORT_TEMPLATES.ABSENCES_OF_MONTH,
    );
    const scheduled = (
      await w.t.browser
        .send('put', `${R}/${report.id}/schedule`, { frequency: 'WEEKLY', weekday: 1, hour: 7 })
        .expect(200)
    ).body as { schedule: { nextRunAt: string; timezone: string } };
    const next = new Date(scheduled.schedule.nextRunAt);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    await w.t.browser
      .send('put', `${R}/${report.id}/schedule`, { frequency: 'WEEKLY', hour: 7 })
      .expect(400);
    const runner = app.get(ReportsRunner);
    const later = new Date(next.getTime() + 60_000);
    expect(await runner.deliver(w.t.tenantId, later)).toBe(1);
    expect(await runner.deliver(w.t.tenantId, later)).toBe(0);
    const notes = (await w.t.browser.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string; link: string | null }[];
    const ready = notes.filter((n) => n.eventType === 'report.ready');
    expect(ready).toHaveLength(1);
    expect(ready[0]!.link).toBe(`/app/reports/${report.id}`);

    const xlsx = await w.t.browser
      .binary(
        'post',
        `${R}/${report.id}/export`,
        JSON.stringify({ labels: { 'field:FULL_NAME': 'Nom' } }),
        { 'Content-Type': 'application/json' },
      )
      .expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
});
