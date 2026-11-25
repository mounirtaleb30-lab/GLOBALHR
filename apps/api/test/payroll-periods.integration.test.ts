/**
 * Paie réelle (ADR-063) : période par société, variables du mois chiffrées, calcul par lots
 * dans l'API (file d'attente), prorata d'entrée en cours de mois, absences non payées reprises
 * du module Congés, erreurs par salarié, fraîcheur du calcul, clôture (règles validées,
 * séparation des tâches), cumuls annuels, lecture C3, licence et isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const P = '/api/v1/payroll';
const MONTH = '2026-10';
const fr = (v: string) => ({ fr: v });

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();

beforeAll(async () => {
  app = await createApp(
    testConfig({ PAYROLL_RUNNER_ENABLED: 'true', PAYROLL_SWEEP_INTERVAL_MS: '300' }),
  );
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

type Tenant = Awaited<ReturnType<typeof tenantWithAdmin>>;
const problem = (res: { text: string }) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string }[] };
const rule = (res: { text: string }) => problem(res).errors?.[0]?.code;

async function user(t: Tenant, permissions: string[], scopes: object[] = [{ type: 'TENANT' }]) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, account.userId, role.id, scopes);
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return { session, userId: account.userId };
}

/**
 * Société MA01, règles Maroc publiées ; Amina (8 000, 6 ans, 2 enfants), Bilal (9 000, entré
 * le 16 octobre, 1 jour de congé sans solde le 20), Chadi (sans éléments de paie au départ).
 */
async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract', 'payroll'] });
  const company = (
    await t.browser
      .send('post', '/api/v1/organization/companies', {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: '2019-01-01',
      })
      .expect(201)
  ).body.id as string;
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body;
  const version = (
    await t.browser
      .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
      .expect(200)
  ).body as { id: string; version: number };
  const hire = async (firstName: string, hireDate: string) => {
    const res = await t.browser
      .send('post', '/api/v1/employees', {
        firstName,
        lastName: 'Paie',
        companyId: company,
        hireDate,
      })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const profile = (employmentId: string, validFrom: string, baseSalary: string, dependents = 0) =>
    t.browser
      .send('post', `${P}/employments/${employmentId}/pay-profiles`, {
        validFrom,
        baseSalary,
        currency: 'MAD',
        dependents,
        pensionRate: '0',
      })
      .expect(201);
  const amina = await hire('Amina', '2020-01-01');
  const bilal = await hire('Bilal', '2026-10-16');
  const chadi = await hire('Chadi', '2025-03-01');
  await profile(amina.employmentId, '2020-01-01', '8000', 2);
  await profile(bilal.employmentId, '2026-10-16', '9000');

  // Congé sans solde validé (saisie RH directe) : repris automatiquement par la paie
  const S = '/api/v1/leave/settings';
  await t.browser
    .send('post', `${S}/schedules`, {
      code: 'STD',
      labels: fr('Standard'),
      days: [1, 1, 1, 1, 1, 0, 0],
      isDefault: true,
    })
    .expect(201);
  await t.browser
    .send('post', `${S}/calendars`, {
      code: 'MA',
      labels: fr('Maroc'),
      countryCode: 'MA',
      isDefault: true,
    })
    .expect(201);
  const unpaid = (
    await t.browser
      .send('post', `${S}/types`, {
        code: 'SS',
        labels: fr('Sans solde'),
        category: 'UNPAID',
        isPaid: false,
      })
      .expect(201)
  ).body.id as string;
  await t.browser
    .send('post', '/api/v1/leave/requests', {
      employmentId: bilal.employmentId,
      leaveTypeId: unpaid,
      startDate: '2026-10-20',
      endDate: '2026-10-20',
    })
    .expect(201);

  const period = (
    await t.browser.send('post', `${P}/periods`, { companyId: company, period: MONTH }).expect(201)
  ).body as { id: string };
  return { t, company, version, amina, bilal, chadi, period: period.id, profile };
}

