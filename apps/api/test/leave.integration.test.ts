/**
 * Congés et absences (T5-10, ADR-057) : référentiels, durée calculée par le serveur (horaire,
 * jours fériés, établissement), demandes soumises au circuit avec le manager N+1, solde en
 * grand livre (acquisition, prise, restitution), contrôles (chevauchement, solde, période),
 * saisie RH directe, retrait, annulation, calendrier d'équipe discret, isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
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
const platform = platformDb();
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const L = '/api/v1/leave';
const S = '/api/v1/leave/settings';
const W = '/api/v1/workflow';
const fr = (v: string) => ({ fr: v });

/** Lundi d'une semaine future (au moins 7 jours plus tard), même année si possible */
function futureMonday(weeksAhead = 2): string {
  const d = new Date(`${addDays(7 * weeksAhead)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const rule = (res: request.Response) => {
  expect(res.status, res.text).toBe(422);
  return (JSON.parse(res.text) as { errors?: { code: string }[] }).errors?.[0]?.code;
};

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

async function user(t: Tenant, permissions: string[], scopes: object[], linkTo?: string) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  if (linkTo)
    await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
  if (permissions.length) {
    const role = await createRole(t.browser, permissions);
    await assign(t.browser, account.userId, role.id, scopes);
  }
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return { session, userId: account.userId };
}

/**
 * Société MA01 (Maroc), horaire par défaut lundi → vendredi, calendrier marocain avec un jour
 * férié le mercredi de la semaine de test ; Alice (manager) → Bob ; types CP (décompté), MAL
 * (maladie, jours calendaires), JOUR (journées entières seulement)
 */
async function world() {
  const t = await tenantWithAdmin(app, superadmin);
  const monday = futureMonday();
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
    .send('post', `${S}/schedules`, {
      code: 'STD',
      labels: fr('Standard'),
      days: [1, 1, 1, 1, 1, 0, 0],
      isDefault: true,
    })
    .expect(201);
  const calendar = (
    await t.browser
      .send('post', `${S}/calendars`, {
        code: 'MA',
        labels: fr('Maroc'),
        countryCode: 'MA',
        isDefault: true,
      })
      .expect(201)
  ).body.id as string;
  await t.browser
    .send('post', `${S}/calendars/${calendar}/holidays`, {
      date: plus(monday, 2),
      labels: fr('Fête'),
    })
    .expect(201);
  const type = async (body: object) =>
    (await t.browser.send('post', `${S}/types`, body).expect(201)).body.id as string;
  const types = {
    CP: await type({
      code: 'CP',
      labels: fr('Congés payés'),
      category: 'ANNUAL',
      tracksBalance: true,
    }),
    MAL: await type({
      code: 'MAL',
      labels: fr('Maladie'),
      category: 'SICK',
      countMethod: 'CALENDAR_DAYS',
    }),
    JOUR: await type({
      code: 'JOUR',
      labels: fr('Jour entier'),
      category: 'EXCEPTIONAL',
      allowHalfDays: false,
    }),
  };
  const hire = async (firstName: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Test',
        companyId: company,
        hireDate: addDays(-400),
        ...extra,
      })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const alice = await hire('Alice');
  const bob = await hire('Bob', { assignment: { managerEmploymentId: alice.employmentId } });
  return { t, company, calendar, monday, types, alice, bob, hire };
}

async function leaveWorkflow(t: Tenant) {
  const created = await t.browser
    .send('post', `${W}/definitions`, {
      code: 'CONGES',
      labels: fr('Congés'),
      subjectType: 'LEAVE_REQUEST',
    })
    .expect(201);
  const id = created.body.id as string;
  await t.browser
    .send('put', `${W}/definitions/${id}/draft`, {
      graph: {
        nodes: [
          { key: 'start', type: 'start', labels: fr('Début') },
          {
            key: 'manager',
            type: 'approval',
            labels: fr('Manager'),
            approvers: [{ type: 'SUBJECT_MANAGER', level: 1 }],
            mode: 'ANY',
          },
          { key: 'ok', type: 'end', result: 'APPROVED', labels: fr('OK') },
          { key: 'ko', type: 'end', result: 'REJECTED', labels: fr('KO') },
        ],
        transitions: [
          { from: 'start', to: 'manager' },
          { from: 'manager', to: 'ok', outcome: 'APPROVED' },
          { from: 'manager', to: 'ko', outcome: 'REJECTED' },
        ],
      },
    })
    .expect(200);
  await t.browser.send('post', `${W}/definitions/${id}/publish`).expect(200);
  await t.browser.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
}

const request_ = (
  employmentId: string,
  leaveTypeId: string,
  startDate: string,
  endDate: string,
  extra: object = {},
) => ({
  employmentId,
  leaveTypeId,
  startDate,
  endDate,
  ...extra,
});

describe('Référentiels', () => {
  it('paramètre types, horaires et jours fériés ; codes uniques ; droits', async () => {
    const { t, calendar } = await world();
    await t.browser
      .send('post', `${S}/types`, { code: 'cp', labels: fr('Doublon'), category: 'ANNUAL' })
      .expect(409);
    // Un seul horaire par défaut : le nouveau défaut remplace l'ancien
    await t.browser
      .send('post', `${S}/schedules`, {
        code: 'SIX',
        labels: fr('Six jours'),
        days: [1, 1, 1, 1, 1, 0.5, 0],
        isDefault: true,
      })
      .expect(201);
    const schedules = (await t.browser.send('get', `${S}/schedules`).expect(200)).body as {
      code: string;
      isDefault: boolean;
      days: number[];
    }[];
    expect(schedules.filter((s) => s.isDefault).map((s) => s.code)).toEqual(['SIX']);
    expect(schedules.find((s) => s.code === 'SIX')!.days).toEqual([1, 1, 1, 1, 1, 0.5, 0]);
    await t.browser
      .send('post', `${S}/schedules`, {
        code: 'VIDE',
        labels: fr('Vide'),
        days: [0, 0, 0, 0, 0, 0, 0],
      })
      .expect(400);
    // Même jour férié deux fois : refusé
    const cal = (await t.browser.send('get', `${S}/calendars`).expect(200)).body[0];
    await t.browser
      .send('post', `${S}/calendars/${calendar}/holidays`, {
        date: cal.holidays[0].date,
        labels: fr('Doublon'),
      })
      .expect(409);
    // Un collaborateur lit les types, ne les paramètre pas
    const employee = await user(t, ['leave.request:read'], [{ type: 'SELF' }]);
    expect((await employee.session.send('get', `${S}/types`).expect(200)).body).toHaveLength(3);
    await employee.session
      .send('post', `${S}/types`, { code: 'X', labels: fr('X'), category: 'UNPAID' })
      .expect(403);
    await employee.session.send('get', `${S}/schedules`).expect(403);
  });
});

describe('Durée, contrôles et solde', () => {
  it('calcule la durée côté serveur, applique l’horaire et le calendrier de l’établissement', async () => {
    const { t, company, monday, types, bob, hire } = await world();
    const preview = await t.browser
      .send(
        'post',
        `${L}/requests/preview`,
        request_(bob.employmentId, types.CP, monday, plus(monday, 6)),
      )
      .expect(200);
    expect(preview.body.quantity).toBe(4); // mercredi férié, week-end non travaillé
    expect(preview.body.days.map((d: { excluded: string | null }) => d.excluded)).toEqual([
      null,
      null,
      'HOLIDAY',
      null,
      null,
      'NON_WORKING',
      'NON_WORKING',
    ]);
    expect(preview.body.balance).toEqual({
      balance: 0,
      pending: 0,
      available: 0,
      afterRequest: -4,
    });

    // Établissement : travaille le samedi, sans le jour férié (autre calendrier)
    const six = (
      await t.browser
        .send('post', `${S}/schedules`, {
          code: 'SIX',
          labels: fr('Six'),
          days: [1, 1, 1, 1, 1, 1, 0],
        })
        .expect(201)
    ).body.id;
    const other = (
      await t.browser
        .send('post', `${S}/calendars`, { code: 'MA_SITE', labels: fr('Site'), countryCode: 'MA' })
        .expect(201)
    ).body.id;
    const establishment = (
      await t.browser
        .send('post', `${O}/establishments`, {
          companyId: company,
          code: 'CASA',
          name: 'Casablanca',
          countryCode: 'MA',
          timezone: 'UTC',
          validFrom: addDays(-500),
        })
        .expect(201)
    ).body.id;
    await t.browser
      .send('put', `${S}/establishments/${establishment}`, {
        workScheduleId: six,
        holidayCalendarId: other,
      })
      .expect(200);
    const carol = await hire('Carol', { assignment: { establishmentId: establishment } });
    const site = await t.browser
      .send(
        'post',
        `${L}/requests/preview`,
        request_(carol.employmentId, types.CP, monday, plus(monday, 6)),
      )
      .expect(200);
    expect(site.body.quantity).toBe(6);
  });

  it('refuse demi-journée interdite, hors emploi, à cheval sur deux années, sans jour ouvré', async () => {
    const { t, monday, types, bob } = await world();
    const p = (body: object) => t.browser.send('post', `${L}/requests/preview`, body);
    expect(
      rule(await p(request_(bob.employmentId, types.JOUR, monday, monday, { endMorning: true }))),
    ).toBe('HALF_DAY_INVALID');
    expect(rule(await p(request_(bob.employmentId, types.CP, addDays(-500), addDays(-499))))).toBe(
      'OUTSIDE_EMPLOYMENT',
    );
    const year = Number(monday.slice(0, 4));
    expect(
      rule(await p(request_(bob.employmentId, types.CP, `${year}-12-30`, `${year + 1}-01-02`))),
    ).toBe('REQUEST_CROSSES_PERIOD');
    expect(
      rule(await p(request_(bob.employmentId, types.CP, plus(monday, 5), plus(monday, 6)))),
    ).toBe('NO_WORKING_DAY');
    // Maladie en jours calendaires : le week-end compte
    const sick = await p(request_(bob.employmentId, types.MAL, plus(monday, 4), plus(monday, 6)));
    expect(sick.body.quantity).toBe(3);
  });

  it('tient le solde au grand livre : acquisition, prise à l’approbation, restitution', async () => {
    const { t, monday, types, alice, bob } = await world();
    await leaveWorkflow(t);
    const aliceUser = await user(t, ['leave.request:read'], [{ type: 'MANAGED_DIRECT' }], alice.id);
    const bobUser = await user(
      t,
      ['leave.request:read', 'leave.request:create'],
      [{ type: 'SELF' }],
      bob.id,
    );
    const year = Number(monday.slice(0, 4));

    // Sans solde : refus ; le collaborateur ne crédite pas son propre solde
    expect(
      rule(
        await bobUser.session.send(
          'post',
          `${L}/requests`,
          request_(bob.employmentId, types.CP, monday, plus(monday, 4)),
        ),
      ),
    ).toBe('INSUFFICIENT_BALANCE');
    await bobUser.session
      .send('post', `${L}/balances/adjustments`, {
        employmentId: bob.employmentId,
        leaveTypeId: types.CP,
        year,
        entryType: 'ACCRUAL',
        quantity: 10,
        effectiveDate: `${year}-01-01`,
        comment: 'Droits annuels',
      })
      .expect(403);
    const credited = await t.browser
      .send('post', `${L}/balances/adjustments`, {
        employmentId: bob.employmentId,
        leaveTypeId: types.CP,
        year,
        entryType: 'ACCRUAL',
        quantity: 10,
        effectiveDate: `${year}-01-01`,
        comment: 'Droits annuels',
      })
      .expect(201);
    expect(credited.body[0]).toMatchObject({
      balance: 10,
      available: 10,
      entries: [{ entryType: 'ACCRUAL', quantity: 10 }],
    });
    await t.browser
      .send('post', `${L}/balances/adjustments`, {
        employmentId: bob.employmentId,
        leaveTypeId: types.MAL,
        year,
        entryType: 'ADJUSTMENT',
        quantity: 1,
        effectiveDate: `${year}-01-01`,
        comment: 'x',
      })
      .then((r) => expect(rule(r)).toBe('BALANCE_NOT_TRACKED'));

    // Demande de Bob (4 jours) → en attente ; disponible 6
    const pending = await bobUser.session
      .send(
        'post',
        `${L}/requests`,
        request_(bob.employmentId, types.CP, monday, plus(monday, 4), { reason: 'Vacances' }),
      )
      .expect(201);
    expect(pending.body).toMatchObject({
      status: 'PENDING_APPROVAL',
      quantity: 4,
      directEntry: false,
      can: { withdraw: true, cancel: false },
    });
    expect(
      rule(
        await bobUser.session.send(
          'post',
          `${L}/requests`,
          request_(bob.employmentId, types.CP, plus(monday, 4), plus(monday, 4)),
        ),
      ),
    ).toBe('LEAVE_OVERLAP');
    expect(
      rule(
        await bobUser.session.send(
          'post',
          `${L}/requests`,
          request_(bob.employmentId, types.CP, plus(monday, 7), plus(monday, 15)),
        ),
      ),
    ).toBe('INSUFFICIENT_BALANCE');
    const me = (await bobUser.session.send('get', `${L}/me`).expect(200)).body;
    expect(me.balances[0]).toMatchObject({ balance: 10, pending: 4, available: 6 });

    // Le manager N+1 valide : solde débité (TAKEN)
    const tasks = (await aliceUser.session.send('get', `${W}/tasks?status=OPEN`).expect(200)).body
      .data as { id: string; subjectType: string; subjectSummary: string }[];
    expect(tasks[0]).toMatchObject({ subjectType: 'LEAVE_REQUEST' });
    expect(tasks[0]!.subjectSummary).toContain('CP — Bob Test');
    await aliceUser.session
      .send('post', `${W}/tasks/${tasks[0]!.id}/decision`, { decision: 'APPROVE' })
      .expect(200);
    const approved = await bobUser.session
      .send('get', `${L}/requests/${pending.body.id}`)
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      can: { withdraw: false, cancel: false },
    });
    const afterApproval = (await bobUser.session.send('get', `${L}/me`).expect(200)).body
      .balances[0];
    expect(afterApproval).toMatchObject({ balance: 6, pending: 0, available: 6 });
    expect(
      afterApproval.entries.map((e: { entryType: string; quantity: number }) => [
        e.entryType,
        e.quantity,
      ]),
    ).toEqual([
      ['ACCRUAL', 10],
      ['TAKEN', -4],
    ]);

    // Demi-journée puis retrait par le collaborateur
    const half = await bobUser.session
      .send(
        'post',
        `${L}/requests`,
        request_(bob.employmentId, types.CP, plus(monday, 7), plus(monday, 7), {
          endMorning: true,
        }),
      )
      .expect(201);
    expect(half.body.quantity).toBe(0.5);
    const withdrawn = await bobUser.session
      .send('post', `${L}/requests/${half.body.id}/withdraw`)
      .expect(200);
    expect(withdrawn.body.status).toBe('CANCELLED');

    // Annulation RH d'une absence approuvée : restitution ; impossible pour le collaborateur
    await bobUser.session.send('post', `${L}/requests/${pending.body.id}/cancel`, {}).expect(403);
    const cancelled = await t.browser
      .send('post', `${L}/requests/${pending.body.id}/cancel`, { comment: 'Report du séjour' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    const restored = (await t.browser.send('get', `${L}/balances?employeeId=${bob.id}`).expect(200))
      .body[0];
    expect(restored).toMatchObject({ balance: 10, available: 10 });
    expect(restored.entries.at(-1)).toMatchObject({
      entryType: 'CANCELLED',
      quantity: 4,
      comment: 'Report du séjour',
    });

    // Journal : demande, retrait, annulation et écriture manuelle tracés sur le dossier
    const logs = (
      await t.browser.send('get', '/api/v1/audit/logs?action=leave.&limit=50').expect(200)
    ).body.data.map((e: { action: string }) => e.action);
    for (const action of [
      'leave.requested',
      'leave.withdrawn',
      'leave.cancelled',
      'leave.balance_adjusted',
    ]) {
      expect(logs, action).toContain(action);
    }
  });

  it('sans circuit actif : seule la saisie RH directe est possible ; refusée pour soi-même', async () => {
    const { t, monday, types, alice, bob } = await world();
    const bobUser = await user(
      t,
      ['leave.request:read', 'leave.request:create'],
      [{ type: 'SELF' }],
      bob.id,
    );
    expect(
      rule(
        await bobUser.session.send(
          'post',
          `${L}/requests`,
          request_(bob.employmentId, types.MAL, monday, monday),
        ),
      ),
    ).toBe('LEAVE_APPROVAL_REQUIRED');
    const direct = await t.browser
      .send('post', `${L}/requests`, request_(bob.employmentId, types.MAL, monday, plus(monday, 2)))
      .expect(201);
    expect(direct.body).toMatchObject({ status: 'APPROVED', directEntry: true, quantity: 3 });
    // Un gestionnaire RH ne saisit pas sa propre absence : elle passerait sans validation
    const hr = await user(
      t,
      ['leave.request:read', 'leave.request:create', 'leave.request:manage'],
      [{ type: 'TENANT' }],
      alice.id,
    );
    expect(
      rule(
        await hr.session.send(
          'post',
          `${L}/requests`,
          request_(alice.employmentId, types.MAL, monday, monday),
        ),
      ),
    ).toBe('LEAVE_APPROVAL_REQUIRED');
    // …ni n'annule sa propre absence approuvée
    const own = await t.browser
      .send(
        'post',
        `${L}/requests`,
        request_(alice.employmentId, types.MAL, plus(monday, 7), plus(monday, 7)),
      )
      .expect(201);
    const sod = await hr.session.send('post', `${L}/requests/${own.body.id}/cancel`, {});
    expect(sod.status).toBe(403);
    expect(JSON.parse(sod.text).code).toBe(ErrorCode.SOD_VIOLATION);
  });
});

describe('Calendrier d’équipe et visibilité', () => {
  it('montre les absences de l’équipe sans en révéler le type au manager', async () => {
    const { t, monday, types, alice, bob } = await world();
    const aliceUser = await user(t, ['leave.request:read'], [{ type: 'MANAGED_DIRECT' }], alice.id);
    await t.browser
      .send('post', `${L}/requests`, request_(bob.employmentId, types.MAL, monday, plus(monday, 1)))
      .expect(201);
    const range = `from=${monday}&to=${plus(monday, 6)}`;
    const forManager = (await aliceUser.session.send('get', `${L}/calendar?${range}`).expect(200))
      .body;
    const bobRow = forManager.employees.find(
      (e: { displayName: string }) => e.displayName === 'Bob Test',
    );
    expect(bobRow.absences[0]).toMatchObject({ status: 'APPROVED', type: null });
    expect(bobRow.absences[0].days).toEqual([
      { date: monday, quantity: 1 },
      { date: plus(monday, 1), quantity: 1 },
    ]);
    const forHr = (await t.browser.send('get', `${L}/calendar?${range}`).expect(200)).body;
    expect(
      forHr.employees.find((e: { displayName: string }) => e.displayName === 'Bob Test').absences[0]
        .type,
    ).toMatchObject({ code: 'MAL' });
    // Liste « équipe » du manager ; hors périmètre : rien
    const team = (await aliceUser.session.send('get', `${L}/requests?view=team`).expect(200)).body
      .data;
    expect(team).toHaveLength(1);
    const outsider = await user(t, ['leave.request:read'], [{ type: 'SELF' }]);
    expect(
      (await outsider.session.send('get', `${L}/requests?view=team`).expect(200)).body.data,
    ).toEqual([]);
    await outsider.session.send('get', `${L}/requests/${team[0].id}`).expect(404);
    await outsider.session.send('get', `${L}/balances?employeeId=${bob.id}`).expect(404);
    await t.browser.send('get', `${L}/calendar?from=${monday}&to=${plus(monday, 90)}`).expect(400);
  });

  it('une session d’un autre client ne voit ni ne modifie rien (ISO-05)', async () => {
    const A = await world();
    const B = await world();
    const absence = await A.t.browser
      .send('post', `${L}/requests`, request_(A.bob.employmentId, A.types.MAL, A.monday, A.monday))
      .expect(201);
    for (const res of [
      B.t.browser.send('get', `${L}/requests/${absence.body.id}`),
      B.t.browser.send('post', `${L}/requests/${absence.body.id}/withdraw`),
      B.t.browser.send('post', `${L}/requests/${absence.body.id}/cancel`, {}),
      B.t.browser.send('get', `${L}/balances?employeeId=${A.bob.id}`),
      B.t.browser.send(
        'post',
        `${L}/requests/preview`,
        request_(A.bob.employmentId, B.types.CP, B.monday, B.monday),
      ),
      B.t.browser.send('patch', `${S}/types/${A.types.CP}`, { isActive: false }),
      B.t.browser.send('post', `${S}/calendars/${A.calendar}/holidays`, {
        date: A.monday,
        labels: fr('X'),
      }),
    ]) {
      expect((await res).status).toBe(404);
    }
    const bCalendar = (
      await B.t.browser
        .send('get', `${L}/calendar?from=${A.monday}&to=${plus(A.monday, 6)}`)
        .expect(200)
    ).body;
    expect(bCalendar.employees.flatMap((e: { absences: unknown[] }) => e.absences)).toEqual([]);
    expect(
      (await A.t.browser.send('get', `${L}/requests/${absence.body.id}`).expect(200)).body.status,
    ).toBe('APPROVED');
  });
});
