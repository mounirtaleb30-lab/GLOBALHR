/**
 * Dossier collaborateur (T5-03 / T5-04, T3-07, T3-09, ADR-053) : embauche et matricules,
 * filtrage des champs par sensibilité DOSSIER PAR DOSSIER, chiffrement C3 réel en base, index
 * aveugle, lecture C3 journalisée, périmètres (société, établissement, unité, managers, soi),
 * règles d'affectation datées, séparation des tâches, cloisonnement.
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
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let owner: PrismaClient;
const platform = platformDb();
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const L = (fr: string) => ({ fr });
const HIRE = addDays(-100);
const problem = (res: request.Response) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string }[] };
const rule = (res: request.Response) => {
  expect(res.status, res.text).toBe(422);
  return problem(res).errors?.[0]?.code;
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

type Tenant = Awaited<ReturnType<typeof tenantWithAdmin>>;

async function company(t: Tenant, code: string, countryCode = 'MA', currencyCode = 'MAD') {
  return (
    await t.browser
      .send('post', `${O}/companies`, {
        code,
        legalName: `${code} SA`,
        countryCode,
        currencyCode,
        timezone: 'UTC',
        validFrom: addDays(-400),
      })
      .expect(201)
  ).body.id as string;
}

/**
 * MA01 : DG → { RH → PAIE, FIN } ; établissements CASA, RABAT. FR01 : une unité.
 * Boss (DG, CASA) ← Alice (RH, CASA) ← Bob (PAIE, RABAT) ; Carl (FIN, RABAT) ← Boss ; Dana (FR01)
 */
async function world() {
  const t = await tenantWithAdmin(app, superadmin);
  const ma = await company(t, 'MA01');
  const fr = await company(t, 'FR01', 'FR', 'EUR');
  await t.browser
    .send('put', `${O}/companies/${ma}/employee-numbering`, {
      prefix: 'MA',
      padding: 5,
      nextValue: 1,
    })
    .expect(200);
  const type = async (code: string, rank: number) =>
    (await t.browser.send('post', `${O}/unit-types`, { code, labels: L(code), rank }).expect(201))
      .body.id as string;
  const [DIR, DEP, SER] = [await type('DIR', 1), await type('DEP', 2), await type('SER', 3)];
  const unit = async (
    companyId: string,
    code: string,
    unitTypeId: string,
    parentId: string | null,
  ) =>
    (
      await t.browser
        .send('post', `${O}/units`, {
          companyId,
          code,
          labels: L(code),
          unitTypeId,
          parentId,
          validFrom: addDays(-300),
        })
        .expect(201)
    ).body.id as string;
  const DG = await unit(ma, 'DG', DIR, null);
  const RH = await unit(ma, 'RH', DEP, DG);
  const PAIE = await unit(ma, 'PAIE', SER, RH);
  const FIN = await unit(ma, 'FIN', DEP, DG);
  const FRDG = await unit(fr, 'FRDG', DIR, null);
  const establishment = async (code: string) =>
    (
      await t.browser
        .send('post', `${O}/establishments`, {
          companyId: ma,
          code,
          name: code,
          countryCode: 'MA',
          timezone: 'UTC',
          validFrom: addDays(-300),
        })
        .expect(201)
    ).body.id as string;
  const CASA = await establishment('CASA');
  const RABAT = await establishment('RABAT');
  const job = (
    await t.browser.send('post', `${O}/jobs`, { code: 'DEV', labels: L('Développeur') }).expect(201)
  ).body.id as string;

  const hire = async (
    firstName: string,
    companyId: string,
    assignment: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Test',
        companyId,
        hireDate: HIRE,
        assignment,
        ...extra,
      })
      .expect(201);
    return {
      id: res.body.id as string,
      employmentId: res.body.employments[0].id as string,
      body: res.body,
    };
  };
  const boss = await hire('Boss', ma, { orgUnitId: DG, establishmentId: CASA });
  const alice = await hire('Alice', ma, {
    orgUnitId: RH,
    establishmentId: CASA,
    managerEmploymentId: boss.employmentId,
  });
  const bob = await hire('Bob', ma, {
    orgUnitId: PAIE,
    establishmentId: RABAT,
    managerEmploymentId: alice.employmentId,
    jobId: job,
  });
  const carl = await hire('Carl', ma, {
    orgUnitId: FIN,
    establishmentId: RABAT,
    managerEmploymentId: boss.employmentId,
  });
  const dana = await hire('Dana', fr, { orgUnitId: FRDG });
  return {
    t,
    ma,
    fr,
    units: { DG, RH, PAIE, FIN, FRDG },
    est: { CASA, RABAT },
    job,
    people: { boss, alice, bob, carl, dana },
  };
}