/** Attend la fin du calcul (traité en arrière-plan par l'API) */
async function settle(t: Tenant, periodId: string) {
  for (let i = 0; i < 150; i += 1) {
    const p = (await t.browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
    if (p.lastRun && !['QUEUED', 'RUNNING'].includes(p.lastRun.status)) return p;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The payroll run did not finish');
}

describe('Périodes et variables du mois', () => {
  it('ouvre une période par société et par mois ; refuse un pays sans règles', async () => {
    const { t, company, period } = await world();
    await t.browser.send('post', `${P}/periods`, { companyId: company, period: MONTH }).expect(409);
    const detail = (await t.browser.send('get', `${P}/periods/${period}`).expect(200)).body;
    expect(detail).toMatchObject({
      status: 'OPEN',
      currency: 'MAD',
      inForce: { versionNumber: 1, validationStatus: 'TO_VALIDATE' },
      lastRun: null,
      stale: false,
    });
    const france = (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code: 'FR01',
          legalName: 'FR01 SAS',
          countryCode: 'FR',
          currencyCode: 'EUR',
          timezone: 'UTC',
          validFrom: '2019-01-01',
        })
        .expect(201)
    ).body.id as string;
    const refused = await t.browser
      .send('post', `${P}/periods`, { companyId: france, period: MONTH })
      .expect(422);
    expect(rule(refused)).toBe('NO_RULE_SET');
  });

  it('variables chiffrées : seules celles du mois, valeurs contrôlées, contrats de la période', async () => {
    const { t, chadi, period } = await world();
    const url = `${P}/periods/${period}/variables`;
    const saved = await t.browser
      .send('put', url, { employmentId: chadi.employmentId, values: { BONUS: '500' } })
      .expect(200);
    expect(saved.body).toEqual({ BONUS: '500' });
    expect(
      rule(
        await t.browser
          .send('put', url, { employmentId: chadi.employmentId, values: { BASE_SALARY: '1' } })
          .expect(422),
      ),
    ).toBe('VARIABLE_NOT_ALLOWED');
    await t.browser
      .send('put', url, { employmentId: chadi.employmentId, values: { BONUS: 'cinq' } })
      .expect(400);
    const employees = (await t.browser.send('get', `${P}/periods/${period}/employees`).expect(200))
      .body as { displayName: string; variables: Record<string, string> | null }[];
    expect(employees.map((e) => e.displayName)).toEqual(['Amina Paie', 'Bilal Paie', 'Chadi Paie']);
    expect(employees.find((e) => e.displayName === 'Chadi Paie')?.variables).toEqual({
      BONUS: '500',
    });
    // Effacement
    const cleared = await t.browser
      .send('put', url, { employmentId: chadi.employmentId, values: { BONUS: null } })
      .expect(200);
    expect(cleared.body).toEqual({});
    // Le montant n'est jamais journalisé
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.variables_changed&limit=10')
      .expect(200);
    expect(JSON.stringify(audit.body)).not.toContain('500');
  });
});

