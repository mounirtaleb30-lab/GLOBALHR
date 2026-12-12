/**
 * Tableau de bord RH (ADR-077) : indicateurs des modules calculés sur les dossiers accessibles,
 * comparaison N-1, répartition et filtres, périmètre manager, données sensibles, absences et
 * absentéisme, masse salariale des paies clôturées, objectifs / alertes, vues, disposition,
 * exports, isolation.
 */
import 'reflect-metadata';
import { shiftMonths } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { AnalyticsRunner } from '../src/modules/analytics/index.js';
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

const A = '/api/v1/analytics';
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const P = '/api/v1/payroll';
const LS = '/api/v1/leave/settings';
const fr = (v: string) => ({ fr: v });

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const CURRENT = new Date().toISOString().slice(0, 7);
const PREV = shiftMonths(CURRENT, -1);
/** Premier lundi du mois précédent */
const prevMonday = (() => {
  const d = new Date(`${PREV}-01T00:00:00Z`);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
})();
const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Indicator = {
  code: string;
  value: number | null;
  previous: number | null;
  count: number;
  currency: string | null;
  series: { month: string; value: number | null }[];
  groups: { key: string; label: string; value: number | null }[] | null;
  target: { status: string | null; compared: number | null } | null;
  ignoredFilters: string[];
};
type Result = { indicators: Indicator[]; unavailable: string[] };
const pick = (r: Result, code: string) => r.indicators.find((i) => i.code === code);

async function user(
  t: Awaited<ReturnType<typeof tenantWithAdmin>>,
  permissions: string[],
  scopes: object[],
  linkTo?: string,
) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  if (linkTo)
    await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, account.userId, role.id, scopes);
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return { session, userId: account.userId };
}

/** Deux sociétés (Maroc, France), cinq personnes, une sortie, un arrêt maladie le mois dernier */
async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract'] });
  const company = async (code: string, countryCode: string, currencyCode: string) =>
    (
      await t.browser
        .send('post', `${O}/companies`, {
          code,
          legalName: `${code} SA`,
          countryCode,
          currencyCode,
          timezone: 'UTC',
          validFrom: addDays(-900),
        })
        .expect(201)
    ).body.id as string;
  const ma = await company('MA01', 'MA', 'MAD');
  const frc = await company('FR01', 'FR', 'EUR');
  await t.browser
    .send('post', `${LS}/schedules`, {
      code: 'STD',
      labels: fr('Standard'),
      days: [1, 1, 1, 1, 1, 0, 0],
      isDefault: true,
    })
    .expect(201);
  const sick = (
    await t.browser
      .send('post', `${LS}/types`, {
        code: 'MAL',
        labels: fr('Maladie'),
        category: 'SICK',
        countMethod: 'CALENDAR_DAYS',
      })
      .expect(201)
  ).body.id as string;
  const hire = async (firstName: string, companyId: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Analytics',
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
    birthDate: '1995-06-01',
    assignment: { managerEmploymentId: alice.employmentId },
  });
  const carla = await hire('Carla', ma, { gender: 'FEMALE', birthDate: '1990-01-01' });
  const dan = await hire('Dan', frc, {
    gender: 'MALE',
    birthDate: '2001-01-01',
    hireDate: `${PREV}-02`,
  });
  // Présente il y a un an (comparaison N-1) et partie moins d'un an après son embauche (le 10 du
  // mois dernier) : « départ précoce », quel que soit le jour du test
  const eve = await hire('Eve', ma, {
    gender: 'FEMALE',
    birthDate: '1985-01-01',
    hireDate: `${shiftMonths(PREV, -12)}-15`,
  });
  const reason = (
    await t.browser
      .send('post', '/api/v1/employee-settings/termination-reasons', {
        code: 'RESIGNATION',
        labels: fr('Démission'),
      })
      .expect(201)
  ).body.id as string;
  await t.browser
    .send('post', `${E}/employments/${eve.employmentId}/termination`, {
      reasonId: reason,
      lastWorkingDay: `${PREV}-10`,
    })
    .expect(201);
  // Arrêt maladie de Bob : lundi → mercredi du mois dernier (3 jours calendaires)
  await t.browser
    .send('post', '/api/v1/leave/requests', {
      employmentId: bob.employmentId,
      leaveTypeId: sick,
      startDate: prevMonday,
      endDate: plus(prevMonday, 2),
    })
    .expect(201);
  return { t, ma, frc, alice, bob, carla, dan, eve };
}

let w: Awaited<ReturnType<typeof world>>;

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

const range3 = { from: shiftMonths(CURRENT, -2), to: CURRENT };