/** Utilisateur avec un rôle (permissions) sur un périmètre ; session ouverte */
async function reader(t: Tenant, permissions: string[], scopes: object[], linkTo?: string) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  if (linkTo) {
    await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    // Mesure du SEUL périmètre testé : le libre-service attribué à la liaison (ADR-060, testé
    // dans self-service.integration.test.ts) est retiré, comme un administrateur peut le faire
    const assignments = (
      await t.browser.send('get', `/api/v1/iam/users/${account.userId}/assignments`).expect(200)
    ).body as { id: string; origin: string }[];
    for (const a of assignments.filter((x) => x.origin === 'EMPLOYEE_LINK')) {
      await t.browser
        .send('delete', `/api/v1/iam/users/${account.userId}/assignments/${a.id}`)
        .expect(204);
    }
  }
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, account.userId, role.id, scopes);
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return session;
}

const names = async (session: Browser, query = '') =>
  (
    (await session.send('get', `${E}?limit=100${query}`).expect(200)).body.data as {
      displayName: string;
    }[]
  )
    .map((e) => e.displayName.split(' ')[0])
    .sort();

describe('Embauche et matricules', () => {
  it('embauche (personne + emploi + affectation), numérote par société, déduit le statut', async () => {
    const { t, ma, people } = await world();
    expect(people.boss.body.employments[0]).toMatchObject({
      employeeNumber: 'MA00001',
      status: 'ACTIVE',
      isPrimary: true,
    });
    expect(people.carl.body.employments[0].employeeNumber).toBe('MA00004');
    // Autre société : séquence propre (réglages par défaut : 6 chiffres)
    expect(people.dana.body.employments[0].employeeNumber).toBe('000001');
    expect(people.bob.body.employments[0].assignments[0]).toMatchObject({
      validFrom: HIRE,
      validTo: null,
      orgUnit: { code: 'PAIE' },
      establishment: { code: 'RABAT' },
      job: { code: 'DEV' },
      manager: { displayName: 'Alice Test' },
      fte: 1,
    });
    const future = await t.browser
      .send('post', E, {
        firstName: 'Futur',
        lastName: 'Test',
        companyId: ma,
        hireDate: addDays(30),
      })
      .expect(201);
    expect(future.body.employments[0].status).toBe('PRE_HIRE');
    expect(await names(t.browser, '&status=PRE_HIRE')).toEqual(['Futur']);
    expect(await names(t.browser, '&q=MA00002')).toEqual(['Alice']);
    expect(await names(t.browser, '&q=ali')).toEqual(['Alice']);

    // Prochain numéro abaissé sur un numéro déjà attribué : conflit explicite, rien n'est créé
    await t.browser
      .send('put', `${O}/companies/${ma}/employee-numbering`, {
        prefix: 'MA',
        padding: 5,
        nextValue: 2,
      })
      .expect(200);
    const clash = await t.browser
      .send('post', E, { firstName: 'Doublon', lastName: 'Test', companyId: ma, hireDate: HIRE })
      .expect(409);
    expect(problem(clash).code).toBe(ErrorCode.CONFLICT);
    expect(await names(t.browser, '&q=Doublon')).toEqual([]);
  });
});