describe('Calcul par lots et clôture', () => {
  it('calcule chaque contrat (prorata, congés, variables), signale les erreurs, puis clôture', async () => {
    const { t, amina, bilal, chadi, period, version, profile } = await world();
    const expert = await user(t, [
      'employee.record:read',
      'employee.record:read_restricted',
      'payroll.rules:read',
      'payroll.rules:validate',
      'payroll.period:close',
    ]);
    await t.browser
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: chadi.employmentId,
        values: { BONUS: '500' },
      })
      .expect(200);

    // 1er calcul : Chadi n'a pas d'éléments de paie → calcul terminé avec erreurs
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    let detail = await settle(t, period);
    expect(detail.lastRun).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      total: 3,
      processed: 3,
      failed: 1,
    });
    const employees = (await t.browser.send('get', `${P}/periods/${period}/employees`).expect(200))
      .body as { employmentId: string; result: { status: string; errorCode: string | null } }[];
    expect(employees.find((e) => e.employmentId === chadi.employmentId)?.result).toMatchObject({
      status: 'ERROR',
      errorCode: 'NO_PAY_PROFILE',
    });
    expect(
      rule(
        await expert.session
          .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
          .expect(422),
      ),
    ).toBe('RUN_HAS_ERRORS');

    // Correction du dossier : le calcul n'est plus à jour ; un second calcul aboutit
    await profile(chadi.employmentId, '2025-03-01', '5000');
    expect((await t.browser.send('get', `${P}/periods/${period}`).expect(200)).body.stale).toBe(
      true,
    );
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    detail = await settle(t, period);
    expect(detail.lastRun).toMatchObject({ status: 'COMPLETED', failed: 0 });
    expect(detail.stale).toBe(false);

    const results = (await t.browser.send('get', `${P}/periods/${period}/results`).expect(200))
      .body as { id: string; employmentId: string; totals: Record<string, string> }[];
    const of = (employmentId: string) => results.find((r) => r.employmentId === employmentId)!;
    // Cas 1 des cas de référence : 8 000, 6 ans, 2 personnes à charge
    expect(of(amina.employmentId).totals).toMatchObject({ GROSS: '8800.00', NET_PAY: '8022.53' });

    // Bilal : prorata 16 / 31 jours, 1 jour de congé sans solde repris du module Congés
    const bilalSlip = (
      await t.browser
        .send('get', `${P}/periods/${period}/results/${of(bilal.employmentId).id}`)
        .expect(200)
    ).body;
    expect(bilalSlip.inputs).toMatchObject({
      PERIOD_DAYS: '31',
      EMPLOYED_DAYS: '16',
      LEAVE_UNPAID_DAYS: '1',
    });
    expect(bilalSlip.origins).toMatchObject({
      BASE_SALARY: 'RECORD',
      LEAVE_UNPAID_DAYS: 'LEAVE',
      BONUS: 'DEFAULT',
    });
    const amount = (code: string) =>
      bilalSlip.lines.find((l: { code: string }) => l.code === code)?.employeeAmount;
    expect(amount('SALARY_BASE')).toBe('4645.16');
    expect(amount('UNPAID_ABSENCE')).toBe('-346.15');

    const chadiSlip = (
      await t.browser
        .send('get', `${P}/periods/${period}/results/${of(chadi.employmentId).id}`)
        .expect(200)
    ).body;
    expect(chadiSlip.origins.BONUS).toBe('VARIABLE');
    expect(
      chadiSlip.lines.find((l: { code: string }) => l.code === 'EXCEPTIONAL_BONUS')?.employeeAmount,
    ).toBe('500.00');

    // Clôture : préparateur ≠ valideur, puis succès (validation des règles : facultative)
    const runId = detail.lastRun.id as string;
    await expert.session
      .send('post', `${P}/versions/${version.id}/validate`, {
        version: version.version,
        comment: 'Pack Maroc vérifié ligne à ligne (cas de référence).',
      })
      .expect(200);
    const own = await t.browser.send('post', `${P}/periods/${period}/close`, { runId }).expect(403);
    expect(problem(own).code).toBe(ErrorCode.SOD_VIOLATION);
    const closed = await expert.session
      .send('post', `${P}/periods/${period}/close`, { runId })
      .expect(200);
    expect(closed.body).toMatchObject({ status: 'CLOSED', closedBy: { id: expert.userId } });

    // Période clôturée : immuable
    expect(
      rule(
        await t.browser
          .send('put', `${P}/periods/${period}/variables`, {
            employmentId: amina.employmentId,
            values: { BONUS: '1' },
          })
          .expect(422),
      ),
    ).toBe('PERIOD_CLOSED');
    expect(rule(await t.browser.send('post', `${P}/periods/${period}/runs`).expect(422))).toBe(
      'PERIOD_CLOSED',
    );

    // Cumuls annuels alimentés une fois
    const cumulatives = (
      await t.browser.send('get', `${P}/employments/${amina.employmentId}/cumulatives`).expect(200)
    ).body;
    expect(cumulatives).toEqual([
      expect.objectContaining({
        year: 2026,
        periods: [MONTH],
        totals: expect.objectContaining({ NET_PAY: '8022.53', GROSS: '8800.00' }),
      }),
    ]);
    expect(cumulatives[0].components.CNSS).toEqual({ employee: '268.80', employer: '538.80' });
  });

  it('un calcul n’est plus à jour après une variable ; un seul calcul à la fois', async () => {
    const { t, amina, chadi, period, version, profile } = await world();
    const closer = await user(t, [
      'employee.record:read_restricted',
      'payroll.period:close',
      'payroll.rules:read',
      'payroll.rules:validate',
    ]);
    await closer.session
      .send('post', `${P}/versions/${version.id}/validate`, {
        version: version.version,
        comment: 'Pack Maroc vérifié ligne à ligne (cas de référence).',
      })
      .expect(200);
    await profile(chadi.employmentId, '2025-03-01', '5000');
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    // Un seul calcul en attente ou en cours par période
    const second = await t.browser.send('post', `${P}/periods/${period}/runs`);
    if (second.status !== 201) expect(rule(second)).toBe('RUN_IN_PROGRESS');
    const detail = await settle(t, period);
    expect(detail.lastRun.status).toBe('COMPLETED');
    await t.browser
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: amina.employmentId,
        values: { OVERTIME_HOURS_25: '4' },
      })
      .expect(200);
    const stale = (await t.browser.send('get', `${P}/periods/${period}`).expect(200)).body;
    expect(stale.stale).toBe(true);
    expect(
      rule(
        await closer.session
          .send('post', `${P}/periods/${period}/close`, { runId: detail.lastRun.id })
          .expect(422),
      ),
    ).toBe('RUN_STALE');
  });
});

