/**
 * Heures supplémentaires (ADR-074) avec les RÔLES SYSTÈME : DRH (paramètres), manager
 * (autorisation, validation de son équipe), salariés (demande, consultation), gestionnaire de
 * paie (envoi dans les variables). Détection à la semaine (seuil, nuit, repos, férié),
 * contrôles (durée du jour, repos), validation avec ajustement, demande préalable et validation
 * automatique, repos compensateur crédité, envoi en paie, contingent annuel, verrous en base.
 */
import 'reflect-metadata';
import { ErrorCode, overtimePeriodOf } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const T = '/api/v1/time';
const O = '/api/v1/time/overtime';
const P = '/api/v1/payroll';
const E = '/api/v1/employees';
const fr = (v: string) => ({ fr: v });

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

const day = (d: Date) => d.toISOString().slice(0, 10);
const plus = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return day(d);
};
/** Lundi d'il y a deux semaines (semaine M) et lundi suivant (semaine W2) : toutes deux passées */
const M = (() => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 14);
  return day(d);
})();
const W2 = plus(M, 7);
const [MON, TUE, WED, THU, FRI, SAT] = [0, 1, 2, 3, 4, 5].map((n) => plus(M, n)) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const MONTH = overtimePeriodOf(M);

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.TIME_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

type Session = { session: Browser; userId: string };
let w: Awaited<ReturnType<typeof world>>;

async function world() {
  const t = await tenantWithAdmin(app, superadmin, {
    modules: ['leave', 'contract', 'time', 'payroll'],
  });
  const company = (
    await t.browser
      .send('post', '/api/v1/organization/companies', {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'Africa/Casablanca',
        validFrom: '2019-01-01',
      })
      .expect(201)
  ).body.id as string;
  // Règles de paie marocaines publiées (variables OVERTIME_HOURS_25 / 50 / 100)
  const pack = (await t.browser.send('post', `${P}/packs/install`, { packCode: 'MA' }).expect(201))
    .body;
  await t.browser
    .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
    .expect(200);
  // Jour férié le mercredi de la semaine W2 (calendrier marocain par défaut)
  const S = '/api/v1/leave/settings';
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
      date: plus(W2, 2),
      labels: fr('Férié'),
    })
    .expect(201);
  const recovery = (
    await t.browser
      .send('post', `${S}/types`, {
        code: 'RECUP',
        labels: fr('Récupération'),
        category: 'RECOVERY',
        tracksBalance: true,
      })
      .expect(201)
  ).body.id as string;
  const untracked = (
    await t.browser
      .send('post', `${S}/types`, {
        code: 'EXC',
        labels: fr('Exceptionnel'),
        category: 'EXCEPTIONAL',
      })
      .expect(201)
  ).body.id as string;

  const hire = async (firstName: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Test',
        companyId: company,
        hireDate: '2020-01-01',
        ...extra,
      })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const sara = await hire('Sara');
  const team = { assignment: { managerEmploymentId: sara.employmentId } };
  const karim = await hire('Karim', team);
  const nadia = await hire('Nadia', team);
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string | null, scopes: object[], linkTo?: string): Promise<Session> => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    if (role)
      await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  };
  const hr = await user('HR_DIRECTOR', [{ type: 'TENANT' }]);
  const saraUser = await user('MANAGER', [{ type: 'MANAGED_DIRECT' }], sara.id);
  const karimUser = await user(null, [], karim.id);
  const nadiaUser = await user(null, [], nadia.id);
  const payroll = await user('PAYROLL_MANAGER', [{ type: 'TENANT' }]);

  // Horaire de bureau par défaut : 8 h – 17 h, pause d'une heure (40 h par semaine)
  const office = { start: '08:00', end: '17:00', breakMinutes: 60 };
  const bureau = (
    await hr.session
      .send('post', `${T}/schedules`, {
        code: 'BUREAU',
        labels: fr('Bureau'),
        days: [office, office, office, office, office, null, null],
      })
      .expect(201)
  ).body as { id: string; overtimeThresholdMinutes: number | null };
  await hr.session.send('put', `${T}/settings`, { defaultScheduleId: bureau.id }).expect(200);
  return {
    t,
    company,
    recovery,
    untracked,
    bureau,
    sara,
    karim,
    nadia,
    hr,
    saraUser,
    karimUser,
    nadiaUser,
    payroll,
  };
}