describe('Sensibilité des champs (T3-07) et chiffrement (T3-09)', () => {
  it('retire C2 et C3 selon les droits SUR CE DOSSIER ; chiffre les numéros en base', async () => {
    const { t, ma } = await world();
    const hired = await t.browser
      .send('post', E, {
        firstName: 'Samira',
        lastName: 'Alaoui',
        birthDate: '1990-04-12',
        personalPhone: '+212 600 000 000',
        maritalStatus: 'MARRIED',
        companyId: ma,
        hireDate: HIRE,
      })
      .expect(201);
    const id = hired.body.id as string;
    await t.browser
      .send('post', `${E}/${id}/identity-documents`, {
        docType: 'NATIONAL_ID',
        number: 'BK 123-456',
        issuingCountry: 'MA',
      })
      .expect(201);

    // Lecture C1 seule : champs C2 ABSENTS, pièces d'identité ABSENTES
    const basic = await reader(t, ['employee.record:read'], [{ type: 'TENANT' }]);
    const view = (await basic.send('get', `${E}/${id}`).expect(200)).body;
    expect(view.access).toEqual({
      sensitive: false,
      restricted: false,
      manage: false,
      requestMovement: false,
    });
    expect(view.personal).toEqual({
      firstName: 'Samira',
      lastName: 'Alaoui',
      preferredName: null,
      birthLastName: null,
      nationalityCode: null,
    });
    expect('identityDocuments' in view).toBe(false);
    expect(JSON.stringify(view)).not.toContain('1990-04-12');

    // C2 : présent ; C3 : toujours absent
    const sensitive = await reader(
      t,
      ['employee.record:read', 'employee.record:read_sensitive'],
      [{ type: 'TENANT' }],
    );
    const v2 = (await sensitive.send('get', `${E}/${id}`).expect(200)).body;
    expect(v2.personal).toMatchObject({ birthDate: '1990-04-12', maritalStatus: 'MARRIED' });
    expect('identityDocuments' in v2).toBe(false);

    // C3 : numéro masqué ; valeur complète par « afficher », journalisée
    const restricted = await reader(
      t,
      ['employee.record:read', 'employee.record:read_restricted'],
      [{ type: 'TENANT' }],
    );
    const v3 = (await restricted.send('get', `${E}/${id}`).expect(200)).body;
    expect(v3.identityDocuments).toEqual([
      {
        id: expect.any(String),
        docType: 'NATIONAL_ID',
        numberMasked: '•••• 3456',
        issuingCountry: 'MA',
        expiresOn: null,
      },
    ]);
    const docId = v3.identityDocuments[0].id as string;
    const revealed = await restricted
      .send('post', `${E}/${id}/identity-documents/${docId}/reveal`)
      .expect(200);
    expect(revealed.body).toEqual({ number: 'BK 123-456' });
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=employee.sensitive_read&limit=10')
      .expect(200);
    expect(audit.body.data[0]).toMatchObject({ action: 'employee.sensitive_read', entityId: id });
    // Sans C3 : affichage refusé
    await sensitive.send('post', `${E}/${id}/identity-documents/${docId}/reveal`).expect(403);

    // Recherche exacte par index aveugle (séparateurs ignorés), réservée au C3
    expect(
      (await restricted.send('get', `${E}?documentNumber=bk123456`).expect(200)).body.data,
    ).toHaveLength(1);
    await basic.send('get', `${E}?documentNumber=bk123456`).expect(403);

    // En base : aucun numéro en clair, clé de données chiffrée
    const rows = await runInTenantContext(owner, { tenantId: t.tenantId }, async (tx) => ({
      doc: await tx.employeeIdentityDocument.findFirstOrThrow({ where: { employeeId: id } }),
      keys: await tx.tenantDataKey.findMany(),
    }));
    expect(rows.doc.numberEnc).toMatch(/^k1\./);
    expect(rows.doc.numberEnc).not.toContain('123');
    expect(rows.keys).toHaveLength(1);
    // Journal : aucune valeur C2 (seulement les champs renseignés)
    const hiredAudit = await t.browser
      .send('get', '/api/v1/audit/logs?action=employee.hired&limit=50')
      .expect(200);
    expect(JSON.stringify(hiredAudit.body)).not.toContain('1990-04-12');
  });

  it('refuse d’écrire du C2 / C3 sans les droits correspondants', async () => {
    const { t, ma, people } = await world();
    const hr = await reader(
      t,
      ['employee.record:read', 'employee.record:manage', 'organization.company:read'],
      [{ type: 'TENANT' }],
    );
    await hr
      .send('post', E, {
        firstName: 'X',
        lastName: 'Y',
        birthDate: '1990-01-01',
        companyId: ma,
        hireDate: HIRE,
      })
      .expect(403);
    await hr
      .send('post', `${E}/${people.bob.id}/personal-changes`, {
        effectiveDate: addDays(-10),
        maritalStatus: 'SINGLE',
      })
      .expect(403);
    await hr
      .send('post', `${E}/${people.bob.id}/identity-documents`, {
        docType: 'PASSPORT',
        number: 'P1234567',
        issuingCountry: 'MA',
      })
      .expect(403);
    // Données C1 : autorisées
    await hr
      .send('post', `${E}/${people.bob.id}/personal-changes`, {
        effectiveDate: addDays(-10),
        preferredName: 'Bobby',
      })
      .expect(200);
  });
});

