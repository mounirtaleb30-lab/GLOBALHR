/**
 * Mise à niveau (ADR-079) : éléments fixes de paie (catalogue dans un brouillon des règles,
 * saisie en masse des montants), import du dossier complet (création ou mise à jour,
 * paie, éléments fixes, banque en DEMANDE, pièce d'identité, champs personnalisés, valeurs
 * chiffrées dans la file), import du référentiel et de l'historique de formation (droit
 * propre, session passée regroupée, compétences acquises).
 */
import 'reflect-metadata';
import { addFixedElement } from '@ghr/contracts';
import {
  type PrismaClient,
  type TenantTransaction,
  createPrismaClient,
  runInTenantContext,
} from '@ghr/database';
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
const I = '/api/v1/imports';
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const P = '/api/v1/payroll';
const T = '/api/v1/training';
const MODULES = ['leave', 'contract', 'payroll', 'builder', 'skill', 'training'];

type Job = { id: string; status: string; counts: Record<string, number>; error: string | null };
type Row = { rowNumber: number; status: string; errors: { column: string | null; code: string }[] };
const json = <T>(res: request.Response) =>
  (Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body) as T;
/** Tenant du test en cours (lecture directe de la base sous RLS) */
let currentTenant = '';
const inTenant = <R>(fn: (tx: TenantTransaction) => Promise<R>) =>
  runInTenantContext(owner, { tenantId: currentTenant }, fn);
const csv = (lines: string[]) => Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');

beforeAll(async () => {
  app = await createApp(
    testConfig({ IMPORTS_RUNNER_ENABLED: 'true', IMPORTS_SWEEP_INTERVAL_MS: '300' }),
  );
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
  await Promise.all([owner.$disconnect(), platform.$disconnect()]);
});

function upload(b: Browser, kind: string, content: Buffer) {
  return b.binary('post', `${I}?kind=${kind}`, content, { 'X-File-Name': 'import.csv' });
}
async function waitFor(b: Browser, id: string, statuses: string[]): Promise<Job> {
  for (let i = 0; i < 200; i++) {
    const job = (await b.send('get', `${I}/${id}`).expect(200)).body as Job;
    if (statuses.includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`import ${id} never reached ${statuses.join('/')}`);
}
async function simulated(b: Browser, kind: string, content: Buffer) {
  const created = json<Job>(await upload(b, kind, content).expect(201));
  return waitFor(b, created.id, ['SIMULATED', 'FAILED']);
}
async function rows(b: Browser, id: string) {
  return (await b.send('get', `${I}/${id}/rows?limit=200`).expect(200)).body.data as Row[];
}
/** Simulation, contrôle des statuts, exécution */
async function importAll(b: Browser, kind: string, content: Buffer, expected?: string[]) {
  const job = await simulated(b, kind, content);
  const list = await rows(b, job.id);
  if (expected)
    expect(
      list.map((r) => r.status),
      JSON.stringify(list),
    ).toEqual(expected);
  await b.send('post', `${I}/${job.id}/run`).expect(200);
  return waitFor(b, job.id, ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED']);
}

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: MODULES });
  currentTenant = t.tenantId;
  const company = (
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: addDays(-4000),
      })
      .expect(201)
  ).body.id as string;
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body as { id: string; ruleSetId: string; version: number };
  await t.browser
    .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
    .expect(200);
  const hire = async (firstName: string, hireDate = addDays(-800)) => {
    const res = await t.browser
      .send('post', E, { firstName, lastName: 'Fixe', companyId: company, hireDate })
      .expect(201);
    return {
      id: res.body.id as string,
      employmentId: res.body.employments[0].id as string,
      number: res.body.employments[0].employeeNumber as string,
    };
  };
  return { t, company, pack, hire };
}

