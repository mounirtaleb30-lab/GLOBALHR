/**
 * Imports de masse (T5-05, ADR-056) : lecture CSV / XLSX, refus global d'un fichier
 * inexploitable, simulation sans effet (vraies règles, dépendances entre lignes), exécution
 * ligne par ligne avec les droits de l'auteur, rapport d'anomalies, relance des échecs,
 * reprise d'un import interrompu, annulation, purge des valeurs, isolation entre clients.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { type PrismaClient, createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { ImportRunner } from '../src/modules/imports/import-runner.js';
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

type Job = { id: string; status: string; counts: Record<string, number>; error: string | null };
const json = <T>(res: request.Response) =>
  (Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body) as T;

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

const csv = (lines: string[]) => Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8');

function upload(b: Browser, kind: string, content: Buffer, name = 'import.csv') {
  return b.binary('post', `${I}?kind=${kind}`, content, {
    'X-File-Name': encodeURIComponent(name),
  });
}

/** Attend un statut de l'import (le moteur tourne en arrière-plan) */
async function waitFor(b: Browser, id: string, statuses: string[]): Promise<Job> {
  for (let i = 0; i < 150; i++) {
    const job = (await b.send('get', `${I}/${id}`).expect(200)).body as Job;
    if (statuses.includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`import ${id} never reached ${statuses.join('/')}`);
}

async function imported(b: Browser, kind: string, content: Buffer, name?: string) {
  const created = json<Job>(await upload(b, kind, content, name).expect(201));
  return waitFor(b, created.id, ['SIMULATED', 'FAILED']);
}

async function rows(b: Browser, id: string) {
  return (await b.send('get', `${I}/${id}/rows?limit=200`).expect(200)).body.data as {
    rowNumber: number;
    label: string;
    status: string;
    errors: { column: string | null; code: string }[];
    entityId: string | null;
  }[];
}

async function world() {
  const t = await tenantWithAdmin(app, superadmin);
  const company = (
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: addDays(-800),
      })
      .expect(201)
  ).body.id as string;
  await t.browser
    .send('post', `${O}/unit-types`, { code: 'DIR', labels: { fr: 'Direction' }, rank: 1 })
    .expect(201);
  await t.browser
    .send('post', `${O}/unit-types`, { code: 'DEP', labels: { fr: 'Département' }, rank: 2 })
    .expect(201);
  return { t, company };
}

describe('Fichier', () => {
  it('refuse globalement un fichier inexploitable, sans rien créer', async () => {
    const { t } = await world();
    const bad = async (content: Buffer, code: string) => {
      const res = await upload(t.browser, 'JOBS', content);
      expect(res.status).toBe(422);
      const body = json<{ code: string; errors: { code: string; path: string }[] }>(res);
      expect(body.code).toBe(ErrorCode.IMPORT_FILE_INVALID);
      expect(body.errors.map((e) => e.code)).toContain(code);
    };
    await bad(csv(['code;label_fr;couleur', 'A;B;rouge']), 'UNKNOWN_COLUMN');
    await bad(csv(['label_fr', 'Chargé']), 'MISSING_COLUMN');
    await bad(csv(['code;label_fr']), 'NO_ROWS');
    await bad(csv(['code;code;label_fr', 'A;A;B']), 'DUPLICATE_COLUMN');
    expect((await t.browser.send('get', I).expect(200)).body.data).toEqual([]);
    // Sans le droit d'import : refus
    const account = await inviteAndActivate(app, t.browser, t.slug);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    await upload(session, 'JOBS', csv(['code;label_fr', 'A;B'])).expect(403);
  });
});