describe('Périmètres (ABAC)', () => {
  it('applique société, établissement, unité et sous-unités, managers et soi-même', async () => {
    const { t, fr, units, est, people } = await world();
    const READ = ['employee.record:read'];
    expect(await names(await reader(t, READ, [{ type: 'COMPANY', refId: fr }]))).toEqual(['Dana']);
    expect(
      await names(await reader(t, READ, [{ type: 'ESTABLISHMENT', refId: est.RABAT }])),
    ).toEqual(['Bob', 'Carl']);
    expect(
      await names(await reader(t, READ, [{ type: 'ORG_UNIT_TREE', refId: units.RH }])),
    ).toEqual(['Alice', 'Bob']);
    expect(
      await names(await reader(t, READ, [{ type: 'MANAGED_DIRECT' }], people.alice.id)),
    ).toEqual(['Bob']);
    expect(await names(await reader(t, READ, [{ type: 'MANAGED_ALL' }], people.boss.id))).toEqual([
      'Alice',
      'Bob',
      'Carl',
    ]);
    expect(
      await names(
        await reader(t, READ, [{ type: 'MANAGED_DIRECT' }, { type: 'SELF' }], people.bob.id),
      ),
    ).toEqual(['Bob']);
    const country = await reader(t, READ, [{ type: 'COUNTRY', refCode: 'FR' }]);
    expect(await names(country)).toEqual(['Dana']);
    // Hors périmètre : 404 (l'existence n'est pas révélée)
    await country.send('get', `${E}/${people.bob.id}`).expect(404);
    // Organigramme des personnes : seulement les membres du périmètre
    const rh = await reader(
      t,
      [...READ, 'organization.structure:read'],
      [{ type: 'ORG_UNIT_TREE', refId: units.RH }],
    );
    const members = await rh.send('get', `${O}/units/${units.PAIE}/members`).expect(200);
    expect(members.body.map((m: { displayName: string }) => m.displayName)).toEqual(['Bob Test']);
    expect((await rh.send('get', `${O}/units/${units.FIN}/members`).expect(200)).body).toEqual([]);
  });

  it('la gestion reste dans son périmètre (embauche, mutation vers l’extérieur)', async () => {
    const { t, ma, units, people } = await world();
    const hr = await reader(
      t,
      ['employee.record:read', 'employee.record:manage', 'organization.company:read'],
      [{ type: 'ORG_UNIT_TREE', refId: units.RH }],
    );
    await hr
      .send('post', E, {
        firstName: 'Ext',
        lastName: 'Y',
        companyId: ma,
        hireDate: HIRE,
        assignment: { orgUnitId: units.FIN },
      })
      .expect(403);
    await hr
      .send('post', E, {
        firstName: 'In',
        lastName: 'Y',
        companyId: ma,
        hireDate: HIRE,
        assignment: { orgUnitId: units.PAIE },
      })
      .expect(201);
    await hr
      .send('post', `${E}/employments/${people.bob.employmentId}/assignment-changes`, {
        effectiveDate: addDays(-1),
        orgUnitId: units.FIN,
      })
      .expect(403);
    // Lisible mais pas gérable : refus explicite ; hors lecture : introuvable
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await assign(
      t.browser,
      account.userId,
      (await createRole(t.browser, ['employee.record:read'])).id,
      [{ type: 'TENANT' }],
    );
    await assign(
      t.browser,
      account.userId,
      (await createRole(t.browser, ['employee.record:manage'])).id,
      [{ type: 'ORG_UNIT_TREE', refId: units.RH }],
    );
    const readsAll = new Browser(app);
    await tenantSignIn(readsAll, account);
    const denied = await readsAll
      .send('post', `${E}/${people.carl.id}/personal-changes`, {
        effectiveDate: addDays(-1),
        preferredName: 'C',
      })
      .expect(403);
    expect(problem(denied).code).toBe(ErrorCode.FORBIDDEN);
    await readsAll
      .send('post', `${E}/${people.bob.id}/personal-changes`, {
        effectiveDate: addDays(-1),
        preferredName: 'B',
      })
      .expect(200);
    await hr
      .send('post', `${E}/${people.carl.id}/personal-changes`, {
        effectiveDate: addDays(-1),
        preferredName: 'C',
      })
      .expect(404);
  });
});