describe('Éléments fixes de paie', () => {
  it('ajoute un élément au brouillon, le publie, saisit les montants en masse puis les arrête', async () => {
    const { t, company, pack, hire } = await world();
    const amina = await hire('Amina');
    const omar = await hire('Omar');
    // Catalogue : élément simple ajouté au contenu publié, dans un brouillon daté
    const published = (await t.browser.send('get', `${P}/versions/${pack.id}`).expect(200)).body;
    const content = addFixedElement(published.content, {
      code: 'PRIME_PANIER',
      label: { fr: 'Prime de panier', en: 'Meal', ar: 'سلة' },
      kind: 'EARNING',
      taxable: true,
      subjectToSocial: true,
      prorata: false,
      active: true,
    });
    const effectiveFrom = `${addDays(-400).slice(0, 7)}-01`;
    const draft = (
      await t.browser
        .send('post', `${P}/rule-sets/${pack.ruleSetId}/drafts`, {
          fromVersionId: pack.id,
          effectiveFrom,
        })
        .expect(201)
    ).body;
    const saved = (
      await t.browser
        .send('put', `${P}/versions/${draft.id}`, {
          content,
          effectiveFrom,
          version: draft.version,
        })
        .expect(200)
    ).body;
    expect(saved.issues).toEqual([]);
    await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: saved.version })
      .expect(200);

    // Saisie en masse : deux montants, tout ou rien
    const date = addDays(-30);
    const save = (changes: object[]) =>
      t.browser.send('post', `${P}/fixed-elements/amounts`, {
        companyId: company,
        code: 'PRIME_PANIER_AMOUNT',
        effectiveDate: date,
        changes,
      });
    expect(
      (
        await save([
          { employmentId: amina.employmentId, amount: '300' },
          { employmentId: omar.employmentId, amount: '450.50' },
        ]).expect(200)
      ).body,
    ).toEqual({ created: 2, ended: 0 });
    // Même montant : ignoré ; code inconnu des règles : refusé
    expect(
      (await save([{ employmentId: amina.employmentId, amount: '300.00' }]).expect(200)).body,
    ).toEqual({ created: 0, ended: 0 });
    await t.browser
      .send('post', `${P}/fixed-elements/amounts`, {
        companyId: company,
        code: 'INCONNU_AMOUNT',
        effectiveDate: date,
        changes: [{ employmentId: amina.employmentId, amount: '1' }],
      })
      .expect(400);
    const list = (
      await t.browser
        .send(
          'get',
          `${P}/fixed-elements/amounts?companyId=${company}&code=PRIME_PANIER_AMOUNT&date=${date}`,
        )
        .expect(200)
    ).body as {
      label: { fr: string };
      rows: { employeeNumber: string; current: { amount: string } | null }[];
    };
    expect(list.label.fr).toBe('Prime de panier');
    expect(list.rows.map((r) => [r.employeeNumber, r.current?.amount])).toEqual([
      [amina.number, '300.00'],
      [omar.number, '450.50'],
    ]);
    // Montant chiffré au repos
    const stored = await inTenant((tx) =>
      tx.employeePayItem.findMany({ where: { code: 'PRIME_PANIER_AMOUNT' } }),
    );
    expect(stored).toHaveLength(2);
    expect(stored.every((s) => !s.amountEnc.includes('450'))).toBe(true);
    // Usage (avant suppression du catalogue), puis arrêt
    expect(
      (await t.browser.send('get', `${P}/fixed-elements/usage?countryCode=MA`).expect(200)).body,
    ).toMatchObject({ PRIME_PANIER_AMOUNT: 2 });
    const later = addDays(-5);
    expect(
      (
        await t.browser
          .send('post', `${P}/fixed-elements/amounts`, {
            companyId: company,
            code: 'PRIME_PANIER_AMOUNT',
            effectiveDate: later,
            changes: [{ employmentId: omar.employmentId, amount: null }],
          })
          .expect(200)
      ).body,
    ).toEqual({ created: 0, ended: 1 });
    // Reprise par la paie : la fiche de l'employé voit l'élément
    const items = (
      await t.browser.send('get', `${P}/employments/${amina.employmentId}/pay-items`).expect(200)
    ).body;
    expect(items.available.map((a: { code: string }) => a.code)).toContain('PRIME_PANIER_AMOUNT');
  });
});

