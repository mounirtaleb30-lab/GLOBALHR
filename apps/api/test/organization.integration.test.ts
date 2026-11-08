/**
 * Organisation à date (T5-01, ADR-052) : sociétés, référentiels, unités versionnées, CTE à
 * date, cycles détectés sur toute la période, fermeture, table de fermeture, périmètres.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { type PrismaClient, createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
  today,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let owner: PrismaClient;
const platform = platformDb();
const O = '/api/v1/organization';
const L = (fr: string) => ({ fr });
const problem = (res: request.Response) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string }[] };
/** Règle de structure enfreinte */
const rule = (res: request.Response) => {
  expect(res.status, res.text).toBe(422);
  const body = problem(res);
  expect(body.code).toBe(ErrorCode.ORG_STRUCTURE_VIOLATION);
  return body.errors?.[0]?.code;
};

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
  await owner.$disconnect();
});

const START = addDays(-200);

async function company(browser: Browser, code: string, countryCode = 'MA', currencyCode = 'MAD') {
  const res = await browser
    .send('post', `${O}/companies`, {
      code,
      legalName: `${code} SA`,
      countryCode,
      currencyCode,
      timezone: 'Africa/Casablanca',
      validFrom: addDays(-400),
    })
    .expect(201);
  return res.body.id as string;
}

/** Société + types DIR (1) / DEP (2) / SER (3) + DG → {RH → PAIE, FIN} */
async function structure() {
  const t = await tenantWithAdmin(app, superadmin);
  const companyId = await company(t.browser, 'MA01');
  const type = async (code: string, rank: number) =>
    (await t.browser.send('post', `${O}/unit-types`, { code, labels: L(code), rank }).expect(201))
      .body.id as string;
  const types = { DIR: await type('DIR', 1), DEP: await type('DEP', 2), SER: await type('SER', 3) };
  const unit = async (code: string, unitTypeId: string, parentId: string | null) =>
    (
      await t.browser
        .send('post', `${O}/units`, {
          companyId,
          code,
          labels: L(code),
          unitTypeId,
          parentId,
          validFrom: START,
        })
        .expect(201)
    ).body.id as string;
  const DG = await unit('DG', types.DIR, null);
  const RH = await unit('RH', types.DEP, DG);
  const PAIE = await unit('PAIE', types.SER, RH);
  const FIN = await unit('FIN', types.DEP, DG);
  return { t, companyId, types, units: { DG, RH, PAIE, FIN } };
}

const tree = async (browser: Browser, companyId: string, date: string) => {
  const res = await browser
    .send('get', `${O}/units/tree?companyId=${companyId}&date=${date}`)
    .expect(200);
  return Object.fromEntries(
    (res.body.nodes as { code: string; parentId: string | null; depth: number }[]).map((n) => [
      n.code,
      n,
    ]),
  );
};

describe('Sociétés et référentiels', () => {
  it('crée, contrôle et ferme une société ; établissements et centres de coûts rattachés', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const id = await company(t.browser, 'MA01');
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'ma01',
        legalName: 'Doublon',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: today(),
      })
      .expect(409); // code insensible à la casse
    expect(
      rule(
        await t.browser.send('post', `${O}/companies`, {
          code: 'X1',
          legalName: 'Fuseau',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'Mars/Olympus',
          validFrom: today(),
        }),
      ),
    ).toBe('INVALID_TIMEZONE');

    const est = await t.browser
      .send('post', `${O}/establishments`, {
        companyId: id,
        code: 'CASA',
        name: 'Siège Casablanca',
        city: 'Casablanca',
        countryCode: 'MA',
        timezone: 'Africa/Casablanca',
        validFrom: addDays(-300),
      })
      .expect(201);
    expect(
      rule(
        await t.browser.send('post', `${O}/establishments`, {
          companyId: id,
          code: 'OLD',
          name: 'Avant la société',
          countryCode: 'MA',
          timezone: 'UTC',
          validFrom: addDays(-500),
        }),
      ),
    ).toBe('COMPANY_INACTIVE');
    await t.browser
      .send('post', `${O}/cost-centers`, {
        companyId: id,
        code: 'CC100',
        labels: L('Direction générale'),
        validFrom: addDays(-300),
      })
      .expect(201);
    expect(
      (await t.browser.send('get', `${O}/companies/${id}/establishments`).expect(200)).body,
    ).toHaveLength(1);
    expect(
      (await t.browser.send('get', `${O}/companies/${id}/cost-centers`).expect(200)).body,
    ).toHaveLength(1);

    // Fermeture refusée tant qu'un établissement reste ouvert après la date
    expect(
      rule(await t.browser.send('patch', `${O}/companies/${id}`, { validTo: addDays(10) })),
    ).toBe('COMPANY_IN_USE');
    await t.browser
      .send('patch', `${O}/establishments/${est.body.id}`, { validTo: addDays(-400) })
      .expect(400); // fin avant le début
    await t.browser
      .send('patch', `${O}/establishments/${est.body.id}`, { validTo: addDays(5) })
      .expect(200);
    const ccs = (await t.browser.send('get', `${O}/companies/${id}/cost-centers`).expect(200)).body;
    await t.browser
      .send('patch', `${O}/cost-centers/${ccs[0].id}`, { validTo: addDays(5) })
      .expect(200);
    const closed = await t.browser
      .send('patch', `${O}/companies/${id}`, { validTo: addDays(10) })
      .expect(200);
    expect(closed.body.validTo).toBe(addDays(10));
  });
});