describe('Référentiels', () => {
  it('simule sans rien créer, puis exécute les lignes valides (CSV Windows-1252, « ; »)', async () => {
    const { t } = await world();
    // Export Excel français : point-virgule et accents en Windows-1252
    const content = Buffer.from(
      'Code;Label FR;label_en\r\nCHARGE_RH;Chargé RH;HR officer\r\nCOMPTABLE;;\r\nCHARGE_RH;Doublon;\r\n;\r\nPAIE;Gestionnaire paie;\r\n',
      'latin1',
    );
    const job = await imported(t.browser, 'JOBS', content, 'postes.csv');
    expect(job.counts).toMatchObject({ VALID: 2, INVALID: 2 });
    // La simulation n'a rien laissé
    expect((await t.browser.send('get', `${O}/jobs`).expect(200)).body).toEqual([]);
    const list = await rows(t.browser, job.id);
    expect(list.map((r) => [r.rowNumber, r.status])).toEqual([
      [2, 'VALID'],
      [3, 'INVALID'],
      [4, 'INVALID'],
      [6, 'VALID'],
    ]);
    expect(list[0]!.label).toBe('CHARGE_RH — Chargé RH');
    expect(list[1]!.errors[0]).toMatchObject({ column: 'label_fr' });
    // Doublon dans le fichier : détecté car la simulation rejoue tout le fichier
    expect(list[2]!.errors[0]!.code).toBe(ErrorCode.CONFLICT);

    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    const done = await waitFor(t.browser, job.id, ['COMPLETED', 'COMPLETED_WITH_ERRORS']);
    expect(done).toMatchObject({ status: 'COMPLETED', counts: { APPLIED: 2, SKIPPED: 2 } });
    // L'auteur est prévenu de la fin de la simulation puis de l'import (ADR-066)
    const notices = (await t.browser.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string; body: string; link: string }[];
    expect(notices.map((n) => n.eventType)).toEqual(
      expect.arrayContaining(['import.simulated', 'import.completed']),
    );
    const completed = notices.find((n) => n.eventType === 'import.completed')!;
    expect(completed.link).toBe(`/app/imports/${job.id}`);
    expect(completed.body).toContain('2 lignes appliquées, 2 en erreur, sur 4');
    const jobs = (await t.browser.send('get', `${O}/jobs`).expect(200)).body as {
      code: string;
      labels: Record<string, string>;
    }[];
    expect(jobs.map((j) => j.code).sort()).toEqual(['CHARGE_RH', 'PAIE']);
    expect(jobs.find((j) => j.code === 'CHARGE_RH')!.labels).toEqual({
      fr: 'Chargé RH',
      en: 'HR officer',
    });
    await t.browser.send('post', `${I}/${job.id}/run`).expect(409);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=job.created&limit=10')
      .expect(200);
    expect(audit.body.data).toHaveLength(2);
  });

  it('importe types de contrat, motifs de départ et types de document', async () => {
    const { t } = await world();
    const run = async (kind: string, lines: string[]) => {
      const job = await imported(t.browser, kind, csv(lines));
      await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
      return waitFor(t.browser, job.id, ['COMPLETED', 'COMPLETED_WITH_ERRORS']);
    };
    expect(
      (
        await run('CONTRACT_TYPES', [
          'code,label_fr,fixed_term',
          'CDI,Indéterminée,non',
          'CDD,Déterminée,oui',
          'X,Faux,peut-être',
        ])
      ).counts,
    ).toMatchObject({ APPLIED: 2, SKIPPED: 1 });
    expect(
      (
        await run('TERMINATION_REASONS', [
          'code;label_fr;country_code',
          'DEMISSION;Démission;',
          'RUPTURE;Rupture;ma',
        ])
      ).counts,
    ).toMatchObject({ APPLIED: 2 });
    expect(
      (
        await run('DOCUMENT_TYPES', [
          'code;label_fr;default_confidentiality;requires_expiry',
          'SEJOUR;Titre de séjour;c2;oui',
        ])
      ).counts,
    ).toMatchObject({ APPLIED: 1 });
    const types = (
      await t.browser.send('get', '/api/v1/employee-settings/contract-types').expect(200)
    ).body as { code: string; isFixedTerm: boolean }[];
    expect(types.find((x) => x.code === 'CDD')!.isFixedTerm).toBe(true);
    const reasons = (
      await t.browser.send('get', '/api/v1/employee-settings/termination-reasons').expect(200)
    ).body as { code: string; countryCode: string | null }[];
    expect(reasons.find((x) => x.code === 'RUPTURE')!.countryCode).toBe('MA');
    const docTypes = (
      await t.browser.send('get', '/api/v1/employee-settings/document-types').expect(200)
    ).body;
    expect(docTypes[0]).toMatchObject({
      code: 'SEJOUR',
      defaultConfidentiality: 'C2',
      requiresExpiry: true,
    });
  });
});