describe('Tableau de bord — indicateurs et comparatifs', () => {
  it('effectifs, mouvements, comparaison N-1, évolution et répartition par société', async () => {
    const r = (
      await w.t.browser
        .send('post', `${A}/query`, { range: range3, breakdown: 'COMPANY' })
        .expect(200)
    ).body as Result;
    // Module paie non activé : indicateurs signalés indisponibles
    expect(r.unavailable).toEqual(expect.arrayContaining(['GROSS_PAYROLL', 'OVERTIME_HOURS']));
    const headcount = pick(r, 'HEADCOUNT')!;
    expect(headcount).toMatchObject({ value: 4, previous: 4 });
    expect(headcount.series.map((s) => s.month)).toEqual([
      range3.from,
      shiftMonths(CURRENT, -1),
      CURRENT,
    ]);
    expect(Object.fromEntries(headcount.groups!.map((g) => [g.label, g.value]))).toEqual({
      'MA01 SA': 3,
      'FR01 SA': 1,
    });
    // Les quatre premiers sont entrés il y a 400 jours : dans la période de comparaison
    expect(pick(r, 'HIRES')).toMatchObject({ value: 1, previous: 4 });
    expect(pick(r, 'EXITS')).toMatchObject({ value: 1 });
    expect(pick(r, 'TURNOVER_RATE')!.value).toBeGreaterThan(0);
    expect(pick(r, 'WOMEN_SHARE')!.value).toBe(50);
    expect(pick(r, 'AVERAGE_AGE')!.value).toBeGreaterThan(25);
  });

  it('filtres de population et répartition par tranche d’âge ; filtres sans objet signalés', async () => {
    const r = (
      await w.t.browser
        .send('post', `${A}/query`, {
          range: range3,
          filters: { genders: ['FEMALE'], companyIds: [w.ma] },
          breakdown: 'AGE_BAND',
          indicators: ['HEADCOUNT', 'AVERAGE_AGE'],
        })
        .expect(200)
    ).body as Result;
    const headcount = pick(r, 'HEADCOUNT')!;
    expect(headcount.value).toBe(2); // Alice, Carla (Eve sortie)
    expect(headcount.groups!.map((g) => g.key)).toEqual(['FROM_35', 'FROM_45']);
    expect(headcount.ignoredFilters).toEqual([]);
  });

  it('absences et absentéisme du mois, par société', async () => {
    const r = (
      await w.t.browser
        .send('post', `${A}/query`, {
          range: { from: PREV, to: PREV },
          compare: 'NONE',
          breakdown: 'COMPANY',
          indicators: ['ABSENCE_DAYS', 'LEAVE_DAYS', 'ABSENTEEISM_RATE'],
        })
        .expect(200)
    ).body as Result;
    expect(pick(r, 'ABSENCE_DAYS')).toMatchObject({ value: 3, count: 1 });
    expect(pick(r, 'LEAVE_DAYS')!.value).toBe(3);
    const rate = pick(r, 'ABSENTEEISM_RATE')!;
    expect(rate.value).toBeGreaterThan(1);
    expect(rate.value).toBeLessThan(10);
    expect(rate.groups!.find((g) => g.label === 'FR01 SA')!.value).toBe(0);
  });

  it('détail d’un chiffre : collaborateurs concernés', async () => {
    const d = (
      await w.t.browser
        .send('post', `${A}/drilldown`, {
          indicator: 'HEADCOUNT',
          range: range3,
          group: { dimension: 'COMPANY', key: w.frc },
        })
        .expect(200)
    ).body;
    expect(d).toMatchObject({ total: 1, truncated: false });
    expect(d.rows[0]).toMatchObject({ kind: 'EMPLOYEE', employeeId: w.dan.id });
    expect(d.rows[0].label).toContain('Dan');
  });
});

type Chart = {
  code: string;
  groups: { key: string; secondaryKey: string | null; label: string; value: number | null }[];
};
type ModuleResult = Result & { charts: Chart[]; unavailableCharts: string[] };
const chartOf = (r: ModuleResult, code: string) => r.charts.find((c) => c.code === code)!;

