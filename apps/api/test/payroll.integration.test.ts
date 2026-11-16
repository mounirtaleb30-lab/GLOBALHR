/**
 * Paie — socle (ADR-062) : installation du pack Maroc (à valider), brouillon, publication
 * contrôlée par le moteur, version immuable, validation par un expert DIFFÉRENT (séparation
 * des tâches), éléments de paie datés et chiffrés (C3, lecture journalisée), simulation
 * expliquée depuis le dossier ou des entrées saisies, licence et isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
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

const P = '/api/v1/payroll';
const E = '/api/v1/employees';
const O = '/api/v1/organization';
const MODULES = ['leave', 'contract', 'payroll'];

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

type Tenant = Awaited<ReturnType<typeof tenantWithAdmin>>;
const month = () => new Date().toISOString().slice(0, 7);
const errorsOf = (res: { text: string }) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string; path: string }[] };

async function user(t: Tenant, permissions: string[], scopes: object[] = [{ type: 'TENANT' }]) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, account.userId, role.id, scopes);
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return { session, userId: account.userId };
}

/** Client avec la paie, une société marocaine et un collaborateur de 6 ans d'ancienneté */
async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: MODULES });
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
  const hire = async (firstName: string, hireDate = addDays(-2400)) => {
    const res = await t.browser
      .send('post', E, { firstName, lastName: 'Paie', companyId: company, hireDate })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  return { t, company, hire };
}

async function installed(t: Tenant) {
  const res = await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201);
  return res.body as {
    id: string;
    ruleSetId: string;
    version: number;
    status: string;
    content: { components: { code: string; amount?: string }[] };
    issues: unknown[];
  };
}

