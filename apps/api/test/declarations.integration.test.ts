/**
 * Déclarations sociales et fiscales (ADR-076) : CNSS mensuelle (contrôles, fichier, préétabli),
 * IR mensuel, état 9421 annuel ; cycle préparée → contrôlée → déposée → payée ; rectificative
 * après une correction ; échéancier et relances ; isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { PayrollRunner } from '../src/modules/payroll/payroll-runner.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const P = '/api/v1/payroll';
const D = '/api/v1/payroll/declarations';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.PAYROLL_PERIOD_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;
let w: Awaited<ReturnType<typeof world>>;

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
        registrationNumber: '123456',
        taxId: '7654321',
        socialSecurityNumber: '1234567',
        validFrom: '2019-01-01',
      })
      .expect(201)
  ).body.id as string;
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body;
  await t.browser
    .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
    .expect(200);
  const profile = (employmentId: string, validFrom: string, baseSalary: string) =>
    t.browser
      .send('post', `${P}/employments/${employmentId}/pay-profiles`, {
        validFrom,
        baseSalary,
        currency: 'MAD',
        dependents: 0,
        pensionRate: '0',
      })
      .expect(201);
  const hire = async (firstName: string, salary: string) => {
    const res = await t.browser
      .send('post', '/api/v1/employees', {
        firstName,
        lastName: 'Decl',
        companyId: company,
        hireDate: '2020-01-01',
      })
      .expect(201);
    const employmentId = res.body.employments[0].id as string;
    await profile(employmentId, '2020-01-01', salary);
    return { id: res.body.id as string, employmentId };
  };
  const amina = await hire('Amina', '8000');
  const bilal = await hire('Bilal', '9000');
  const identity = (employeeId: string, docType: string, number: string) =>
    t.browser
      .send('post', `/api/v1/employees/${employeeId}/identity-documents`, {
        docType,
        number,
        issuingCountry: 'MA',
      })
      .expect(201);
  await identity(amina.id, 'SOCIAL_SECURITY', '101101101');
  await identity(amina.id, 'NATIONAL_ID', 'BE123456');
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const account = await inviteAndActivate(app, t.browser, t.slug);
  await assign(t.browser, account.userId, roles.find((r) => r.code === 'PAYROLL_MANAGER')!.id);
  const validator = new Browser(app);
  await tenantSignIn(validator, account);
  return { t, company, amina, bilal, validator, identity, profile, validatorId: account.userId };
}

async function settle(periodId: string) {
  for (let i = 0; i < 150; i += 1) {
    const p = (await w.t.browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
    if (p.lastRun && !['QUEUED', 'RUNNING'].includes(p.lastRun.status)) return p;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The payroll run did not finish');
}
async function closeMonth(period: string) {
  const id = (
    await w.t.browser.send('post', `${P}/periods`, { companyId: w.company, period }).expect(201)
  ).body.id as string;
  await w.t.browser.send('post', `${P}/periods/${id}/runs`).expect(201);
  const p = await settle(id);
  await w.validator.send('post', `${P}/periods/${id}/close`, { runId: p.lastRun.id }).expect(200);
  return id;
}

beforeAll(async () => {
  app = await createApp(
    testConfig({ PAYROLL_RUNNER_ENABLED: 'true', PAYROLL_SWEEP_INTERVAL_MS: '300' }),
  );
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
}, 240_000);

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
});

const ids: Record<'sep' | 'oct', string> = { sep: '', oct: '' };
type Declaration = {
  id: string;
  status: string;
  version: number;
  outdated: boolean;
  overdue: boolean;
  dueDate: string;
  issues: { code: string; blocking: boolean; employee: string | null }[];
  summary: { employees: number; total: string; employee: string; employer: string };
  file: { name: string; rows: number } | null;
  preestablished: {
    matched: number;
    notListed: { employeeNumber: string }[];
    notPaid: { number: string }[];
  } | null;
};

describe('Déclarations sociales et fiscales', () => {
  it('paramètres : échéances, rubriques et modèles de fichiers', async () => {
    const pay = w.validator;
    const settings = (await pay.send('get', `${D}/settings`).expect(200)).body;
    expect(settings).toMatchObject({
      reminderDays: 5,
      socialComponents: ['CNSS', 'AMO', 'FAMILY_ALLOWANCES', 'VOCATIONAL_TRAINING'],
      dueRules: { CNSS_MONTHLY: { monthOffset: 1, day: 10 } },
    });
    const install = (libraryCode: string, code: string) =>
      pay
        .send('post', `${P}/export-templates/install`, { libraryCode, countryCode: 'MA', code })
        .expect(201)
        .then((r) => r.body.id as string);
    const cnss = await install('CNSS_MA_BDS', 'CNSS_E2E');
    const annual = await install('IR_MA_9421', 'IR9421_E2E');
    await pay
      .send('put', `${D}/settings`, {
        templates: { CNSS_MONTHLY: cnss, IR_MONTHLY: null, IR_ANNUAL: annual },
      })
      .expect(200);
    // L'administrateur du client détient toutes les permissions
    await w.t.browser.send('get', `${D}/settings`).expect(200);
    ids.sep = await closeMonth('2026-09');
    ids.oct = await closeMonth('2026-10');
  }, 180_000);

  it('CNSS : anomalie bloquante, correction du dossier, fichier, préétabli, dépôt et paiement', async () => {
    const pay = w.validator;
    await pay
      .send('post', D, { companyId: w.company, type: 'CNSS_MONTHLY', period: '2026-12' })
      .expect(422);
    const draft = (
      await pay
        .send('post', D, { companyId: w.company, type: 'CNSS_MONTHLY', period: '2026-10' })
        .expect(200)
    ).body as Declaration;
    // Bilal n'a pas de numéro d'immatriculation : bloquant
    expect(draft.status).toBe('DRAFT');
    expect(draft.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'EMPLOYEE_NUMBER', blocking: true }),
      ]),
    );
    expect(draft).toMatchObject({ dueDate: '2026-11-10', version: 1 });
    expect(
      rule(
        await pay
          .send('post', `${D}/${draft.id}/file`, { reference: 'DAM-1', filedOn: '2026-11-08' })
          .expect(422),
      ),
    ).toBe('DECLARATION_HAS_ANOMALIES');
    await w.identity(w.bilal.id, 'SOCIAL_SECURITY', '202202202');
    const checked = (
      await pay
        .send('post', D, { companyId: w.company, type: 'CNSS_MONTHLY', period: '2026-10' })
        .expect(200)
    ).body as Declaration;
    expect(checked).toMatchObject({ id: draft.id, status: 'CHECKED' });
    expect(checked.summary.employees).toBe(2);
    expect(Number(checked.summary.total)).toBeGreaterThan(0);
    expect(checked.file?.name).toBe('DS_1234567_202610.txt');
    const file = await pay.send('get', `${D}/${draft.id}/download`).expect(200);
    expect(file.text).toContain('B02');

    // Préétabli : Amina connue, Bilal absent (entrant), un assuré non payé (sortant)
    const line = (number: string, name: string) =>
      `B021234567202610${number.padStart(9, '0')}${name.padEnd(60)}`.padEnd(260);
    const preestablished = [
      line('101101101', 'DECL AMINA'),
      line('303303303', 'ANCIEN SALARIE'),
    ].join('\r\n');
    const reconciled = (
      await pay
        .send('post', `${D}/${draft.id}/preestablished`, { content: preestablished })
        .expect(200)
    ).body as Declaration;
    expect(reconciled.preestablished).toMatchObject({
      matched: 1,
      notListed: [expect.objectContaining({ number: '202202202' })],
      notPaid: [expect.objectContaining({ number: '303303303' })],
    });
    expect(reconciled.status).toBe('CHECKED');
    expect(reconciled.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['NOT_LISTED', 'NOT_PAID']),
    );
    await pay
      .send('post', `${D}/${draft.id}/preestablished`, { content: 'rien de lisible' })
      .expect(400);

    await pay
      .send('post', `${D}/${draft.id}/pay`, {
        reference: 'VIR-1',
        paidOn: '2026-11-09',
        amount: checked.summary.total,
      })
      .expect(409);
    const filed = (
      await pay
        .send('post', `${D}/${draft.id}/file`, { reference: 'DAM-2026-10', filedOn: '2026-11-08' })
        .expect(200)
    ).body as Declaration;
    expect(filed.status).toBe('FILED');
    const paid = (
      await pay
        .send('post', `${D}/${draft.id}/pay`, {
          reference: 'VIR-2026-10',
          paidOn: '2026-11-09',
          amount: checked.summary.total,
        })
        .expect(200)
    ).body;
    expect(paid).toMatchObject({ status: 'PAID', paidAmount: checked.summary.total });
    expect(
      rule(
        await pay
          .send('post', D, { companyId: w.company, type: 'CNSS_MONTHLY', period: '2026-10' })
          .expect(409),
      ),
    ).toBe('DECLARATION_LOCKED');
  }, 120_000);

  it('IR mensuel ; rectificative après un bulletin rectifié', async () => {
    const pay = w.validator;
    const ir = (
      await pay
        .send('post', D, { companyId: w.company, type: 'IR_MONTHLY', period: '2026-10' })
        .expect(200)
    ).body as Declaration;
    expect(ir).toMatchObject({ status: 'CHECKED', dueDate: '2026-11-30', file: null });
    expect(Number(ir.summary.total)).toBe(Number(ir.summary.employee));
    expect(Number(ir.summary.total)).toBeGreaterThan(0);
    const cnss = (await pay.send('get', `${D}?year=2026`).expect(200)).body.find(
      (d: Declaration & { type: string; period: string }) =>
        d.type === 'CNSS_MONTHLY' && d.period === '2026-10',
    ) as Declaration;
    await pay.send('post', `${D}/${cnss.id}/amend`).expect(409);

    // Bulletin d'octobre d'Amina rectifié (nouveau salaire) : la déclaration déposée est périmée
    await w.profile(w.amina.employmentId, '2026-10-01', '8500');
    const correction = (
      await w.t.browser
        .send('post', `${P}/periods/${ids.oct}/corrections`, {
          employmentId: w.amina.employmentId,
          kind: 'RECTIFY',
          reason: 'Augmentation au 1er octobre',
        })
        .expect(201)
    ).body;
    await pay
      .send('post', `${P}/corrections/${correction.id}/decide`, { decision: 'APPROVE' })
      .expect(200);
    expect(
      ((await pay.send('get', `${D}/${cnss.id}`).expect(200)).body as Declaration).outdated,
    ).toBe(true);
    const amended = (await pay.send('post', `${D}/${cnss.id}/amend`).expect(200))
      .body as Declaration & {
      amends: string;
    };
    expect(amended).toMatchObject({ version: 2, amends: cnss.id, status: 'CHECKED' });
    expect(Number(amended.summary.total)).toBeGreaterThan(Number(cnss.summary.total));
  }, 120_000);

  it('état 9421 annuel : cumuls, mois manquants signalés, fichier XML', async () => {
    const pay = w.validator;
    const annual = (
      await pay
        .send('post', D, { companyId: w.company, type: 'IR_ANNUAL', period: '2026' })
        .expect(200)
    ).body as Declaration;
    expect(annual).toMatchObject({ status: 'CHECKED', dueDate: '2027-02-28' });
    expect(annual.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_MONTHS', blocking: false }),
        expect.objectContaining({ code: 'EMPLOYEE_ID_DOCUMENT', blocking: false }),
      ]),
    );
    const xml = (await pay.send('get', `${D}/${annual.id}/download`).expect(200)).text;
    expect(xml).toContain('<TraitementEtSalaire>');
    expect(xml).toContain('<numCNI>BE123456</numCNI>');
    expect(xml).toContain('<identifiantFiscal>7654321</identifiantFiscal>');
    await pay
      .send('post', D, { companyId: w.company, type: 'IR_ANNUAL', period: '2026-10' })
      .expect(400);
  }, 120_000);

  it('échéancier et relances des déclarations en retard', async () => {
    const pay = w.validator;
    const calendar = (await pay.send('get', `${D}/calendar?year=2026`).expect(200)).body as {
      type: string;
      period: string;
      overdue: boolean;
      declaration: { status: string; version: number } | null;
    }[];
    expect(
      calendar.find((c) => c.type === 'CNSS_MONTHLY' && c.period === '2026-10')?.declaration,
    ).toMatchObject({ status: 'CHECKED', version: 2 });
    const september = calendar.find((c) => c.type === 'CNSS_MONTHLY' && c.period === '2026-09');
    expect(september).toMatchObject({ overdue: true, declaration: null });
    await app.get(PayrollRunner).remindDeclarations(w.t.tenantId, true);
    const notes = (await pay.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as {
      eventType: string;
    }[];
    expect(notes.some((n) => n.eventType === 'payroll.declaration_due')).toBe(true);
  }, 60_000);

  it('isole les déclarations d’un autre client', async () => {
    const other = await tenantWithAdmin(app, superadmin, {
      modules: ['leave', 'contract', 'payroll'],
    });
    const mine = (await w.validator.send('get', D).expect(200)).body as Declaration[];
    expect((await other.browser.send('get', `${D}/${mine[0]!.id}`)).status).toBe(404);
    expect((await other.browser.send('get', `${D}/${mine[0]!.id}/download`)).status).toBe(404);
    expect((await other.browser.send('get', D).expect(200)).body).toEqual([]);
    await other.browser
      .send('post', D, { companyId: w.company, type: 'CNSS_MONTHLY', period: '2026-10' })
      .expect(404);
  }, 60_000);
});