describe('Tableau de bord — onglets des modules', () => {
  it('effectifs et mouvements : encadrement, pyramide des âges, départs par motif', async () => {
    const r = (
      await w.t.browser
        .send('post', `${A}/module`, { tab: 'PEOPLE', range: range3, breakdown: 'COMPANY' })
        .expect(200)
    ).body as ModuleResult;
    // Alice encadre Bob : 1 manager sur 4 présents, 1 collaborateur par manager
    expect(pick(r, 'MANAGEMENT_RATE')!.value).toBe(25);
    expect(pick(r, 'SPAN_OF_CONTROL')!.value).toBe(1);
    expect(pick(r, 'NET_CHANGE')!.value).toBe(0); // 1 embauche, 1 départ
    // Eve, entrée il y a 400 jours, part le 10 du mois dernier : moins d'un an d'ancienneté
    expect(pick(r, 'EARLY_EXIT_RATE')!.value).toBe(100);
    expect(pick(r, 'PART_TIME_SHARE')!.value).toBe(0);
    // Comparatif par société sur tous les indicateurs de l'onglet
    expect(pick(r, 'HEADCOUNT')!.groups!.map((g) => g.label)).toEqual(['MA01 SA', 'FR01 SA']);
    const pyramid = chartOf(r, 'AGE_PYRAMID').groups.map((g) => [g.key, g.secondaryKey, g.value]);
    expect(pyramid).toEqual(
      expect.arrayContaining([
        ['FROM_25', 'MALE', 2],
        ['FROM_35', 'FEMALE', 1],
        ['FROM_45', 'FEMALE', 1],
      ]),
    );
    expect(chartOf(r, 'EXITS_BY_REASON').groups).toEqual([
      expect.objectContaining({ label: 'Démission', value: 1 }),
    ]);
    // Détail d'une barre de la pyramide
    const d = (
      await w.t.browser
        .send('post', `${A}/drilldown`, {
          indicator: 'HEADCOUNT',
          range: range3,
          group: {
            dimension: 'AGE_BAND',
            key: 'FROM_25',
            secondary: { dimension: 'GENDER', key: 'MALE' },
          },
        })
        .expect(200)
    ).body as { rows: { employeeId: string }[] };
    expect(d.rows.map((x) => x.employeeId).sort()).toEqual([w.bob.id, w.dan.id].sort());
  });

  it('absences : arrêts, durée moyenne, jours par type ; analyses sensibles retirées sans droit', async () => {
    const r = (
      await w.t.browser
        .send('post', `${A}/module`, {
          tab: 'ABSENCE',
          range: { from: PREV, to: PREV },
          compare: 'NONE',
        })
        .expect(200)
    ).body as ModuleResult;
    expect(pick(r, 'SICK_LEAVES')!.value).toBe(1);
    expect(pick(r, 'AVERAGE_SICK_DURATION')!.value).toBe(3);
    expect(pick(r, 'ABSENCE_FREQUENCY')!.value).toBeGreaterThan(0);
    expect(chartOf(r, 'LEAVE_BY_TYPE').groups).toEqual([
      expect.objectContaining({ label: 'Maladie', value: 3 }),
    ]);
    const hr = await user(
      w.t,
      ['analytics.dashboard:read', 'employee.record:read', 'leave.request:read'],
      [{ type: 'TENANT' }],
    );
    const limited = (
      await hr.session.send('post', `${A}/module`, { tab: 'ABSENCE', range: range3 }).expect(200)
    ).body as ModuleResult;
    expect(limited.unavailableCharts).toContain('ABSENCE_BY_AGE');
    expect(limited.charts.map((c) => c.code)).toContain('LEAVE_BY_TYPE');
  });
});

describe('Tableau de bord — droits et périmètres', () => {
  it('manager : son équipe seulement ; sans lecture sensible ni module, indicateurs indisponibles', async () => {
    const manager = await user(
      w.t,
      ['analytics.dashboard:read', 'employee.record:read'],
      [{ type: 'MANAGED_DIRECT' }],
      w.alice.id,
    );
    const options = (await manager.session.send('get', `${A}/options`).expect(200)).body;
    expect(options.indicators).toContain('HEADCOUNT');
    expect(options.indicators).not.toContain('AVERAGE_AGE');
    expect(options.sensitiveFilters).toBe(false);
    expect(options.companies.map((c: { label: string }) => c.label)).toEqual(['MA01 SA']);
    const r = (await manager.session.send('post', `${A}/query`, { range: range3 }).expect(200))
      .body as Result;
    expect(pick(r, 'HEADCOUNT')!.value).toBe(1);
    expect(r.unavailable).toEqual(expect.arrayContaining(['AVERAGE_AGE', 'WOMEN_SHARE']));
    const d = (
      await manager.session
        .send('post', `${A}/drilldown`, { indicator: 'HEADCOUNT', range: range3 })
        .expect(200)
    ).body;
    expect(d.rows.map((x: { employeeId: string }) => x.employeeId)).toEqual([w.bob.id]);
    await manager.session
      .send('post', `${A}/drilldown`, { indicator: 'WOMEN_SHARE', range: range3 })
      .expect(403);
    await manager.session
      .send('post', `${A}/targets`, { indicator: 'HEADCOUNT', comparator: 'AT_LEAST', target: 1 })
      .expect(403);
  });

  it('sans la permission du tableau de bord : refusé ; autre client : aucune donnée', async () => {
    const hr = await user(w.t, ['employee.record:read'], [{ type: 'TENANT' }]);
    await hr.session.send('post', `${A}/query`, { range: range3 }).expect(403);
    const other = await tenantWithAdmin(app, superadmin);
    const r = (await other.browser.send('post', `${A}/query`, { range: range3 }).expect(200))
      .body as Result;
    expect(pick(r, 'HEADCOUNT')!.value).toBe(0);
  });
});