describe('Éléments récurrents du collaborateur et rubriques désactivées', () => {
  it('primes propres au collaborateur (chiffrées, datées), reprises par le calcul', async () => {
    const { t, amina, period } = await world();
    const url = `${P}/employments/${amina.employmentId}/pay-items`;
    const empty = (await t.browser.send('get', url).expect(200)).body;
    expect(empty.items).toEqual([]);
    expect(empty.available.map((a: { code: string }) => a.code)).toEqual([
      'TRANSPORT_ALLOWANCE',
      'MEAL_ALLOWANCE',
      'TRAVEL_ALLOWANCE',
      'REPRESENTATION_ALLOWANCE',
    ]);
    // Code inconnu des règles : refusé
    await t.browser
      .send('post', url, { code: 'BONUS', validFrom: '2026-01-01', amount: '100' })
      .expect(400);
    const transport = await t.browser
      .send('post', url, { code: 'TRANSPORT_ALLOWANCE', validFrom: '2026-01-01', amount: '600' })
      .expect(201);
    expect(transport.body).toMatchObject({
      amount: '600',
      validTo: null,
      label: expect.objectContaining({ fr: 'Prime de transport' }),
    });
    await t.browser
      .send('post', url, { code: 'TRANSPORT_ALLOWANCE', validFrom: '2026-01-01', amount: '700' })
      .expect(409);
    await t.browser
      .send('post', url, { code: 'MEAL_ALLOWANCE', validFrom: '2026-01-01', amount: '1000' })
      .expect(201);
    // Une valeur arrêtée puis corrigée : la précédente est rouverte
    const later = await t.browser
      .send('post', url, { code: 'MEAL_ALLOWANCE', validFrom: '2026-12-01', amount: '1200' })
      .expect(201);
    await t.browser.send('delete', `${url}/${later.body.id}`).expect(204);
    const items = (await t.browser.send('get', url).expect(200)).body.items as {
      code: string;
      validTo: string | null;
    }[];
    expect(items.every((i) => i.validTo === null)).toBe(true);
    // Le montant n'est jamais journalisé
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=payroll.pay_item_created&limit=10')
      .expect(200);
    // Montant 600 (texte ou nombre) ; les identifiants et horodatages aléatoires ne comptent pas
    expect(JSON.stringify(audit.body)).not.toMatch(/[":]600(\.0+)?["},]/);

    // Calcul : cas 7 des cas de référence (cas 1 + transport 600 + panier 1 000)
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    await settle(t, period);
    const results = (await t.browser.send('get', `${P}/periods/${period}/results`).expect(200))
      .body as { id: string; employmentId: string; totals: Record<string, string> }[];
    const mine = results.find((r) => r.employmentId === amina.employmentId)!;
    expect(mine.totals).toMatchObject({ GROSS: '10400.00', NET_PAY: '9587.10' });
    const slip = (
      await t.browser.send('get', `${P}/periods/${period}/results/${mine.id}`).expect(200)
    ).body;
    expect(slip.origins).toMatchObject({ TRANSPORT_ALLOWANCE: 'RECORD', MEAL_ALLOWANCE: 'RECORD' });
    expect(slip.inputs).toMatchObject({ TRANSPORT_ALLOWANCE: '600' });
  });

  it('nouvelle rubrique créée puis désactivée par une version datée (publiée)', async () => {
    const { t, amina, period, version } = await world();
    await t.browser
      .send('post', `${P}/employments/${amina.employmentId}/pay-items`, {
        code: 'MEAL_ALLOWANCE',
        validFrom: '2026-01-01',
        amount: '1000',
      })
      .expect(201);
    const set = (await t.browser.send('get', `${P}/rule-sets`).expect(200)).body[0];
    const draft = (
      await t.browser
        .send('post', `${P}/rule-sets/${set.id}/drafts`, {
          fromVersionId: version.id,
          effectiveFrom: '2026-10-01',
        })
        .expect(201)
    ).body;
    const content = structuredClone(draft.content);
    // Désactivation de la prime de panier ; création d'une prime de fin d'année (variable du mois)
    for (const c of content.components) {
      if (c.code === 'MEAL_EXEMPT' || c.code === 'MEAL_TAXABLE') c.active = false;
    }
    content.inputs.push({
      code: 'YEAR_END_BONUS',
      type: 'number',
      source: 'VARIABLE',
      default: '0',
      label: { fr: 'Prime de fin d’année', en: 'Year-end bonus', ar: 'منحة نهاية السنة' },
    });
    content.components.push({
      code: 'YEAR_END',
      kind: 'EARNING',
      order: 55,
      taxable: true,
      subjectToSocial: true,
      applicability: 'YEAR_END_BONUS > 0',
      amount: 'YEAR_END_BONUS',
      label: { fr: 'Prime de fin d’année', en: 'Year-end bonus', ar: 'منحة نهاية السنة' },
    });
    const saved = await t.browser
      .send('put', `${P}/versions/${draft.id}`, {
        content,
        effectiveFrom: '2026-10-01',
        version: draft.version,
      })
      .expect(200);
    expect(saved.body.issues).toEqual([]);
    await t.browser
      .send('post', `${P}/versions/${draft.id}/publish`, { version: saved.body.version })
      .expect(200);
    // La version 2 est en vigueur pour octobre : panier désactivé, nouvelle variable saisissable
    expect(
      (await t.browser.send('get', `${P}/periods/${period}`).expect(200)).body.inForce,
    ).toMatchObject({ versionNumber: 2 });
    await t.browser
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: amina.employmentId,
        values: { YEAR_END_BONUS: '1000' },
      })
      .expect(200);
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    await settle(t, period);
    const results = (await t.browser.send('get', `${P}/periods/${period}/results`).expect(200))
      .body as { id: string; employmentId: string; totals: Record<string, string> }[];
    const mine = results.find((r) => r.employmentId === amina.employmentId)!;
    const slip = (
      await t.browser.send('get', `${P}/periods/${period}/results/${mine.id}`).expect(200)
    ).body;
    expect(slip.inactive).toEqual(expect.arrayContaining(['MEAL_EXEMPT', 'MEAL_TAXABLE']));
    const codes = slip.lines.map((l: { code: string }) => l.code);
    expect(codes).not.toContain('MEAL_EXEMPT');
    expect(codes).toContain('YEAR_END');
    // 8 000 + ancienneté 800 + prime de fin d'année 1 000 (panier désactivé)
    expect(mine.totals.GROSS).toBe('9800.00');
  });
});