describe('Structure et collaborateurs', () => {
  it('importe une structure dont les unités dépendent de lignes précédentes', async () => {
    const { t, company } = await world();
    const job = await imported(
      t.browser,
      'ORG_UNITS',
      csv([
        'company_code;code;label_fr;unit_type_code;parent_code;valid_from',
        `MA01;DG;Direction générale;DIR;;${addDays(-400)}`,
        `MA01;RH;Ressources humaines;DEP;DG;${addDays(-400)}`,
        `MA01;FIN;Finances;INCONNU;DG;${addDays(-400)}`,
        `XX99;ZZ;Société inconnue;DEP;;${addDays(-400)}`,
        // Date au format français JJ/MM/AAAA
        `MA01;PAIE;Paie;DEP;RH;${addDays(-300).split('-').reverse().join('/')}`,
      ]),
    );
    const list = await rows(t.browser, job.id);
    expect(
      list.map((r) => r.status),
      JSON.stringify(list),
    ).toEqual(['VALID', 'VALID', 'INVALID', 'INVALID', 'VALID']);
    expect(list[2]!.errors[0]).toMatchObject({
      column: 'unit_type_code',
      code: 'UNKNOWN_REFERENCE',
    });
    expect(list[3]!.errors[0]).toMatchObject({ column: 'company_code', code: 'UNKNOWN_REFERENCE' });
    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    await waitFor(t.browser, job.id, ['COMPLETED']);
    const tree = (await t.browser.send('get', `${O}/units/tree?companyId=${company}`).expect(200))
      .body as { nodes: { code: string; depth: number }[] };
    expect(tree.nodes.map((n) => [n.code, n.depth])).toEqual([
      ['DG', 0],
      ['RH', 1],
      ['PAIE', 2],
    ]);
  });

  it('embauche depuis Excel (matricules repris, manager du même fichier), puis change les affectations', async () => {
    const { t, company } = await world();
    await t.browser
      .send('post', `${O}/units`, {
        companyId: company,
        code: 'RH',
        labels: { fr: 'RH' },
        unitTypeId: (await t.browser.send('get', `${O}/unit-types`).expect(200)).body[0].id,
        parentId: null,
        validFrom: addDays(-700),
      })
      .expect(201);
    await t.browser.send('post', `${O}/jobs`, { code: 'DRH', labels: { fr: 'DRH' } }).expect(201);
    await t.browser
      .send('post', '/api/v1/employee-settings/contract-types', {
        code: 'CDI',
        labels: { fr: 'CDI' },
        isFixedTerm: false,
      })
      .expect(201);

    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Collaborateurs');
    sheet.addRow([
      'company_code',
      'employee_number',
      'first_name',
      'last_name',
      'birth_date',
      'hire_date',
      'unit_code',
      'job_code',
      'manager_employee_number',
      'fte',
      'contract_type_code',
    ]);
    sheet.addRow([
      'MA01',
      '000100',
      'Nadia',
      'Alami',
      new Date('1985-03-02T00:00:00Z'),
      new Date(`${addDays(-500)}T00:00:00Z`),
      'RH',
      'DRH',
      '',
      1,
      'CDI',
    ]);
    sheet.addRow([
      'MA01',
      '000101',
      'Karim',
      'Tazi',
      '',
      addDays(-300),
      'RH',
      '',
      '000100',
      '80%',
      'CDI',
    ]);
    sheet.addRow(['MA01', '', 'Sans', 'Date', '', '31/02/2024', '', '', '', '', '']);
    sheet.addRow(['MA01', '', 'Poste', 'Inconnu', '', addDays(-10), '', 'INCONNU', '', '', '']);
    const job = await imported(
      t.browser,
      'EMPLOYEES',
      Buffer.from(await book.xlsx.writeBuffer()),
      'embauches.xlsx',
    );
    const list = await rows(t.browser, job.id);
    expect(
      list.map((r) => r.status),
      JSON.stringify(list),
    ).toEqual(['VALID', 'VALID', 'INVALID', 'INVALID']);
    expect(list[0]!.label).toBe('MA01 · 000100 · Nadia Alami');
    expect(list[2]!.errors[0]).toMatchObject({ column: 'hire_date', code: 'INVALID_DATE' });
    expect(list[3]!.errors[0]).toMatchObject({ column: 'job_code', code: 'UNKNOWN_REFERENCE' });
    // Rien n'a été embauché par la simulation
    expect((await t.browser.send('get', E).expect(200)).body.data).toEqual([]);

    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    await waitFor(t.browser, job.id, ['COMPLETED']);
    const applied = await rows(t.browser, job.id);
    const karim = (await t.browser.send('get', `${E}/${applied[1]!.entityId}`).expect(200)).body;
    expect(karim.employments[0]).toMatchObject({ employeeNumber: '000101' });
    expect(karim.employments[0].assignments[0]).toMatchObject({
      fte: 0.8,
      manager: { displayName: 'Nadia Alami' },
    });
    expect(karim.employments[0].contracts[0].type.code).toBe('CDI');
    const nadia = (await t.browser.send('get', `${E}/${applied[0]!.entityId}`).expect(200)).body;
    expect(nadia.personal.birthDate).toBe('1985-03-02');
    // Les matricules attribués ensuite ne réutilisent pas les matricules repris
    const next = await t.browser
      .send('post', E, {
        firstName: 'Après',
        lastName: 'Import',
        companyId: company,
        hireDate: addDays(-1),
      })
      .expect(201);
    expect(next.body.employments[0].employeeNumber).toBe('000102');

    // Changements datés : temps de travail, retrait du manager (« - »)
    const changes = await imported(
      t.browser,
      'ASSIGNMENT_CHANGES',
      csv([
        'company_code,employee_number,effective_date,manager_employee_number,fte',
        `MA01,000101,${addDays(-30)},-,0.5`,
        `MA01,999999,${addDays(-30)},,0.5`,
        `MA01,000100,${addDays(-30)},,`,
      ]),
    );
    expect((await rows(t.browser, changes.id)).map((r) => [r.status, r.errors[0]?.code])).toEqual([
      ['VALID', undefined],
      ['INVALID', 'UNKNOWN_REFERENCE'],
      ['INVALID', 'NO_CHANGE'],
    ]);
    await t.browser.send('post', `${I}/${changes.id}/run`).expect(200);
    await waitFor(t.browser, changes.id, ['COMPLETED']);
    const after = (await t.browser.send('get', `${E}/${applied[1]!.entityId}`).expect(200)).body;
    expect(after.employments[0].assignments.at(-1)).toMatchObject({
      fte: 0.5,
      manager: null,
      validFrom: addDays(-30),
    });
  });

  it('exécute chaque ligne avec les droits et le périmètre de l’auteur', async () => {
    const { t } = await world();
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'FR01',
        legalName: 'FR01 SAS',
        countryCode: 'FR',
        currencyCode: 'EUR',
        timezone: 'UTC',
        validFrom: addDays(-800),
      })
      .expect(201);
    const companies = (await t.browser.send('get', `${O}/companies`).expect(200)).body.data as {
      id: string;
      code: string;
    }[];
    const ma = companies.find((c) => c.code === 'MA01')!.id;
    const account = await inviteAndActivate(app, t.browser, t.slug);
    // Droit d'import (sans périmètre propre, ADR-039) + gestion des dossiers d'UNE société
    const role = await createRole(t.browser, ['employee.import:manage']);
    await assign(t.browser, account.userId, role.id, [{ type: 'TENANT' }]);
    const records = await createRole(t.browser, [
      'employee.record:read',
      'employee.record:manage',
      'organization.company:read',
    ]);
    await assign(t.browser, account.userId, records.id, [{ type: 'COMPANY', refId: ma }]);
    const hr = new Browser(app);
    await tenantSignIn(hr, account);
    const job = await imported(
      hr,
      'EMPLOYEES',
      csv([
        'company_code;first_name;last_name;hire_date',
        `MA01;Dans;Perimetre;${addDays(-5)}`,
        `FR01;Hors;Perimetre;${addDays(-5)}`,
      ]),
    );
    const scoped = await rows(hr, job.id);
    expect(
      scoped.map((r) => [r.status, r.errors[0]?.code]),
      JSON.stringify(scoped),
    ).toEqual([
      ['VALID', undefined],
      ['INVALID', ErrorCode.FORBIDDEN],
    ]);
    // Droit retiré entre la simulation et l'exécution : l'import s'arrête, rien n'est fait
    await t.browser
      .send('patch', `/api/v1/iam/roles/${role.id}`, { permissions: ['employee.record:read'] })
      .expect(200);
    const hr2 = new Browser(app);
    await tenantSignIn(hr2, account);
    await hr2.send('post', `${I}/${job.id}/run`).expect(403);
    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    const failed = await waitFor(t.browser, job.id, ['FAILED', 'COMPLETED']);
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toMatch(/no longer allowed/);
    expect((await t.browser.send('get', E).expect(200)).body.data).toEqual([]);
  });
});