describe('Affectations datées', () => {
  it('scinde l’affectation à la date, conserve l’historique et contrôle la période', async () => {
    const { t, units, est, people } = await world();
    const change = (employmentId: string, body: object) =>
      t.browser.send('post', `${E}/employments/${employmentId}/assignment-changes`, body);
    const moved = await change(people.bob.employmentId, {
      effectiveDate: addDays(-20),
      orgUnitId: units.FIN,
      fte: 0.8,
    });
    expect(moved.status, moved.text).toBe(200);
    const history = moved.body.employments[0].assignments;
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      validFrom: HIRE,
      validTo: addDays(-20),
      orgUnit: { code: 'PAIE' },
      fte: 1,
    });
    expect(history[1]).toMatchObject({
      validFrom: addDays(-20),
      validTo: null,
      orgUnit: { code: 'FIN' },
      fte: 0.8,
      manager: { displayName: 'Alice Test' },
    });

    expect(
      rule(
        await change(people.bob.employmentId, {
          effectiveDate: addDays(-200),
          orgUnitId: units.RH,
        }),
      ),
    ).toBe('OUTSIDE_EMPLOYMENT');
    expect(
      rule(
        await change(people.bob.employmentId, {
          effectiveDate: addDays(-5),
          orgUnitId: units.FRDG,
        }),
      ),
    ).toBe('UNIT_INVALID');
    expect(
      rule(
        await change(people.dana.employmentId, {
          effectiveDate: addDays(-5),
          establishmentId: est.CASA,
        }),
      ),
    ).toBe('ESTABLISHMENT_INVALID');
    // Boss sous Bob, dont Boss est le N+2 : boucle hiérarchique
    expect(
      rule(
        await change(people.boss.employmentId, {
          effectiveDate: addDays(-5),
          managerEmploymentId: people.bob.employmentId,
        }),
      ),
    ).toBe('MANAGER_CYCLE');
    expect(
      rule(
        await change(people.boss.employmentId, {
          effectiveDate: addDays(-5),
          managerEmploymentId: people.boss.employmentId,
        }),
      ),
    ).toBe('MANAGER_INVALID');
  });

  it('change l’identité à date (nom d’usage) en gardant l’historique', async () => {
    const { t, people } = await world();
    const res = await t.browser
      .send('post', `${E}/${people.alice.id}/personal-changes`, {
        effectiveDate: addDays(-10),
        lastName: 'Bennani',
      })
      .expect(200);
    expect(res.body.displayName).toBe('Alice Bennani');
    expect(res.body.personalHistory.map((p: { lastName: string }) => p.lastName)).toEqual([
      'Test',
      'Bennani',
    ]);
  });
});