describe('Règles de paie', () => {
  it('installe le pack Maroc en brouillon « à valider », une seule fois', async () => {
    const { t } = await world();
    const packs = (await t.browser.send('get', `${P}/packs`).expect(200)).body;
    expect(packs).toEqual([expect.objectContaining({ code: 'MA', installed: false })]);
    const draft = await installed(t);
    expect(draft).toMatchObject({ status: 'DRAFT', validationStatus: 'TO_VALIDATE', issues: [] });
    expect(draft.content.components.map((c) => c.code)).toContain('INCOME_TAX');
    await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(409);
    expect((await t.browser.send('get', `${P}/packs`).expect(200)).body).toEqual([
      expect.objectContaining({ installed: true, updateAvailable: false }),
    ]);
    // Mise à jour du pack : nouvelle version reprenant le contenu de la dernière version du pack
    await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: draft.version })
      .expect(200);
    const fromPack = await t.browser
      .send('post', `${P}/rule-sets/${draft.ruleSetId}/drafts`, {
        fromPack: true,
        effectiveFrom: '2026-01-01',
      })
      .expect(201);
    expect(fromPack.body).toMatchObject({ source: 'MA@2025.3', versionNumber: 2, issues: [] });
    await t.browser.send('delete', `${P}/versions/${fromPack.body.id}`).expect(204);
    const sets = (await t.browser.send('get', `${P}/rule-sets`).expect(200)).body;
    expect(sets).toEqual([
      expect.objectContaining({ countryCode: 'MA', currency: 'MAD', sourcePack: 'MA@2025.3' }),
    ]);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.pack_installed')
      .expect(200);
    expect(audit.body.data).toHaveLength(1);
  });

  it('publie après contrôle du moteur ; la version publiée est immuable', async () => {
    const { t } = await world();
    const draft = await installed(t);
    const detail = (await t.browser.send('get', `${P}/versions/${draft.id}`).expect(200)).body;

    // Brouillon enregistré avec un cycle : accepté (édition en cours), publication refusée
    const broken = structuredClone(detail.content);
    const net = broken.components.find((c: { code: string }) => c.code === 'NET_TAXABLE');
    net.amount = 'INCOME_TAX + 1';
    const saved = await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content: broken,
        effectiveFrom: '2025-01-01',
        version: detail.version,
      })
      .expect(200);
    expect(saved.body.issues).toEqual([expect.objectContaining({ code: 'CYCLE' })]);
    // Verrouillage optimiste
    await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content: detail.content,
        effectiveFrom: '2025-01-01',
        version: detail.version,
      })
      .expect(409);
    const refused = await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: saved.body.version })
      .expect(422);
    expect(errorsOf(refused)).toMatchObject({
      code: ErrorCode.PAYROLL_DEFINITION_INVALID,
      errors: [expect.objectContaining({ code: 'CYCLE' })],
    });
    // Date d'effet : un 1er du mois
    await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content: detail.content,
        effectiveFrom: '2025-01-15',
        version: saved.body.version,
      })
      .expect(400);

    const fixed = await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content: detail.content,
        effectiveFrom: '2025-01-01',
        version: saved.body.version,
      })
      .expect(200);
    const published = await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: fixed.body.version })
      .expect(200);
    expect(published.body).toMatchObject({ status: 'PUBLISHED', validationStatus: 'TO_VALIDATE' });
    await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content: detail.content,
        effectiveFrom: '2025-01-01',
        version: published.body.version,
      })
      .expect(422);
    await t.browser.send('delete', `${P}/versions/${draft.id}`).expect(422);
  });

  it('validation par un expert distinct du publieur et de l’auteur (séparation des tâches)', async () => {
    const { t } = await world();
    const draft = await installed(t);
    const published = (
      await t.browser
        .send('post', `${P}/versions/${draft.id}/publish`, { version: draft.version })
        .expect(200)
    ).body;
    const comment = 'Taux CNSS, AMO, IR 2025 vérifiés ligne à ligne.';
    const own = await t.browser
      .send('post', `${P}/versions/${draft.id}/validate`, { version: published.version, comment })
      .expect(403);
    expect(errorsOf(own).code).toBe(ErrorCode.SOD_VIOLATION);

    // Un lecteur ne publie ni ne valide
    const reader = await user(t, ['payroll.rules:read']);
    await reader.session.send('get', `${P}/versions/${draft.id}`).expect(200);
    await reader.session
      .send('post', `${P}/versions/${draft.id}/validate`, { version: published.version, comment })
      .expect(403);

    const expert = await user(t, ['payroll.rules:read', 'payroll.rules:validate']);
    await expert.session
      .send('post', `${P}/versions/${draft.id}/validate`, {
        version: published.version,
        comment: 'court',
      })
      .expect(400);
    const validated = await expert.session
      .send('post', `${P}/versions/${draft.id}/validate`, { version: published.version, comment })
      .expect(200);
    expect(validated.body).toMatchObject({
      validationStatus: 'VALIDATED',
      validatedBy: { id: expert.userId },
      validationComment: comment,
    });
    await expert.session
      .send('post', `${P}/versions/${draft.id}/validate`, {
        version: validated.body.version,
        comment,
      })
      .expect(422);
  });

  it('un nouveau brouillon de même date d’effet remplace la version publiée (retirée)', async () => {
    const { t } = await world();
    const first = await installed(t);
    await t.browser
      .send('post', `${P}/versions/${first.id}/publish`, { version: first.version })
      .expect(200);
    const draft = (
      await t.browser
        .send('post', `${P}/rule-sets/${first.ruleSetId}/drafts`, { effectiveFrom: '2025-01-01' })
        .expect(201)
    ).body;
    expect(draft).toMatchObject({ versionNumber: 2, source: 'v1', status: 'DRAFT' });
    await t.browser
      .send('post', `${P}/rule-sets/${first.ruleSetId}/drafts`, { effectiveFrom: '2026-01-01' })
      .expect(409);
    await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: draft.version })
      .expect(200);
    const set = (await t.browser.send('get', `${P}/rule-sets`).expect(200)).body[0];
    expect(
      set.versions.map((v: { versionNumber: number; status: string }) => [
        v.versionNumber,
        v.status,
      ]),
    ).toEqual([
      [2, 'PUBLISHED'],
      [1, 'RETIRED'],
    ]);
  });
});