describe('Import du dossier complet', () => {
  it('embauche avec paie, éléments fixes, banque, pièce et champ personnalisé ; met à jour un dossier existant', async () => {
    const { t, hire } = await world();
    await t.browser
      .send('post', '/api/v1/builder/fields', {
        entityType: 'EMPLOYEE',
        key: 'badge',
        labels: { fr: 'Badge' },
        options: { type: 'TEXT', maxLength: 20 },
      })
      .expect(201);
    const yasmine = await hire('Yasmine');
    await t.browser
      .send('post', `${P}/employments/${yasmine.employmentId}/pay-profiles`, {
        validFrom: addDays(-700),
        baseSalary: '8000',
        dependents: 0,
        pensionRate: '0',
      })
      .expect(201);
    await t.browser
      .send('post', `${P}/employments/${yasmine.employmentId}/pay-items`, {
        code: 'TRANSPORT_ALLOWANCE',
        validFrom: addDays(-700),
        amount: '400',
      })
      .expect(201);

    // Colonnes propres au client : éléments fixes et champs personnalisés
    const columns = (await t.browser.send('get', `${I}/columns?kind=EMPLOYEE_RECORDS`).expect(200))
      .body as { key: string; group?: string }[];
    expect(columns.map((c) => c.key)).toEqual(
      expect.arrayContaining(['item_transport_allowance', 'item_meal_allowance', 'custom_badge']),
    );

    const header =
      'company_code;employee_number;effective_date;first_name;last_name;hire_date;personal_email;base_salary;dependents;pension_rate;item_transport_allowance;item_meal_allowance;bank_scheme;bank_account;bank_holder_name;id_type;id_number;id_country;custom_badge';
    const effective = addDays(-10);
    const file = csv([
      header,
      // Embauche complète
      `MA01;IMP-001;;Nadia;Import;${addDays(-60)};nadia@example.com;9500.00;2;0.06;350;;IBAN;MA64011519000001205000534921;Nadia Import;NATIONAL_ID;BK778899;MA;B-42`,
      // Mise à jour : e-mail, salaire, transport arrêté, panier ajouté, prénom identique
      `MA01;${yasmine.number};${effective};Yasmine;;;yasmine@example.com;8800;;;-;250;;;;;;;`,
      // Mise à jour sans date d'effet : refusée
      `MA01;${yasmine.number};;;;;autre@example.com;;;;;;;;;;;;`,
      // Date d'entrée d'un dossier existant : jamais modifiée
      `MA01;${yasmine.number};${effective};;;${addDays(-5)};;;;;;;;;;;;;`,
    ]);
    const job = await simulated(t.browser, 'EMPLOYEE_RECORDS', file);
    const simulatedRows = await rows(t.browser, job.id);
    expect(
      simulatedRows.map((r) => r.status),
      JSON.stringify(simulatedRows),
    ).toEqual(['VALID', 'VALID', 'INVALID', 'INVALID']);
    expect(simulatedRows[2]!.errors[0]).toMatchObject({
      column: 'effective_date',
      code: 'REQUIRED',
    });
    expect(simulatedRows[3]!.errors[0]).toMatchObject({ column: 'hire_date', code: 'IMMUTABLE' });
    // File d'import : valeurs chiffrées (ni salaire, ni IBAN, ni pièce en clair)
    const stored = await inTenant((tx) => tx.importRow.findMany({ where: { jobId: job.id } }));
    const raw = JSON.stringify(stored.map((r) => r.data));
    expect(raw).toContain('$enc');
    expect(raw).not.toMatch(/9500|MA64011519|BK778899|nadia@example/);
    // Simulation sans effet
    expect(
      await inTenant((tx) => tx.employment.count({ where: { employeeNumber: 'IMP-001' } })),
    ).toBe(0);

    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    expect(
      (await waitFor(t.browser, job.id, ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED'])).counts,
    ).toMatchObject({
      APPLIED: 2,
      SKIPPED: 2,
    });

    // Nouvelle embauche : paie, élément, banque en DEMANDE, pièce, champ personnalisé
    const nadia = await inTenant((tx) =>
      tx.employment.findFirstOrThrow({ where: { employeeNumber: 'IMP-001' } }),
    );
    const profiles = (
      await t.browser.send('get', `${P}/employments/${nadia.id}/pay-profiles`).expect(200)
    ).body;
    expect(profiles).toMatchObject([
      { baseSalary: '9500.00', dependents: 2, pensionRate: '0.0600' },
    ]);
    const nadiaItems = (
      await t.browser.send('get', `${P}/employments/${nadia.id}/pay-items`).expect(200)
    ).body.items;
    expect(nadiaItems).toMatchObject([{ code: 'TRANSPORT_ALLOWANCE', amount: '350.00' }]);
    const bank = (
      await t.browser.send('get', `${P}/employments/${nadia.id}/bank-accounts`).expect(200)
    ).body;
    expect(bank).toMatchObject([{ status: 'PENDING' }]);
    expect(bank[0].masked).toContain('4921');
    expect(
      await inTenant((tx) =>
        tx.employeeIdentityDocument.count({ where: { employeeId: nadia.employeeId } }),
      ),
    ).toBe(1);
    const detail = (await t.browser.send('get', `${E}/${nadia.employeeId}`).expect(200)).body;
    expect(detail.attributes.values).toMatchObject({ badge: 'B-42' });

    // Mise à jour : nouvelle situation de paie à la date, transport arrêté, panier ajouté
    const yProfiles = (
      await t.browser
        .send('get', `${P}/employments/${yasmine.employmentId}/pay-profiles`)
        .expect(200)
    ).body as { baseSalary: string; validFrom: string }[];
    expect(yProfiles.map((p) => p.baseSalary).sort()).toEqual(['8000', '8800.00']);
    const yItems = (
      await t.browser.send('get', `${P}/employments/${yasmine.employmentId}/pay-items`).expect(200)
    ).body.items as { code: string; validTo: string | null; amount: string }[];
    expect(yItems.find((i) => i.code === 'TRANSPORT_ALLOWANCE')?.validTo).toBe(effective);
    expect(yItems.find((i) => i.code === 'MEAL_ALLOWANCE')?.amount).toBe('250.00');

    // Même fichier une seconde fois : rien de nouveau (valeurs identiques ignorées)
    const again = await importAll(
      t.browser,
      'EMPLOYEE_RECORDS',
      csv([header, file.toString().split('\r\n')[2]!]),
      ['VALID'],
    );
    expect(again.status).toBe('COMPLETED');
    expect(
      await inTenant((tx) =>
        tx.employeePayProfile.count({ where: { employmentId: yasmine.employmentId } }),
      ),
    ).toBe(2);
  });

  it('refuse la paie à un auteur sans droit de paie, ligne par ligne', async () => {
    const { t, hire } = await world();
    const sara = await hire('Sara');
    const role = await createRole(t.browser, [
      'employee.import:manage',
      'employee.record:read',
      'employee.record:manage',
    ]);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    await assign(t.browser, user.userId, role.id);
    const b = new Browser(app);
    await tenantSignIn(b, user);
    const job = await simulated(
      b,
      'EMPLOYEE_RECORDS',
      csv([
        'company_code;employee_number;effective_date;personal_phone;base_salary',
        `MA01;${sara.number};${addDays(-3)};+212600000001;`,
        `MA01;${sara.number};${addDays(-3)};;9000`,
      ]),
    );
    const list = await rows(b, job.id);
    expect(
      list.map((r) => r.status),
      JSON.stringify(list),
    ).toEqual(['INVALID', 'INVALID']);
    // Sans droit C2 (téléphone personnel) ni droit de paie
    expect(list[0]!.errors[0]!.code).toBe('FORBIDDEN');
    expect(list[1]!.errors[0]!.code).toBe('FORBIDDEN');
    // Les imports de formation ne lui sont pas ouverts
    await upload(b, 'TRAINING_DOMAINS', csv(['code;label_fr', 'X;X'])).expect(403);
  });
});

describe('Import de la formation', () => {
  it('référentiel, catalogue et historique : session passée regroupée, compétences acquises', async () => {
    const { t, company, hire } = await world();
    const karim = await hire('Karim');
    const lina = await hire('Lina');
    // Un responsable formation : droit d'import de la formation, pas des dossiers
    const user = await inviteAndActivate(app, t.browser, t.slug, 'Responsable formation');
    const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
      id: string;
      code: string;
    }[];
    await assign(t.browser, user.userId, roles.find((r) => r.code === 'TRAINING_MANAGER')!.id);
    const b = new Browser(app);
    await tenantSignIn(b, user);
    await upload(
      b,
      'EMPLOYEES',
      csv(['company_code;first_name;last_name;hire_date', 'MA01;A;B;2025-01-01']),
    ).expect(403);

    await importAll(b, 'TRAINING_DOMAINS', csv(['code;label_fr', 'INFO;Informatique']), ['VALID']);
    await importAll(
      b,
      'TRAINING_PROVIDERS',
      csv(['name;type;email', 'Institut Atlas;EXTERNAL;contact@atlas.example']),
      ['VALID'],
    );
    await importAll(
      b,
      'TRAINING_REASONS',
      csv(['code;label_fr;requires_details', 'REGL;Réglementaire;oui']),
      ['VALID'],
    );
    await importAll(
      b,
      'SKILL_CATEGORIES',
      csv(['code;label_fr;kind', 'BUREAU;Bureautique;TECHNICAL']),
      ['VALID'],
    );
    await importAll(
      b,
      'SKILLS',
      csv(['code;label_fr;category_code', 'EXCEL;Excel;BUREAU', 'WORD;Word;INCONNUE']),
      ['VALID', 'INVALID'],
    );
    await importAll(
      b,
      'TRAINING_COURSES',
      csv([
        'code;title;domain_code;provider_name;modality;duration_hours;indicative_cost;currency_code;skills',
        'EXCEL_AV;Excel avancé;INFO;institut atlas;IN_PERSON;14;3500;MAD;EXCEL:3',
        'BAD;Mauvais;INFO;Inconnu;IN_PERSON;7;;;',
      ]),
      ['VALID', 'INVALID'],
    );
    const start = addDays(-90);
    const end = addDays(-89);
    const history = await importAll(
      b,
      'TRAINING_HISTORY',
      csv([
        'company_code;employee_number;course_code;start_date;end_date;hours_attended;result;cost',
        `MA01;${karim.number};EXCEL_AV;${start};${end};14;PASSED;7000`,
        `MA01;${lina.number};EXCEL_AV;${start};${end};10;FAILED;`,
        // Doublon de participation, puis formation à venir
        `MA01;${karim.number};EXCEL_AV;${start};${end};14;PASSED;`,
        `MA01;${lina.number};EXCEL_AV;${addDays(5)};${addDays(6)};;;`,
      ]),
      ['VALID', 'VALID', 'INVALID', 'INVALID'],
    );
    expect(history.status).toBe('COMPLETED');
    const sessions = await inTenant((tx) =>
      tx.trainingSession.findMany({
        where: { companyId: company, imported: true },
        include: { participants: true },
      }),
    );
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      status: 'COMPLETED',
      reference: `HIST-EXCEL_AV-${start.replace(/-/g, '')}`,
    });
    expect(Number(sessions[0]!.cost)).toBe(7000);
    expect(
      sessions[0]!.participants.map((p) => [p.status, p.result, Number(p.hoursAttended)]).sort(),
    ).toEqual([
      ['ATTENDED', 'FAILED', 10],
      ['ATTENDED', 'PASSED', 14],
    ]);
    // Compétence acquise pour la réussite seulement, datée de la fin de la session
    const acquired = await inTenant((tx) =>
      tx.employeeSkill.findMany({ where: { source: 'TRAINING' } }),
    );
    expect(
      acquired.map((s) => [s.employeeId, s.level, s.assessedOn.toISOString().slice(0, 10)]),
    ).toEqual([[karim.id, 3, end]]);
    // La session importée reste figée (base) : aucune modification possible
    await expect(
      inTenant((tx) =>
        tx.trainingSession.update({ where: { id: sessions[0]!.id }, data: { location: 'X' } }),
      ),
    ).rejects.toThrow(/GHR_TRAINING_SESSION_CLOSED/);
    // Liste des imports : le responsable formation ne voit que les siens (types formation)
    const jobs = (await b.send('get', I).expect(200)).body.data as { kind: string }[];
    expect(jobs.every((j) => j.kind.startsWith('TRAINING') || j.kind.startsWith('SKILL'))).toBe(
      true,
    );
    const sessionsApi = (await b.send('get', `${T}/sessions`).expect(200)).body;
    expect(JSON.stringify(sessionsApi)).toContain('HIST-EXCEL_AV');
  });
});