describe('Structure à date', () => {
  it('construit la structure, la restitue à une date et applique un changement daté', async () => {
    const { t, companyId, units } = await structure();
    const before = await tree(t.browser, companyId, addDays(-150));
    expect(before['DG']).toMatchObject({ parentId: null, depth: 0 });
    expect(before['PAIE']).toMatchObject({ parentId: units.RH, depth: 2 });

    // PAIE passe sous FIN à J-100 : avant et après restent consultables
    await t.browser
      .send('post', `${O}/units/${units.PAIE}/changes`, {
        effectiveDate: addDays(-100),
        parentId: units.FIN,
      })
      .expect(200);
    expect((await tree(t.browser, companyId, addDays(-101)))['PAIE']?.parentId).toBe(units.RH);
    expect((await tree(t.browser, companyId, addDays(-100)))['PAIE']?.parentId).toBe(units.FIN);
    // Avant la création : rien
    expect(Object.keys(await tree(t.browser, companyId, addDays(-201)))).toEqual([]);

    // Correction à la date de début d'une version : pas de nouvelle version
    const corrected = await t.browser
      .send('post', `${O}/units/${units.PAIE}/changes`, {
        effectiveDate: addDays(-100),
        labels: L('Paie et rémunération'),
      })
      .expect(200);
    expect(corrected.body.versions).toHaveLength(2);
    expect(corrected.body.versions[1]).toMatchObject({
      validFrom: addDays(-100),
      validTo: null,
      labels: L('Paie et rémunération'),
      parent: { id: units.FIN, code: 'FIN' },
    });
    expect(corrected.body.versions[0]).toMatchObject({
      validFrom: START,
      validTo: addDays(-100),
      parent: { id: units.RH },
    });
    expect(corrected.body.status).toBe('ACTIVE');

    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=org_unit.&limit=20')
      .expect(200);
    expect(audit.body.data.map((e: { action: string }) => e.action)).toContain('org_unit.changed');
  });

  it('refuse les cycles, y compris ceux qui n’apparaissent qu’à une date ultérieure', async () => {
    const { t, units } = await structure();
    const change = (unit: string, body: object) =>
      t.browser.send('post', `${O}/units/${unit}/changes`, body);
    expect(
      rule(await change(units.DG, { effectiveDate: addDays(-10), parentId: units.PAIE })),
    ).toBe('CYCLE');
    expect(rule(await change(units.RH, { effectiveDate: addDays(-10), parentId: units.RH }))).toBe(
      'CYCLE',
    );
    // RH passe sous FIN à J-50 ; FIN sous RH dès J-150 serait valide à J-150… mais cyclique à J-50
    await change(units.RH, { effectiveDate: addDays(-50), parentId: units.FIN }).then((r) =>
      expect(r.status, r.text).toBe(200),
    );
    expect(
      rule(await change(units.FIN, { effectiveDate: addDays(-150), parentId: units.RH })),
    ).toBe('CYCLE');
  });

  it('applique les règles de rattachement, de type, de centre de coûts et de fermeture', async () => {
    const { t, companyId, types, units } = await structure();
    const create = (body: object) =>
      t.browser.send('post', `${O}/units`, {
        companyId,
        labels: L('X'),
        validFrom: today(),
        ...body,
      });
    // Une direction ne dépend pas d'un service
    expect(rule(await create({ code: 'D2', unitTypeId: types.DIR, parentId: units.PAIE }))).toBe(
      'PARENT_LOWER_LEVEL',
    );
    // Rattachement à une autre société
    const other = await company(t.browser, 'FR01', 'FR', 'EUR');
    expect(
      rule(
        await t.browser.send('post', `${O}/units`, {
          companyId: other,
          code: 'FRDG',
          labels: L('FR'),
          unitTypeId: types.DIR,
          parentId: units.DG,
          validFrom: today(),
        }),
      ),
    ).toBe('PARENT_OTHER_COMPANY');
    // Centre de coûts d'une autre société
    const foreignCc = await t.browser
      .send('post', `${O}/cost-centers`, {
        companyId: other,
        code: 'FRCC',
        labels: L('FR'),
        validFrom: addDays(-300),
      })
      .expect(201);
    expect(
      rule(
        await t.browser.send('post', `${O}/units/${units.RH}/changes`, {
          effectiveDate: today(),
          costCenterId: foreignCc.body.id,
        }),
      ),
    ).toBe('COST_CENTER_INVALID');

    // Fermeture : sous-unités rattachées, puis changements planifiés
    expect(
      rule(
        await t.browser.send('post', `${O}/units/${units.RH}/close`, { effectiveDate: today() }),
      ),
    ).toBe('HAS_CHILDREN');
    await t.browser
      .send('post', `${O}/units/${units.FIN}/changes`, {
        effectiveDate: addDays(20),
        labels: L('Finances'),
      })
      .expect(200);
    await t.browser
      .send('post', `${O}/units/${units.FIN}/close`, { effectiveDate: addDays(10) })
      .then((r) => expect(rule(r)).toBe('PLANNED_CHANGES'));
    // PAIE fermée dans 30 jours : plus de changement après, pas de nouvelle sous-unité durable
    const closed = await t.browser
      .send('post', `${O}/units/${units.PAIE}/close`, { effectiveDate: addDays(30) })
      .expect(200);
    expect(closed.body.versions.at(-1).validTo).toBe(addDays(30));
    expect(
      rule(
        await t.browser.send('post', `${O}/units/${units.PAIE}/changes`, {
          effectiveDate: addDays(40),
          labels: L('Après'),
        }),
      ),
    ).toBe('UNIT_INACTIVE');
    expect(rule(await create({ code: 'S2', unitTypeId: types.SER, parentId: units.PAIE }))).toBe(
      'PARENT_INACTIVE',
    );
    expect(
      rule(
        await t.browser.send('post', `${O}/units/${units.DG}/changes`, {
          effectiveDate: addDays(-300),
          labels: L('Avant'),
        }),
      ),
    ).toBe('BEFORE_CREATION');
    // Type désactivé : inutilisable pour de nouvelles versions
    await t.browser.send('patch', `${O}/unit-types/${types.SER}`, { isActive: false }).expect(200);
    expect(rule(await create({ code: 'S3', unitTypeId: types.SER, parentId: units.RH }))).toBe(
      'TYPE_INACTIVE',
    );
  });

  it('maintient la table de fermeture de la structure en vigueur', async () => {
    const { t, units } = await structure();
    const descendants = (ancestorId: string) =>
      runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
        tx.orgUnitClosure.findMany({ where: { ancestorId }, orderBy: { depth: 'asc' } }),
      );
    expect((await descendants(units.DG)).map((r) => r.depth)).toEqual([0, 1, 1, 2]);
    // Changement passé : effet immédiat ; changement futur : sans effet aujourd'hui
    await t.browser
      .send('post', `${O}/units/${units.PAIE}/changes`, {
        effectiveDate: addDays(-1),
        parentId: units.FIN,
      })
      .expect(200);
    await t.browser
      .send('post', `${O}/units/${units.RH}/changes`, {
        effectiveDate: addDays(15),
        parentId: units.FIN,
      })
      .expect(200);
    const fin = await descendants(units.FIN);
    expect(fin.map((r) => r.descendantId).sort()).toEqual([units.FIN, units.PAIE].sort());
    expect((await descendants(units.RH)).map((r) => r.descendantId)).toEqual([units.RH]);
    const state = await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.orgClosureState.findUnique({ where: { tenantId: t.tenantId } }),
    );
    expect(state?.asOf.toISOString().slice(0, 10)).toBe(today());
  });
});