describe('Éléments de paie du dossier (C3)', () => {
  it('datés, chiffrés, lus avec journalisation ; seule la dernière situation se corrige', async () => {
    const { t, hire } = await world();
    const amina = await hire('Amina', addDays(-200));
    const url = `${P}/employments/${amina.employmentId}/pay-profiles`;
    const base = { currency: 'MAD', dependents: 2, pensionRate: '0' };
    await t.browser
      .send('post', url, { ...base, validFrom: addDays(-300), baseSalary: '8000' })
      .expect(400);
    const first = await t.browser
      .send('post', url, { ...base, validFrom: addDays(-200), baseSalary: '8000.50' })
      .expect(201);
    expect(first.body).toMatchObject({ baseSalary: '8000.50', dependents: 2, validTo: null });
    await t.browser
      .send('post', url, { ...base, validFrom: addDays(-200), baseSalary: '9000' })
      .expect(409);
    await t.browser
      .send('post', url, { ...base, validFrom: addDays(-10), baseSalary: '-5' })
      .expect(400);
    const raise = await t.browser
      .send('post', url, { ...base, validFrom: addDays(-10), baseSalary: '9000' })
      .expect(201);

    const list = (await t.browser.send('get', url).expect(200)).body;
    expect(
      list.map((p: { baseSalary: string; validTo: string | null }) => [p.baseSalary, p.validTo]),
    ).toEqual([
      ['9000', null],
      ['8000.50', addDays(-10)],
    ]);
    const reads = await t.browser
      .send('get', '/api/v1/audit/logs?action=employee.sensitive_read')
      .expect(200);
    expect(reads.body.data.length).toBeGreaterThan(0);
    // Le montant n'apparaît jamais dans le journal
    const created = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.pay_profile_created')
      .expect(200);
    expect(JSON.stringify(created.body)).not.toContain('8000.50');

    // Correction : seule la dernière se supprime ; la précédente est rouverte
    await t.browser.send('delete', `${url}/${first.body.id}`).expect(409);
    await t.browser.send('delete', `${url}/${raise.body.id}`).expect(204);
    const after = (await t.browser.send('get', url).expect(200)).body;
    expect(after).toEqual([expect.objectContaining({ baseSalary: '8000.50', validTo: null })]);
  });

  it('droits : lecture C3 exigée ; périmètre de la permission respecté', async () => {
    const { t, hire } = await world();
    const amina = await hire('Amina');
    const url = `${P}/employments/${amina.employmentId}/pay-profiles`;
    // Lecture C1 seulement : le dossier est visible, ses éléments de paie non
    const hr = await user(
      t,
      ['employee.record:read', 'payroll.profile:manage'],
      [{ type: 'TENANT' }],
    );
    await hr.session.send('get', url).expect(403);
    // Gestion limitée à une autre société : le contrat est hors périmètre
    const other = (
      await t.browser
        .send('post', `${O}/companies`, {
          code: 'MA02',
          legalName: 'MA02 SA',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: addDays(-4000),
        })
        .expect(201)
    ).body.id as string;
    const scoped = await user(t, ['payroll.profile:manage'], [{ type: 'COMPANY', refId: other }]);
    await scoped.session
      .send('post', url, {
        validFrom: addDays(-10),
        baseSalary: '5000',
        currency: 'MAD',
        dependents: 0,
        pensionRate: '0',
      })
      .expect(404);
  });
});