describe('Reprise, relance, annulation, rapport, purge', () => {
  it('relance les lignes en échec après correction, sans rejouer les lignes appliquées', async () => {
    const { t, company } = await world();
    await t.browser
      .send('post', `${O}/units`, {
        companyId: company,
        code: 'RH',
        labels: { fr: 'RH' },
        unitTypeId: (await t.browser.send('get', `${O}/unit-types`).expect(200)).body[0].id,
        parentId: null,
        validFrom: addDays(-700),
      })
      .expect(201);
    const jobRes = await t.browser
      .send('post', `${O}/jobs`, { code: 'DRH', labels: { fr: 'DRH' } })
      .expect(201);
    const job = await imported(
      t.browser,
      'EMPLOYEES',
      csv([
        'company_code;first_name;last_name;hire_date;job_code',
        `MA01;Avec;Poste;${addDays(-5)};DRH`,
        `MA01;Sans;Poste;${addDays(-5)};`,
      ]),
    );
    expect(job.counts.VALID).toBe(2);
    // Le poste est désactivé après la simulation : la ligne échoue à l'exécution
    await t.browser.send('patch', `${O}/jobs/${jobRes.body.id}`, { isActive: false }).expect(200);
    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    const partial = await waitFor(t.browser, job.id, ['COMPLETED_WITH_ERRORS']);
    expect(partial.counts).toMatchObject({ APPLIED: 1, FAILED: 1 });
    const failedRow = (await rows(t.browser, job.id)).find((r) => r.status === 'FAILED')!;
    expect(failedRow.errors[0]!.code).toBe('JOB_INACTIVE');
    await t.browser.send('patch', `${O}/jobs/${jobRes.body.id}`, { isActive: true }).expect(200);
    await t.browser.send('post', `${I}/${job.id}/retry`).expect(200);
    const done = await waitFor(t.browser, job.id, ['COMPLETED']);
    expect(done.counts).toMatchObject({ APPLIED: 2, FAILED: 0 });
    expect((await t.browser.send('get', E).expect(200)).body.data).toHaveLength(2);

    // Rapport : une ligne par anomalie, protégé contre l'injection de formule
    const formula = await imported(
      t.browser,
      'JOBS',
      csv(['code;label_fr', '=HYPERLINK("http://x");Lien']),
    );
    const report = await t.browser.binary('get', `${I}/${formula.id}/report`).expect(200);
    const text = (report.body as Buffer).toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    // La cellule commence par une apostrophe : jamais interprétée comme une formule
    expect(text).toContain(`"'=HYPERLINK(""http://x"") — Lien"`);
    expect(text).toContain(';INVALID;code;INVALID_VALUE;');
    expect(report.headers['content-disposition']).toContain('rapport.csv');
  });

  it('reprend un import interrompu ; annule ; efface les valeurs après conservation', async () => {
    const { t } = await world();
    // Import abandonné par une autre instance (bail expiré) : repris par la recherche
    const job = await imported(t.browser, 'JOBS', csv(['code;label_fr', 'A1;Un', 'A2;Deux']));
    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    await waitFor(t.browser, job.id, ['COMPLETED']);
    const stuck = await imported(t.browser, 'JOBS', csv(['code;label_fr', 'B1;Trois']));
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.importJob.update({
        where: { id: stuck.id },
        data: {
          status: 'RUNNING',
          lockedBy: 'api-crashed',
          heartbeatAt: new Date(Date.now() - 120_000),
        },
      }),
    );
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.importRow.updateMany({ where: { jobId: stuck.id }, data: { status: 'VALID' } }),
    );
    await app.get(ImportRunner).sweep();
    expect((await waitFor(t.browser, stuck.id, ['COMPLETED'])).counts.APPLIED).toBe(1);

    const cancelled = await imported(t.browser, 'JOBS', csv(['code;label_fr', 'C1;Quatre']));
    const res = await t.browser.send('post', `${I}/${cancelled.id}/cancel`).expect(200);
    expect(res.body).toMatchObject({ status: 'CANCELLED', counts: { SKIPPED: 1 } });
    await t.browser.send('post', `${I}/${cancelled.id}/run`).expect(409);

    // Conservation dépassée : valeurs effacées, libellés et statuts conservés
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.importJob.update({
        where: { id: job.id },
        data: { completedAt: new Date(Date.now() - 40 * 86_400_000) },
      }),
    );
    await app.get(ImportRunner).sweep();
    const purged = await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.importRow.findMany({
        where: { jobId: job.id },
        select: { data: true, label: true, status: true },
      }),
    );
    expect(
      purged.every((r) => JSON.stringify(r.data) === '{}' && r.status === 'APPLIED' && r.label),
    ).toBe(true);
  });

  it('une session d’un autre client ne voit ni ne pilote les imports (ISO-05)', async () => {
    const A = await world();
    const B = await world();
    const job = await imported(A.t.browser, 'JOBS', csv(['code;label_fr', 'S1;Secret']));
    for (const res of [
      B.t.browser.send('get', `${I}/${job.id}`),
      B.t.browser.send('get', `${I}/${job.id}/rows`),
      B.t.browser.binary('get', `${I}/${job.id}/report`),
      B.t.browser.send('post', `${I}/${job.id}/run`),
      B.t.browser.send('post', `${I}/${job.id}/retry`),
      B.t.browser.send('post', `${I}/${job.id}/cancel`),
    ]) {
      expect((await res).status).toBe(404);
    }
    expect((await B.t.browser.send('get', I).expect(200)).body.data).toEqual([]);
    expect((await A.t.browser.send('get', `${I}/${job.id}`).expect(200)).body.status).toBe(
      'SIMULATED',
    );
  });
});