describe('Tableau de bord — objectifs, alertes, vues, disposition, exports', () => {
  it('objectif d’absentéisme en alerte, notification une seule fois ; doublon refusé', async () => {
    const target = (
      await w.t.browser
        .send('post', `${A}/targets`, {
          indicator: 'ABSENTEEISM_RATE',
          companyId: w.ma,
          comparator: 'AT_MOST',
          target: 0.5,
          alertThreshold: 1,
          alertEnabled: true,
        })
        .expect(201)
    ).body;
    expect(target).toMatchObject({ basis: 'PERIOD', companyName: 'MA01 SA', lastStatus: null });
    const dup = await w.t.browser
      .send('post', `${A}/targets`, {
        indicator: 'ABSENTEEISM_RATE',
        companyId: w.ma,
        comparator: 'AT_MOST',
        target: 2,
      })
      .expect(409);
    expect(dup.body.errors[0].code).toBe('TARGET_DUPLICATE');
    await w.t.browser
      .send('post', `${A}/targets`, {
        indicator: 'ABSENTEEISM_RATE',
        comparator: 'AT_MOST',
        target: 4,
        alertThreshold: 3,
      })
      .expect(400);
    const r = (
      await w.t.browser
        .send('post', `${A}/query`, {
          range: { from: PREV, to: PREV },
          filters: { companyIds: [w.ma] },
          indicators: ['ABSENTEEISM_RATE'],
        })
        .expect(200)
    ).body as Result;
    expect(pick(r, 'ABSENTEEISM_RATE')!.target!.status).toBe('ALERT');
    const runner = app.get(AnalyticsRunner);
    expect(await runner.evaluate(w.t.tenantId, PREV)).toBe(1);
    await runner.evaluate(w.t.tenantId, PREV);
    const notes = (await w.t.browser.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(notes.filter((n) => n.eventType === 'analytics.threshold_breached')).toHaveLength(1);
    const listed = (await w.t.browser.send('get', `${A}/targets`).expect(200)).body;
    expect(listed[0]).toMatchObject({ lastStatus: 'ALERT', lastEvaluatedMonth: PREV });
    await w.t.browser.send('delete', `${A}/targets/${target.id}`).expect(204);
  });

  it('vues enregistrées personnelles (une par défaut), disposition', async () => {
    const state = { preset: 'LAST_12_MONTHS', breakdown: 'COMPANY' };
    const first = (
      await w.t.browser
        .send('post', `${A}/views`, { name: 'Groupe', state, isDefault: true })
        .expect(201)
    ).body;
    const second = (
      await w.t.browser
        .send('post', `${A}/views`, {
          name: 'Maroc',
          state: { ...state, filters: { companyIds: [w.ma] } },
          isDefault: true,
        })
        .expect(201)
    ).body;
    const views = (await w.t.browser.send('get', `${A}/views`).expect(200)).body as {
      id: string;
      isDefault: boolean;
    }[];
    expect(views.filter((v) => v.isDefault).map((v) => v.id)).toEqual([second.id]);
    expect(
      (await w.t.browser.send('post', `${A}/views`, { name: 'groupe', state }).expect(409)).body
        .errors[0].code,
    ).toBe('VIEW_DUPLICATE');
    const other = await user(w.t, ['analytics.dashboard:read'], [{ type: 'TENANT' }]);
    expect((await other.session.send('get', `${A}/views`).expect(200)).body).toEqual([]);
    await other.session.send('delete', `${A}/views/${first.id}`).expect(404);
    await w.t.browser
      .send('put', `${A}/layout`, { order: ['EXITS', 'HEADCOUNT'], hidden: ['FTE'] })
      .expect(200);
    expect((await w.t.browser.send('get', `${A}/layout`).expect(200)).body).toEqual({
      order: ['EXITS', 'HEADCOUNT'],
      hidden: ['FTE'],
    });
  });

  it('exports Excel et PDF du tableau de bord filtré', async () => {
    const query = { range: range3, breakdown: 'GENDER', locale: 'fr' };
    const xlsx = await w.t.browser
      .binary('post', `${A}/export`, JSON.stringify({ format: 'XLSX', query }), {
        'Content-Type': 'application/json',
      })
      .expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await w.t.browser
      .binary(
        'post',
        `${A}/export`,
        JSON.stringify({ format: 'PDF', query: { ...query, locale: 'en' } }),
        {
          'Content-Type': 'application/json',
        },
      )
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('Tableau de bord — masse salariale', () => {
  it('paies clôturées : brut, coût employeur, salaire moyen, détail ; lecture des bulletins exigée', async () => {
    const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'contract', 'payroll'] });
    const company = (
      await t.browser
        .send('post', `${O}/companies`, {
          code: 'MA01',
          legalName: 'MA01 SA',
          countryCode: 'MA',
          currencyCode: 'MAD',
          timezone: 'UTC',
          validFrom: '2019-01-01',
        })
        .expect(201)
    ).body.id as string;
    const pack = (
      await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201)
    ).body;
    await t.browser
      .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
      .expect(200);
    for (const [firstName, salary] of [
      ['Amina', '8000'],
      ['Bilal', '9000'],
    ] as const) {
      const res = await t.browser
        .send('post', E, {
          firstName,
          lastName: 'Paie',
          companyId: company,
          hireDate: '2020-01-01',
        })
        .expect(201);
      await t.browser
        .send('post', `${P}/employments/${res.body.employments[0].id}/pay-profiles`, {
          validFrom: '2020-01-01',
          baseSalary: salary,
          currency: 'MAD',
          dependents: 0,
          pensionRate: '0',
        })
        .expect(201);
    }
    const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
      id: string;
      code: string;
    }[];
    const account = await inviteAndActivate(app, t.browser, t.slug);
    await assign(t.browser, account.userId, roles.find((r) => r.code === 'PAYROLL_MANAGER')!.id);
    const validator = new Browser(app);
    await tenantSignIn(validator, account);
    const periodId = (
      await t.browser.send('post', `${P}/periods`, { companyId: company, period: PREV }).expect(201)
    ).body.id as string;
    await t.browser.send('post', `${P}/periods/${periodId}/runs`).expect(201);
    let period: { lastRun?: { id: string; status: string } } = {};
    for (let i = 0; i < 150; i += 1) {
      period = (await t.browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
      if (period.lastRun && !['QUEUED', 'RUNNING'].includes(period.lastRun.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await validator
      .send('post', `${P}/periods/${periodId}/close`, { runId: period.lastRun!.id })
      .expect(200);

    const r = (
      await validator
        .send('post', `${A}/query`, {
          range: { from: PREV, to: PREV },
          compare: 'NONE',
          indicators: ['GROSS_PAYROLL', 'EMPLOYER_COST', 'AVERAGE_GROSS'],
        })
        .expect(200)
    ).body as Result;
    const gross = pick(r, 'GROSS_PAYROLL')!;
    expect(gross).toMatchObject({ currency: 'MAD', count: 2 });
    expect(gross.value!).toBeGreaterThanOrEqual(17_000);
    expect(pick(r, 'EMPLOYER_COST')!.value!).toBeGreaterThan(gross.value!);
    expect(pick(r, 'AVERAGE_GROSS')!.value).toBeCloseTo(gross.value! / 2, 2);
    const d = (
      await validator
        .send('post', `${A}/drilldown`, {
          indicator: 'GROSS_PAYROLL',
          range: { from: PREV, to: PREV },
        })
        .expect(200)
    ).body as { rows: { value: number; currency: string }[] };
    expect(d.rows).toHaveLength(2);
    expect(d.rows.reduce((a, x) => a + x.value, 0)).toBeCloseTo(gross.value!, 2);
    // Un utilisateur RH sans lecture des bulletins : indicateurs de paie indisponibles
    const hr = await user(
      t,
      ['analytics.dashboard:read', 'employee.record:read'],
      [{ type: 'TENANT' }],
    );
    const hrResult = (await hr.session.send('post', `${A}/query`, { range: range3 }).expect(200))
      .body as Result;
    expect(hrResult.unavailable).toEqual(
      expect.arrayContaining(['GROSS_PAYROLL', 'EMPLOYER_COST', 'AVERAGE_GROSS']),
    );
    await hr.session
      .send('post', `${A}/drilldown`, { indicator: 'GROSS_PAYROLL', range: range3 })
      .expect(403);
  }, 120_000);
});