describe('Simulation d’un bulletin', () => {
  it('depuis le dossier : entrées EMPLOYEE fournies par la plateforme, explication, audit', async () => {
    const { t, hire } = await world();
    const version = await installed(t);
    const amina = await hire('Amina');
    const simulate = (body: object) => t.browser.send('post', `${P}/simulations`, body);
    const base = { versionId: version.id, period: month(), employmentId: amina.employmentId };

    const missing = await simulate(base).expect(422);
    expect(errorsOf(missing).errors?.[0]?.code).toBe('NO_PAY_PROFILE');

    await t.browser
      .send('post', `${P}/employments/${amina.employmentId}/pay-profiles`, {
        validFrom: addDays(-2400),
        baseSalary: '8000',
        currency: 'MAD',
        dependents: 2,
        pensionRate: '0',
      })
      .expect(201);
    const res = await simulate({ ...base, trace: true }).expect(200);
    // Cas 1 des cas de référence (docs/payroll/cas-tests-maroc.md)
    expect(res.body.totals).toMatchObject({
      GROSS: '8800.00',
      EMPLOYEE_CONTRIBUTIONS: '467.68',
      TAXES: '309.79',
      NET_PAY: '8022.53',
      EMPLOYER_COST: '10404.48',
    });
    expect(res.body.inputs).toMatchObject({
      BASE_SALARY: '8000',
      SENIORITY_YEARS: '6',
      DEPENDENTS: '2',
    });
    expect(res.body.warnings).toEqual(['DRAFT']);
    const cnss = res.body.lines.find((l: { code: string }) => l.code === 'CNSS');
    expect(cnss).toMatchObject({
      label: expect.objectContaining({ fr: 'CNSS — prestations sociales' }),
      base: '6000.00',
      baseBeforeCeiling: '8800.00',
      employeeAmount: '268.80',
      employerAmount: '538.80',
    });
    expect(cnss.explanation.steps[0].trace.length).toBeGreaterThan(0);

    // Les données du dossier ne se surchargent pas ; une entrée inconnue est refusée
    await simulate({ ...base, inputs: { BASE_SALARY: '1' } }).expect(400);
    const unknown = await simulate({ ...base, inputs: { NOPE: '1' } }).expect(422);
    expect(errorsOf(unknown).errors?.[0]?.code).toBe('UNKNOWN_INPUT');
    // Variables du mois : heures supplémentaires
    const overtime = await simulate({ ...base, inputs: { OVERTIME_HOURS_25: '10' } }).expect(200);
    expect(overtime.body.lines.map((l: { code: string }) => l.code)).toContain('OVERTIME');

    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.simulation_run')
      .expect(200);
    expect(audit.body.data.length).toBe(2);
  });

  it('à partir d’entrées saisies (sans dossier) ; une entrée obligatoire manque', async () => {
    const { t } = await world();
    const version = await installed(t);
    const officer = await user(t, ['payroll.simulation:run', 'payroll.rules:read']);
    const res = await officer.session
      .send('post', `${P}/simulations`, {
        versionId: version.id,
        period: month(),
        inputs: {
          BASE_SALARY: '30000',
          SENIORITY_YEARS: '22',
          DEPENDENTS: '8',
          CIMR_RATE: '0.06',
          OVERTIME_HOURS_25: '10',
          BONUS: '2000',
          BENEFIT_IN_KIND: '500',
          SALARY_ADVANCE: '1000',
        },
      })
      .expect(200);
    expect(res.body.totals).toMatchObject({ NET_PAY: '25556.42', EMPLOYER_COST: '49529.30' });
    const missing = await officer.session
      .send('post', `${P}/simulations`, { versionId: version.id, period: month(), inputs: {} })
      .expect(422);
    expect(errorsOf(missing)).toMatchObject({
      code: ErrorCode.PAYROLL_CALCULATION_FAILED,
      errors: [{ code: 'MISSING_INPUT', path: 'BASE_SALARY' }],
    });
  });

  it('simulation d’un contrat : périmètre ET lecture C3 exigés', async () => {
    const { t, hire } = await world();
    const version = await installed(t);
    const amina = await hire('Amina');
    const officer = await user(t, ['payroll.simulation:run', 'employee.record:read']);
    await officer.session
      .send('post', `${P}/simulations`, {
        versionId: version.id,
        period: month(),
        employmentId: amina.employmentId,
      })
      .expect(404);
  });
});

describe('Licence et isolation (ISO-05)', () => {
  it('module non activé : refus ; autre client : introuvable', async () => {
    const plain = await tenantWithAdmin(app, superadmin);
    const res = await plain.browser.send('get', `${P}/rule-sets`).expect(403);
    expect(errorsOf(res).code).toBe(ErrorCode.MODULE_DISABLED);

    const { t } = await world();
    const version = await installed(t);
    const { t: other } = await world();
    await other.browser.send('get', `${P}/versions/${version.id}`).expect(404);
    await other.browser
      .send('post', `${P}/versions/${version.id}/publish`, { version: version.version })
      .expect(404);
    await other.browser
      .send('post', `${P}/simulations`, { versionId: version.id, period: month(), inputs: {} })
      .expect(404);
    expect((await other.browser.send('get', `${P}/rule-sets`).expect(200)).body).toEqual([]);
  });
});