describe('Séparation des tâches, champs personnalisés et cloisonnement', () => {
  it('interdit de se lier soi-même à un dossier ; masque les champs personnalisés C2', async () => {
    const { t, people } = await world();
    const me = await t.browser.send('get', '/api/v1/account/me').expect(200);
    const sod = await t.browser
      .send('patch', `${E}/${people.carl.id}`, { userId: me.body.id })
      .expect(403);
    expect(problem(sod).code).toBe(ErrorCode.SOD_VIOLATION);

    await superadmin
      .send('put', `/api/v1/platform/tenants/${t.tenantId}/modules/builder`, { enabled: true })
      .expect(200);
    for (const [key, sensitivity] of [
      ['badge', 'C1'],
      ['handicap', 'C2'],
    ] as const) {
      await t.browser
        .send('post', '/api/v1/builder/fields', {
          entityType: 'EMPLOYEE',
          key,
          labels: L(key),
          options: { type: 'TEXT' },
          sensitivity,
        })
        .expect(201);
    }
    // C2 refusé sur l'objet Utilisateur
    await t.browser
      .send('post', '/api/v1/builder/fields', {
        entityType: 'USER',
        key: 'secret',
        labels: L('s'),
        options: { type: 'TEXT' },
        sensitivity: 'C2',
      })
      .expect(400);
    await t.browser
      .send('patch', `${E}/${people.carl.id}`, {
        customAttributes: { badge: 'B-42', handicap: 'oui' },
      })
      .expect(200);
    const basic = await reader(
      t,
      ['employee.record:read', 'employee.record:manage'],
      [{ type: 'TENANT' }],
    );
    const view = (await basic.send('get', `${E}/${people.carl.id}`).expect(200)).body;
    expect(view.attributes.fields.map((f: { key: string }) => f.key)).toEqual(['badge']);
    expect(view.attributes.values).toEqual({ badge: 'B-42' });
    // Sans C2 : saisie refusée, valeur C2 enregistrée conservée
    await basic
      .send('patch', `${E}/${people.carl.id}`, {
        customAttributes: { badge: 'B-43', handicap: 'non' },
      })
      .expect(400);
    await basic
      .send('patch', `${E}/${people.carl.id}`, { customAttributes: { badge: 'B-43' } })
      .expect(200);
    const admin = (await t.browser.send('get', `${E}/${people.carl.id}`).expect(200)).body;
    expect(admin.attributes.values).toEqual({ badge: 'B-43', handicap: 'oui' });
  });

  it('cloisonne les clients', async () => {
    const { people } = await world();
    const other = await tenantWithAdmin(app, superadmin);
    await other.browser.send('get', `${E}/${people.bob.id}`).expect(404);
    expect((await other.browser.send('get', `${E}?limit=100`).expect(200)).body.data).toEqual([]);
    await other.browser
      .send('patch', `${E}/${people.bob.id}`, { customAttributes: {} })
      .expect(404);
    await other.browser
      .send('post', `${E}/employments/${people.bob.employmentId}/assignment-changes`, {
        effectiveDate: addDays(-1),
        fte: 0.5,
      })
      .expect(404);
  });
});