describe('Périmètres et cloisonnement', () => {
  it('limite la structure aux sociétés du périmètre et cloisonne les clients', async () => {
    const { t, companyId, units } = await structure();
    const other = await company(t.browser, 'FR01', 'FR', 'EUR');
    const reader = await inviteAndActivate(app, t.browser, t.slug);
    const role = await createRole(t.browser, ['organization.structure:read']);
    await assign(t.browser, reader.userId, role.id, [{ type: 'COMPANY', refId: other }]);
    const session = new Browser(app);
    await tenantSignIn(session, reader);
    await session.send('get', `${O}/units/tree?companyId=${companyId}`).expect(404);
    await session.send('get', `${O}/units/${units.DG}`).expect(404);
    await session.send('get', `${O}/companies/${companyId}/establishments`).expect(404);
    await session.send('get', `${O}/units/tree?companyId=${other}`).expect(200);
    // Lecture seule : aucune écriture
    await session
      .send('post', `${O}/units/${units.DG}/changes`, { effectiveDate: today(), labels: L('x') })
      .expect(403);

    const foreign = await tenantWithAdmin(app, superadmin);
    await foreign.browser.send('get', `${O}/units/tree?companyId=${companyId}`).expect(404);
    await foreign.browser.send('get', `${O}/units/${units.DG}`).expect(404);
    await foreign.browser
      .send('post', `${O}/units/${units.DG}/changes`, { effectiveDate: today(), labels: L('x') })
      .expect(404);
    await foreign.browser
      .send('patch', `${O}/companies/${companyId}`, { legalName: 'Piraté' })
      .expect(404);
  });
});