describe('Droits, lecture C3, licence et isolation', () => {
  it('préparateur sans lecture C3 : statuts sans montants ; périmètre société respecté', async () => {
    const { t, company, amina, period } = await world();
    await t.browser.send('post', `${P}/periods/${period}/runs`).expect(201);
    await settle(t, period);
    const preparer = await user(
      t,
      ['payroll.period:manage', 'employee.record:read'],
      [{ type: 'COMPANY', refId: company }],
    );
    const results = (
      await preparer.session.send('get', `${P}/periods/${period}/results`).expect(200)
    ).body as { id: string; totals: unknown }[];
    expect(results).toHaveLength(3);
    expect(results.every((r) => r.totals === null)).toBe(true);
    await preparer.session
      .send('get', `${P}/periods/${period}/results/${results[0]!.id}`)
      .expect(404);
    const employees = (
      await preparer.session.send('get', `${P}/periods/${period}/employees`).expect(200)
    ).body as { variables: unknown }[];
    expect(employees.every((e) => e.variables === null)).toBe(true);
    await preparer.session
      .send('put', `${P}/periods/${period}/variables`, {
        employmentId: amina.employmentId,
        values: { BONUS: '1' },
      })
      .expect(404);

    // Autre société : la période n'existe pas pour lui
    const other = (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code: 'MA02',
          legalName: 'MA02 SA',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: '2019-01-01',
        })
        .expect(201)
    ).body.id as string;
    const elsewhere = await user(t, ['payroll.period:manage'], [{ type: 'COMPANY', refId: other }]);
    await elsewhere.session.send('get', `${P}/periods/${period}`).expect(404);
    expect((await elsewhere.session.send('get', `${P}/periods`).expect(200)).body).toEqual([]);
    // Sans aucun droit de paie : refus explicite
    const nobody = await user(t, ['employee.record:read']);
    await nobody.session.send('get', `${P}/periods`).expect(403);
  });

  it('module non activé : refus ; autre client : introuvable', async () => {
    const plain = await tenantWithAdmin(app, superadmin);
    expect(problem(await plain.browser.send('get', `${P}/periods`).expect(403)).code).toBe(
      ErrorCode.MODULE_DISABLED,
    );
    const { period } = await world();
    const { t: other } = await world();
    await other.browser.send('get', `${P}/periods/${period}`).expect(404);
    await other.browser.send('post', `${P}/periods/${period}/runs`).expect(404);
    await other.browser.send('get', `${P}/periods/${period}/employees`).expect(404);
  });
});