/** Saisie motivée d'une plage travaillée par le manager (entrée et sortie) */
async function work(
  manager: Browser,
  employmentId: string,
  date: string,
  from: string,
  to: string,
) {
  for (const [time, direction] of [
    [from, 'IN'],
    [to, 'OUT'],
  ] as const)
    await manager
      .send('post', `${T}/punches`, {
        employmentId,
        date,
        time,
        direction,
        reason: 'Saisie de test',
      })
      .expect(201);
}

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
  await owner.$disconnect();
});

type Week = {
  id: string;
  weekStart: string;
  person: { employmentId: string };
  detected: Record<string, number>;
  approved: Record<string, number> | null;
  alerts: { code: string; date: string }[];
  status: string;
  complete: boolean;
  canDecide: boolean;
  canReopen: boolean;
  autoApproved: boolean;
  compensation: string | null;
  restDays: number | null;
  transferredPeriod: string | null;
};
const weekOf = async (session: Browser, employmentId: string, weekStart: string) =>
  ((await session.send('get', `${O}/weeks`).expect(200)).body as Week[]).find(
    (x) => x.person.employmentId === employmentId && x.weekStart === weekStart,
  );

describe('Heures supplémentaires', () => {
  it('paramètres : valeurs par défaut, type de repos décompté exigé, seuil propre à l’horaire', async () => {
    const hr = w.hr.session;
    expect((await hr.send('get', `${O}/settings`).expect(200)).body).toMatchObject({
      weeklyThresholdMinutes: 2640,
      nightStart: '21:00',
      nightEnd: '06:00',
      defaultCompensation: 'PAY',
      categories: { DAY: { ratePercent: 25, variableCode: 'OVERTIME_HOURS_25' } },
      annualCapMinutes: 4800,
    });
    await w.saraUser.session.send('get', `${O}/settings`).expect(403);
    expect(
      rule(await hr.send('put', `${O}/settings`, { restLeaveTypeId: w.untracked }).expect(422)),
    ).toBe('REST_TYPE_REQUIRED');
    expect(
      rule(await hr.send('put', `${O}/settings`, { defaultCompensation: 'REST' }).expect(422)),
    ).toBe('REST_TYPE_REQUIRED');
    await hr.send('put', `${O}/settings`, { nightStart: '21:00', nightEnd: '21:00' }).expect(400);
    // Contingent de 10 h (alertes à 80 %), repos crédité heure pour heure
    const saved = (
      await hr
        .send('put', `${O}/settings`, {
          restLeaveTypeId: w.recovery,
          annualCapMinutes: 600,
          capAlertPercent: 80,
        })
        .expect(200)
    ).body;
    expect(saved).toMatchObject({ restLeaveType: { code: 'RECUP' }, annualCapMinutes: 600 });
    const schedule = (
      await hr
        .send('patch', `${T}/schedules/${w.bureau.id}`, { overtimeThresholdMinutes: 2640 })
        .expect(200)
    ).body;
    expect(schedule.overtimeThresholdMinutes).toBe(2640);
  });

  it('détection à la semaine : seuil, repos de nuit, contrôles ; validation ajustée par le manager', async () => {
    const sara = w.saraUser.session;
    const k = w.karim.employmentId;
    // Lundi 7 h – 20 h (12 h), mardi 6 h – 17 h (repos de 10 h), mercredi à vendredi 8 h – 19 h
    await work(sara, k, MON, '07:00', '20:00');
    await work(sara, k, TUE, '06:00', '17:00');
    for (const d of [WED, THU, FRI]) await work(sara, k, d, '08:00', '19:00');
    // Samedi (repos) 20 h – 23 h : 1 h de jour, 2 h de nuit
    await work(sara, k, SAT, '20:00', '23:00');

    const week = (await weekOf(sara, k, MON))!;
    // 52 h ordinaires : 8 h au-delà de 44 h, le vendredi ; samedi : 1 h + 2 h de nuit
    expect(week).toMatchObject({
      complete: true,
      status: 'PENDING',
      canDecide: true,
      detected: { DAY: 480, NIGHT: 0, REST_DAY: 60, REST_NIGHT: 120 },
    });
    expect(week.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MAX_DAILY', date: MON }),
        expect.objectContaining({ code: 'MIN_REST', date: TUE }),
      ]),
    );
    const notes = (await sara.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(notes.some((n) => n.eventType === 'time.overtime_to_validate')).toBe(true);

    // Le salarié voit sa semaine mais ne la valide pas ; pas plus que ses collègues
    const mine = (await w.karimUser.session.send('get', `${T}/me/overtime`).expect(200)).body;
    expect(mine.weeks.map((x: Week) => x.id)).toContain(week.id);
    expect(mine.weeks[0].canDecide).toBe(false);
    await w.karimUser.session
      .send('post', `${O}/weeks/${week.id}/decide`, { decision: 'APPROVE' })
      .expect(403);
    await w.nadiaUser.session.send('get', `${O}/weeks`).expect(403);

    // Ajustement au-delà du détecté refusé ; refus sans motif refusé
    expect(
      rule(
        await sara
          .send('post', `${O}/weeks/${week.id}/decide`, {
            decision: 'APPROVE',
            approved: { DAY: 600, NIGHT: 0, REST_DAY: 60, REST_NIGHT: 120 },
          })
          .expect(400),
      ),
    ).toBe('OVERTIME_ADJUSTMENT');
    await sara.send('post', `${O}/weeks/${week.id}/decide`, { decision: 'REJECT' }).expect(400);

    // Validation : 7 h de jour retenues sur 8, paiement
    const decided = (
      await sara
        .send('post', `${O}/weeks/${week.id}/decide`, {
          decision: 'APPROVE',
          compensation: 'PAY',
          approved: { DAY: 420, NIGHT: 0, REST_DAY: 60, REST_NIGHT: 120 },
          comment: 'Une heure non justifiée',
        })
        .expect(200)
    ).body as Week & { approvedTotal: number };
    expect(decided).toMatchObject({
      status: 'APPROVED',
      compensation: 'PAY',
      approvedTotal: 600,
      canDecide: false,
      canReopen: true,
    });
    await sara.send('post', `${O}/weeks/${week.id}/decide`, { decision: 'APPROVE' }).expect(409);
    const karimNotes = (
      await w.karimUser.session.send('get', '/api/v1/account/notifications').expect(200)
    ).body.data as { eventType: string }[];
    expect(karimNotes.some((n) => n.eventType === 'time.overtime_week_decided')).toBe(true);

    // Contingent de 10 h, compté dès la détection : « bientôt atteint » à 8 h, « dépassé » à 11 h ;
    // une alerte par niveau, aucune nouvelle après la validation de 10 h
    const alerts = await runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
      tx.overtimeCapAlert.findMany({ where: { employmentId: k } }),
    );
    expect(alerts.map((a) => a.level).sort()).toEqual(['EXCEEDED', 'WARNING']);
    const hrNotes = (await w.hr.session.send('get', '/api/v1/account/notifications').expect(200))
      .body.data as { eventType: string }[];
    expect(hrNotes.some((n) => n.eventType === 'time.overtime_cap')).toBe(true);

    // Rouvrir puis revalider (tant que rien n'est envoyé en paie)
    await sara.send('post', `${O}/weeks/${week.id}/reopen`).expect(200);
    const again = (
      await sara
        .send('post', `${O}/weeks/${week.id}/decide`, {
          decision: 'APPROVE',
          compensation: 'PAY',
          approved: { DAY: 420, NIGHT: 0, REST_DAY: 60, REST_NIGHT: 120 },
        })
        .expect(200)
    ).body;
    expect(again.status).toBe('APPROVED');
  });

  it('jour férié travaillé : tout en heures « repos », semaine en attente de validation', async () => {
    const sara = w.saraUser.session;
    await work(sara, w.karim.employmentId, plus(W2, 2), '08:00', '17:00');
    const week = (await weekOf(sara, w.karim.employmentId, W2))!;
    expect(week.detected).toEqual({ DAY: 0, NIGHT: 0, REST_DAY: 480, REST_NIGHT: 0 });
    expect(week.status).toBe('PENDING');
  });

  it('demande préalable : autorisation, validation automatique, repos compensateur crédité', async () => {
    const sara = w.saraUser.session;
    const nadia = w.nadiaUser.session;
    const n = w.nadia.employmentId;
    expect(
      rule(
        await nadia
          .send('post', `${O}/requests`, {
            date: plus(MON, -60),
            minutes: 120,
            reason: 'Inventaire',
          })
          .expect(422),
      ),
    ).toBe('REQUEST_DATE');
    const request = (
      await nadia
        .send('post', `${O}/requests`, { date: FRI, minutes: 240, reason: 'Inventaire' })
        .expect(201)
    ).body;
    expect(request).toMatchObject({ status: 'PENDING', canDecide: false, canCancel: true });
    const sNotes = (await sara.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(sNotes.some((x) => x.eventType === 'time.overtime_requested')).toBe(true);
    // Le manager voit la demande et l'autorise ; un refus exige un motif
    const listed = (await sara.send('get', `${O}/requests?status=PENDING`).expect(200)).body;
    expect(listed.find((r: { id: string }) => r.id === request.id).canDecide).toBe(true);
    await sara
      .send('post', `${O}/requests/${request.id}/decide`, { decision: 'REJECT' })
      .expect(400);
    const approved = (
      await sara
        .send('post', `${O}/requests/${request.id}/decide`, { decision: 'APPROVE' })
        .expect(200)
    ).body;
    expect(approved.status).toBe('APPROVED');
    expect(approved.canCancel).toBe(false);

    // Repos compensateur par défaut, puis 48 h travaillées : 4 h (vendredi 17 h – 21 h),
    // couvertes par l'autorisation → validées d'office ; une demi-journée créditée
    await w.hr.session.send('put', `${O}/settings`, { defaultCompensation: 'REST' }).expect(200);
    for (const d of [MON, TUE, WED, THU]) await work(sara, n, d, '08:00', '18:00');
    await work(sara, n, FRI, '08:00', '21:00');
    const week = (await weekOf(sara, n, MON))!;
    expect(week).toMatchObject({
      status: 'APPROVED',
      autoApproved: true,
      compensation: 'REST',
      restMinutes: 240,
      restDays: 0.5,
      detected: { DAY: 240, NIGHT: 0 },
    });
    const entry = await runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
      tx.leaveLedgerEntry.findFirst({
        where: { balance: { employmentId: n, leaveTypeId: w.recovery }, entryType: 'ACCRUAL' },
      }),
    );
    expect(Number(entry?.quantity)).toBe(0.5);
    // Crédité en repos : plus de réouverture
    expect(rule(await sara.send('post', `${O}/weeks/${week.id}/reopen`).expect(409))).toBe(
      'OVERTIME_LOCKED',
    );
    await w.hr.session.send('put', `${O}/settings`, { defaultCompensation: 'PAY' }).expect(200);

    // Autorisation donnée par le manager pour son équipe : validée d'emblée
    const authorised = (
      await sara
        .send('post', `${O}/requests`, {
          employmentId: w.karim.employmentId,
          date: plus(W2, 4),
          minutes: 60,
          reason: 'Clôture',
        })
        .expect(201)
    ).body;
    expect(authorised.status).toBe('APPROVED');
    const own = (
      await sara
        .send('post', `${O}/requests`, {
          employmentId: w.sara.employmentId,
          date: FRI,
          minutes: 60,
          reason: 'Pour moi',
        })
        .expect(201)
    ).body;
    // Pour soi : une demande ordinaire, à valider par son propre responsable
    expect(own).toMatchObject({ status: 'PENDING', canDecide: false });
    expect(
      rule(
        await sara
          .send('post', `${O}/requests/${own.id}/decide`, { decision: 'APPROVE' })
          .expect(403),
      ),
    ).toBe('OWN_RECORD');
  });

  it('envoi en paie : variables de la période, semaines verrouillées (application et base)', async () => {
    const pay = w.payroll.session;
    const period = (
      await pay.send('post', `${P}/periods`, { companyId: w.company, period: MONTH }).expect(201)
    ).body.id as string;
    const summary = (await pay.send('get', `${P}/periods/${period}/overtime`).expect(200)).body;
    expect(summary.missingCodes).toEqual([]);
    const karim = summary.lines.find(
      (l: { person: { employmentId: string } }) => l.person.employmentId === w.karim.employmentId,
    );
    // 7 h à 25 %, 1 h à 50 % (repos de jour), 2 h à 100 % (repos de nuit)
    expect(karim).toMatchObject({
      weeks: 1,
      transferred: false,
      hours: { OVERTIME_HOURS_25: 7, OVERTIME_HOURS_50: 1, OVERTIME_HOURS_100: 2 },
    });
    // La semaine en repos compensateur n'est pas payée
    expect(
      summary.lines.some(
        (l: { person: { employmentId: string } }) => l.person.employmentId === w.nadia.employmentId,
      ),
    ).toBe(false);
    if (overtimePeriodOf(W2) === MONTH) expect(summary.pendingValidation).toBe(1);
    // Le manager n'a pas accès à la paie
    await w.saraUser.session.send('get', `${P}/periods/${period}/overtime`).expect(403);

    const result = (await pay.send('post', `${P}/periods/${period}/overtime`).expect(200)).body;
    expect(result).toMatchObject({ employments: 1, weeks: 1, skipped: [] });
    const employees = (await pay.send('get', `${P}/periods/${period}/employees`).expect(200))
      .body as { employmentId: string; variables: Record<string, string> | null }[];
    expect(employees.find((e) => e.employmentId === w.karim.employmentId)?.variables).toMatchObject(
      { OVERTIME_HOURS_25: '7', OVERTIME_HOURS_50: '1', OVERTIME_HOURS_100: '2' },
    );
    // Répétable : même résultat, aucune semaine en double
    expect((await pay.send('post', `${P}/periods/${period}/overtime`).expect(200)).body.weeks).toBe(
      1,
    );

    const week = (await weekOf(w.saraUser.session, w.karim.employmentId, MON))!;
    expect(week.transferredPeriod).toBe(MONTH);
    expect(week.canReopen).toBe(false);
    expect(
      rule(await w.saraUser.session.send('post', `${O}/weeks/${week.id}/reopen`).expect(409)),
    ).toBe('OVERTIME_LOCKED');
    await expect(
      runInTenantContext(
        owner,
        { tenantId: w.t.tenantId },
        (tx) =>
          tx.$executeRaw`UPDATE overtime_weeks SET approved_day = 0 WHERE id = ${week.id}::uuid`,
      ),
    ).rejects.toThrow(/GHR_OVERTIME_LOCKED/);
  });

  it('compteurs : tableau de bord par personne et par mois, contingent', async () => {
    const year = Number(MONTH.slice(0, 4));
    const board = (await w.hr.session.send('get', `${O}/dashboard?year=${year}`).expect(200)).body;
    const karim = board.rows.find(
      (r: { person: { employmentId: string } }) => r.person.employmentId === w.karim.employmentId,
    );
    // Contingent de 10 h : 10 h validées, plus 3 h (férié) en attente si même année → dépassé
    const sameYear = overtimePeriodOf(W2).slice(0, 4) === MONTH.slice(0, 4);
    expect(karim).toMatchObject({
      approvedTotal: 600,
      paidMinutes: 600,
      capLevel: sameYear ? 'EXCEEDED' : 'WARNING',
    });
    // 7 × 1,25 + 1 × 1,5 + 2 × 2 = 14,25 heures majorées
    expect(karim.weightedHours).toBe(14.25);
    const nadia = board.rows.find(
      (r: { person: { employmentId: string } }) => r.person.employmentId === w.nadia.employmentId,
    );
    expect(nadia).toMatchObject({ approvedTotal: 240, restDays: 0.5, restReserveMinutes: 0 });
    expect(board.months).toHaveLength(12);
    expect(board.totals.approvedMinutes).toBe(840);
    // Le salarié : son compteur seulement
    const mine = (
      await w.nadiaUser.session.send('get', `${T}/me/overtime?year=${year}`).expect(200)
    ).body;
    expect(mine.counter).toMatchObject({ approvedTotal: 240, restDays: 0.5 });
    await w.nadiaUser.session.send('get', `${O}/dashboard`).expect(403);
  });

  it('isole les données d’un autre client et respecte la licence', async () => {
    const other = await tenantWithAdmin(app, superadmin, {
      modules: ['leave', 'contract', 'time', 'payroll'],
    });
    const week = (await weekOf(w.saraUser.session, w.karim.employmentId, W2))!;
    const request = (await w.saraUser.session.send('get', `${O}/requests`).expect(200)).body[0];
    for (const [path, body] of [
      [`${O}/weeks/${week.id}/decide`, { decision: 'APPROVE' }],
      [`${O}/weeks/${week.id}/reopen`, undefined],
      [`${O}/requests/${request.id}/decide`, { decision: 'APPROVE' }],
      [`${O}/requests/${request.id}/cancel`, undefined],
    ] as const) {
      expect((await other.browser.send('post', path, body)).status, path).toBe(404);
    }
    await other.browser
      .send('post', `${O}/requests`, {
        employmentId: w.karim.employmentId,
        date: FRI,
        minutes: 60,
        reason: 'Intrusion',
      })
      .expect(404);
    expect((await other.browser.send('get', `${O}/weeks`).expect(200)).body).toEqual([]);
    expect((await other.browser.send('get', `${O}/requests`).expect(200)).body).toEqual([]);
    expect((await other.browser.send('get', `${O}/dashboard`).expect(200)).body.rows).toEqual([]);
    const unlicensed = await tenantWithAdmin(app, superadmin, { modules: ['leave'] });
    expect((await unlicensed.browser.send('get', `${O}/weeks`).expect(403)).body.code).toBe(
      ErrorCode.MODULE_DISABLED,
    );
  });
});
