/**
 * Temps et présences (ADR-071) avec les RÔLES SYSTÈME : DRH (horaires, connecteurs), manager
 * (planning, corrections et anomalies de son équipe, feuilles de temps), salariés (pointage,
 * feuille de temps), auditeur (lecture). Horaires et planning, pointage dans l'application,
 * journées et anomalies, feuilles de temps, connecteurs (envoi signé JSON / CSV, fichier,
 * API interrogée), isolation et licence.
 */
import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const T = '/api/v1/time';
const E = '/api/v1/employees';
const fr = (v: string) => ({ fr: v });
const TZ = 'Africa/Casablanca';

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
/** Lundi d'il y a deux semaines : toute la semaine est passée */
const M = (() => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 14);
  return day(d);
})();
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6].map((n) => plus(M, n)) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.TIME_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

type Session = { session: Browser; userId: string };
let w: Awaited<ReturnType<typeof world>>;

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'time'] });
  const company = (
    await t.browser
      .send('post', '/api/v1/organization/companies', {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: TZ,
        validFrom: '2019-01-01',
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
    return {
      id: res.body.id as string,
      employmentId: res.body.employments[0].id as string,
      number: res.body.employments[0].employeeNumber as string,
    };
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
  const auditor = await user('AUDITOR', [{ type: 'TENANT' }]);
  return { t, company, sara, karim, nadia, hr, saraUser, karimUser, nadiaUser, auditor };
}

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
}, 180_000);

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
  await owner.$disconnect();
});

const office = { start: '08:30', end: '17:30', breakMinutes: 60 };
const weekdays = (slot: object | null) => [slot, slot, slot, slot, slot, null, null];

describe('Temps et présences', () => {
  it('horaires, attribution à date, planning d’équipe ajustable', async () => {
    const hr = w.hr.session;
    const sara = w.saraUser.session;
    await sara
      .send('post', `${T}/schedules`, { code: 'X', labels: fr('X'), days: weekdays(office) })
      .expect(403);
    const bureau = (
      await hr
        .send('post', `${T}/schedules`, {
          code: 'BUREAU',
          labels: fr('Bureau'),
          toleranceMinutes: 10,
          days: weekdays(office),
        })
        .expect(201)
    ).body;
    expect(bureau.weeklyMinutes).toBe(5 * 480);
    const cadre = (
      await hr
        .send('post', `${T}/schedules`, {
          code: 'CADRE',
          labels: fr('Cadre'),
          captureMode: 'TIMESHEET',
          days: weekdays({ start: '09:00', end: '17:00', breakMinutes: 60 }),
        })
        .expect(201)
    ).body;
    await hr
      .send('post', `${T}/schedules`, {
        code: 'BAD',
        labels: fr('X'),
        days: weekdays({ start: '17:00', end: '09:00', breakMinutes: 0 }),
      })
      .expect(400);
    const matin = (
      await hr
        .send('post', `${T}/shift-types`, {
          code: 'MATIN',
          labels: fr('Matin'),
          start: '06:00',
          end: '14:00',
          breakMinutes: 30,
        })
        .expect(201)
    ).body;
    expect((await sara.send('get', `${T}/shift-types`).expect(200)).body).toHaveLength(1);
    await w.karimUser.session.send('get', `${T}/schedules`).expect(403);

    // Le manager attribue les horaires de son équipe, jamais le sien
    const from = plus(M, -7);
    await sara
      .send('post', `${T}/assignments`, {
        employmentId: w.karim.employmentId,
        scheduleId: bureau.id,
        validFrom: from,
      })
      .expect(201);
    await sara
      .send('post', `${T}/assignments`, {
        employmentId: w.nadia.employmentId,
        scheduleId: cadre.id,
        validFrom: from,
      })
      .expect(201);
    expect(
      rule(
        await sara
          .send('post', `${T}/assignments`, {
            employmentId: w.sara.employmentId,
            scheduleId: bureau.id,
            validFrom: from,
          })
          .expect(403),
      ),
    ).toBe('OWN_RECORD');
    expect(
      rule(
        await sara
          .send('post', `${T}/assignments`, {
            employmentId: w.karim.employmentId,
            scheduleId: bureau.id,
            validFrom: plus(from, -1),
          })
          .expect(409),
      ),
    ).toBe('ASSIGNMENT_OVERLAP');
    await w.karimUser.session
      .send('post', `${T}/assignments`, {
        employmentId: w.karim.employmentId,
        scheduleId: bureau.id,
        validFrom: MON,
      })
      .expect(403);

    const week = (await sara.send('get', `${T}/planning?from=${MON}&to=${SUN}`).expect(200)).body;
    // Périmètre « tout le client » (DRH) : toute l'équipe, dont la manager
    const all = (await hr.send('get', `${T}/planning?from=${MON}&to=${SUN}`).expect(200)).body;
    expect(
      all.people.map((x: { person: { displayName: string } }) => x.person.displayName),
    ).toEqual(['Karim Test', 'Nadia Test', 'Sara Test']);
    const karim = week.people.find(
      (p: { person: { displayName: string } }) => p.person.displayName === 'Karim Test',
    );
    expect(karim).toMatchObject({ canEdit: true, schedule: { code: 'BUREAU' } });
    expect(karim.days.map((d: { kind: string }) => d.kind)).toEqual([
      'WORK',
      'WORK',
      'WORK',
      'WORK',
      'WORK',
      'REST',
      'REST',
    ]);
    expect(karim.days[0]).toMatchObject({ start: '08:30', minutes: 480, source: 'SCHEDULE' });
    expect(
      week.people.find(
        (p: { person: { displayName: string } }) => p.person.displayName === 'Sara Test',
      ),
    ).toBeUndefined();

    // Ajustements : poste type, retour à l'horaire, repos
    const path = `${T}/planning/${w.karim.employmentId}/days`;
    expect(
      (await sara.send('put', path, { date: WED, kind: 'WORK', shiftTypeId: matin.id }).expect(200))
        .body,
    ).toMatchObject({
      start: '06:00',
      minutes: 450,
      source: 'MANUAL',
      shiftType: { code: 'MATIN' },
    });
    expect((await sara.send('delete', `${path}/${WED}`).expect(200)).body).toMatchObject({
      start: '08:30',
      source: 'SCHEDULE',
    });
    await sara.send('put', path, { date: THU, kind: 'REST', note: 'Récupération' }).expect(200);
    await sara.send('put', path, { date: WED, kind: 'WORK' }).expect(400);
    expect(
      rule(
        await sara
          .send('put', `${T}/planning/${w.sara.employmentId}/days`, { date: THU, kind: 'REST' })
          .expect(403),
      ),
    ).toBe('OWN_RECORD');

    const mine = (
      await w.karimUser.session.send('get', `${T}/me/planning?from=${MON}&to=${SUN}`).expect(200)
    ).body;
    expect(mine.people[0].days[3]).toMatchObject({ kind: 'REST', note: 'Récupération' });
    expect(
      (await w.karimUser.session.send('get', `${T}/planning?from=${MON}&to=${SUN}`).expect(200))
        .body.people,
    ).toEqual([]);
    expect(
      rule(await sara.send('get', `${T}/planning?from=${MON}&to=${plus(MON, 40)}`).expect(400)),
    ).toBe('RANGE_TOO_LONG');
  });

  it('pointage dans l’application : activation, réseaux autorisés, mode feuille de temps', async () => {
    const karim = w.karimUser.session;
    expect(rule(await karim.send('post', `${T}/me/punch`, { direction: 'IN' }).expect(403))).toBe(
      'WEB_CLOCKING_DISABLED',
    );
    await w.hr.session
      .send('put', `${T}/settings`, { webClocking: true, allowedNetworks: ['10.0.0.0/8'] })
      .expect(200);
    expect(rule(await karim.send('post', `${T}/me/punch`, { direction: 'IN' }).expect(403))).toBe(
      'NETWORK_NOT_ALLOWED',
    );
    await w.hr.session
      .send('put', `${T}/settings`, { allowedNetworks: ['127.0.0.1', '::1'] })
      .expect(200);
    const today = (await karim.send('post', `${T}/me/punch`, { direction: 'IN' }).expect(200)).body;
    expect(today).toMatchObject({
      webClocking: true,
      next: 'OUT',
      punches: [{ direction: 'IN', source: 'WEB' }],
    });
    expect(rule(await karim.send('post', `${T}/me/punch`, { direction: 'OUT' }).expect(409))).toBe(
      'PUNCH_TOO_CLOSE',
    );
    expect(
      rule(
        await w.nadiaUser.session.send('post', `${T}/me/punch`, { direction: 'IN' }).expect(422),
      ),
    ).toBe('TIMESHEET_MODE');
    expect((await w.nadiaUser.session.send('get', `${T}/me/today`).expect(200)).body).toMatchObject(
      { captureMode: 'TIMESHEET', webClocking: false },
    );
    await w.saraUser.session.send('put', `${T}/settings`, { webClocking: false }).expect(403);
  });

  it('journées et anomalies : retard, oubli, absence, repos ; corrections motivées ; justification', async () => {
    const sara = w.saraUser.session;
    const add = (date: string, time: string, direction: 'IN' | 'OUT', by = sara) =>
      by.send('post', `${T}/punches`, {
        employmentId: w.karim.employmentId,
        date,
        time,
        direction,
        reason: 'Oubli de badge',
      });
    await add(MON, '08:52', 'IN').expect(201);
    await add(MON, '17:30', 'OUT').expect(201);
    const forgotten = (await add(TUE, '08:30', 'IN').expect(201)).body;
    await add(FRI, '08:30', 'IN').expect(201);
    await add(FRI, '17:30', 'OUT').expect(201);
    await sara
      .send('post', `${T}/punches`, {
        employmentId: w.karim.employmentId,
        date: MON,
        time: '09:00',
        direction: 'IN',
      })
      .expect(400);
    expect(
      rule(
        await sara
          .send('post', `${T}/punches`, {
            employmentId: w.sara.employmentId,
            date: MON,
            time: '09:00',
            direction: 'IN',
            reason: 'Moi',
          })
          .expect(403),
      ),
    ).toBe('OWN_RECORD');
    await add(MON, '09:00', 'IN', w.karimUser.session).expect(403);

    await sara.send('post', `${T}/days/compute`, { from: MON, to: SUN }).expect(200);
    const days = async () =>
      (
        await sara
          .send('get', `${T}/attendance?from=${MON}&to=${SUN}&employmentId=${w.karim.employmentId}`)
          .expect(200)
      ).body as {
        date: string;
        status: string;
        anomalies: { code: string; minutes?: number }[];
        workedMinutes: number;
        punches: unknown[];
      }[];
    const of = async (date: string) => (await days()).find((d) => d.date === date)!;
    expect(await of(MON)).toMatchObject({
      status: 'ANOMALY',
      anomalies: [{ code: 'LATE', minutes: 22 }],
      workedMinutes: 458,
    });
    expect((await of(TUE)).anomalies).toEqual([{ code: 'MISSING_PUNCH' }]);
    expect((await of(WED)).anomalies).toEqual([{ code: 'ABSENCE' }]);
    expect(await of(THU)).toMatchObject({ status: 'REST', anomalies: [] });
    expect(await of(FRI)).toMatchObject({ status: 'OK', workedMinutes: 480 });

    // Correction : le pointage oublié est annulé (tracé), deux pointages exacts saisis → recalcul
    await sara
      .send('post', `${T}/punches/${forgotten.id}/cancel`, { reason: 'Doublon' })
      .expect(200);
    await add(TUE, '08:30', 'IN').expect(201);
    await add(TUE, '17:30', 'OUT').expect(201);
    const tue = await of(TUE);
    expect(tue).toMatchObject({ status: 'OK', workedMinutes: 480 });
    expect(tue.punches).toHaveLength(3); // l'annulé reste visible
    await sara
      .send('post', `${T}/punches/${forgotten.id}/cancel`, { reason: 'Encore' })
      .expect(409);

    // Justification d'une anomalie ; jamais d'un jour sans anomalie
    const resolved = (
      await sara
        .send('post', `${T}/days/${w.karim.employmentId}/${WED}/resolve`, {
          resolution: 'JUSTIFIED',
          comment: 'Formation externe',
        })
        .expect(200)
    ).body;
    expect(resolved).toMatchObject({
      status: 'RESOLVED',
      resolution: { kind: 'JUSTIFIED', comment: 'Formation externe' },
    });
    expect(
      rule(
        await sara
          .send('post', `${T}/days/${w.karim.employmentId}/${FRI}/resolve`, {
            resolution: 'ACCEPTED',
            comment: 'x x x',
          })
          .expect(409),
      ),
    ).toBe('DAY_NOT_ANOMALY');
    // Un recalcul ne perd pas la justification tant que l'anomalie est la même
    await sara.send('post', `${T}/days/compute`, { from: WED, to: WED }).expect(200);
    expect((await of(WED)).status).toBe('RESOLVED');

    // Visibilité : soi-même, l'auditeur ; un collègue n'a pas accès
    expect(
      (
        await w.karimUser.session
          .send('get', `${T}/me/attendance?from=${MON}&to=${SUN}`)
          .expect(200)
      ).body.length,
    ).toBeGreaterThanOrEqual(5);
    await w.nadiaUser.session.send('get', `${T}/attendance?from=${MON}&to=${SUN}`).expect(403);
    expect(
      (
        await w.auditor.session
          .send(
            'get',
            `${T}/attendance?from=${MON}&to=${SUN}&onlyAnomalies=true&employmentId=${w.karim.employmentId}`,
          )
          .expect(200)
      ).body.map((d: { date: string }) => d.date),
    ).toEqual([MON]);
    await w.auditor.session
      .send('post', `${T}/punches`, {
        employmentId: w.karim.employmentId,
        date: MON,
        time: '09:00',
        direction: 'IN',
        reason: 'x x x',
      })
      .expect(403);

    // La base refuse toute modification d'un pointage
    await expect(
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.timePunch.updateMany({
          where: { employmentId: w.karim.employmentId, status: 'VALID' },
          data: { localMinutes: 1 },
        }),
      ),
    ).rejects.toThrow(/GHR_PUNCH_IMMUTABLE/);
  });

  it('feuilles de temps : déclaration, envoi, refus motivé, validation, reprise dans les journées', async () => {
    const nadia = w.nadiaUser.session;
    const sara = w.saraUser.session;
    const days = Object.fromEntries([MON, TUE, WED, THU, FRI].map((d) => [d, 420]));
    expect(rule(await nadia.send('put', `${T}/me/timesheets/${TUE}`, { days }).expect(400))).toBe(
      'WEEK_START',
    );
    expect(
      rule(
        await w.karimUser.session.send('put', `${T}/me/timesheets/${MON}`, { days }).expect(422),
      ),
    ).toBe('TIMESHEET_MODE');
    const draft = (
      await nadia
        .send('put', `${T}/me/timesheets/${MON}`, { days: { ...days, [FRI]: 0 } })
        .expect(200)
    ).body;
    expect(draft).toMatchObject({ status: 'DRAFT', canEdit: true, planned: { [MON]: 420 } });
    await nadia.send('post', `${T}/me/timesheets/${MON}/submit`).expect(200);
    expect(rule(await nadia.send('put', `${T}/me/timesheets/${MON}`, { days }).expect(409))).toBe(
      'TIMESHEET_LOCKED',
    );
    const notes = (await sara.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(notes.some((n) => n.eventType === 'time.timesheet_submitted')).toBe(true);

    const pending = (await sara.send('get', `${T}/timesheets/pending`).expect(200)).body;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ canDecide: true, person: { displayName: 'Nadia Test' } });
    await sara
      .send('post', `${T}/timesheets/${pending[0].id}/decide`, { decision: 'REJECT' })
      .expect(400);
    await sara
      .send('post', `${T}/timesheets/${pending[0].id}/decide`, {
        decision: 'REJECT',
        comment: 'Vendredi manquant',
      })
      .expect(200);
    await nadia.send('put', `${T}/me/timesheets/${MON}`, { days, comment: 'Corrigé' }).expect(200);
    await nadia.send('post', `${T}/me/timesheets/${MON}/submit`).expect(200);
    const approved = (
      await sara
        .send('post', `${T}/timesheets/${pending[0].id}/decide`, { decision: 'APPROVE' })
        .expect(200)
    ).body;
    expect(approved).toMatchObject({ status: 'APPROVED', canDecide: false });

    const attendance = (
      await sara
        .send('get', `${T}/attendance?from=${MON}&to=${FRI}&employmentId=${w.nadia.employmentId}`)
        .expect(200)
    ).body;
    expect(attendance.map((d: { status: string }) => d.status)).toEqual([
      'OK',
      'OK',
      'OK',
      'OK',
      'OK',
    ]);
    expect(attendance[0].workedMinutes).toBe(420);
    await expect(
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.timeTimesheet.update({ where: { id: pending[0].id }, data: { comment: 'x' } }),
      ),
    ).rejects.toThrow(/GHR_TIMESHEET_FROZEN/);
  });

  let pushKey = '';
  it('connecteur à envoi : clé et signature HMAC, JSON et CSV, dédoublonnage, badges', async () => {
    const hr = w.hr.session;
    await w.saraUser.session.send('get', `${T}/connectors`).expect(403);
    const connector = (
      await hr
        .send('post', `${T}/connectors`, {
          code: 'BADGEUSE',
          labels: fr('Badgeuse du hall'),
          type: 'PUSH_API',
          identifier: 'BADGE',
          timezone: TZ,
          mapping: { identifier: 'badge', timestamp: 'horodatage', direction: 'sens' },
        })
        .expect(201)
    ).body;
    expect(connector).toMatchObject({
      hasIngestKey: false,
      ingestUrl: expect.stringContaining('/api/v1/time/ingest'),
    });
    await hr
      .send('post', `${T}/connectors`, {
        code: 'BAD',
        labels: fr('X'),
        type: 'PUSH_API',
        identifier: 'BADGE',
        timezone: 'Mars/Olympus',
      })
      .expect(400);
    await hr
      .send('post', `${T}/badges`, { employmentId: w.karim.employmentId, code: 'B-100' })
      .expect(201);
    expect(
      rule(
        await hr
          .send('post', `${T}/badges`, { employmentId: w.nadia.employmentId, code: 'b-100' })
          .expect(409),
      ),
    ).toBe('BADGE_TAKEN');

    const issued = await hr.send('post', `${T}/connectors/${connector.id}/key`).expect(200);
    expect(issued.headers['cache-control']).toBe('no-store');
    pushKey = issued.body.key;
    const send = (
      body: string,
      contentType = 'application/json',
      opts: { key?: string; ts?: number; sign?: string } = {},
    ) => {
      const key = opts.key ?? pushKey;
      const ts = opts.ts ?? Math.floor(Date.now() / 1000);
      const sig = opts.sign ?? createHmac('sha256', key).update(`${ts}.${body}`).digest('hex');
      return request(app.getHttpServer())
        .post(`${T}/ingest`)
        .set('Authorization', `Bearer ${key}`)
        .set('X-GHR-Timestamp', String(ts))
        .set('X-GHR-Signature', `sha256=${sig}`)
        .set('Content-Type', contentType)
        .send(body);
    };
    const json = JSON.stringify({
      punches: [
        {
          externalId: 'e1',
          badge: 'B-100',
          at: `${SAT}T09:00:00`,
          direction: 'IN',
          deviceId: 'HALL',
        },
        { externalId: 'e2', badge: 'B-100', at: `${SAT}T12:00:00`, direction: 'OUT' },
        { externalId: 'e3', badge: 'INCONNU', at: `${SAT}T12:00:00` },
        { externalId: 'e4', badge: 'B-100', at: 'hier' },
      ],
    });
    const first = (await send(json).expect(200)).body;
    expect(first).toMatchObject({ received: 4, accepted: 2, duplicates: 0 });
    expect(first.rejected).toEqual([
      { row: 3, reason: 'UNKNOWN_IDENTIFIER' },
      { row: 4, reason: 'INVALID_TIMESTAMP' },
    ]);
    expect((await send(json).expect(200)).body).toMatchObject({ accepted: 0, duplicates: 2 });
    // Authentification : signature, fraîcheur, clé
    await send(json, 'application/json', { sign: '0'.repeat(64) }).expect(401);
    await send(json, 'application/json', { ts: Math.floor(Date.now() / 1000) - 600 }).expect(401);
    await send(json, 'application/json', { key: `${w.t.tenantId}.${'x'.repeat(43)}` }).expect(401);
    // CSV (séparateur point-virgule, sens selon les valeurs du connecteur)
    const csv = `badge;horodatage;sens\nB-100;${SAT} 13:00;E\nB-100;${SAT} 15:00;S\n`;
    expect((await send(csv, 'text/csv').expect(200)).body).toMatchObject({
      received: 2,
      accepted: 2,
    });

    // Le samedi est un jour de repos : travail hors planning (5 h)
    await w.saraUser.session.send('post', `${T}/days/compute`, { from: SAT, to: SAT }).expect(200);
    const sat = (
      await w.saraUser.session
        .send('get', `${T}/attendance?from=${SAT}&to=${SAT}&employmentId=${w.karim.employmentId}`)
        .expect(200)
    ).body[0];
    expect(sat).toMatchObject({
      status: 'ANOMALY',
      anomalies: [{ code: 'UNPLANNED_WORK', minutes: 300 }],
      workedMinutes: 300,
    });
    expect(sat.punches[0]).toMatchObject({
      source: 'CONNECTOR',
      localTime: '09:00',
      deviceId: 'HALL',
      connector: { code: 'BADGEUSE' },
    });

    const runs = (await hr.send('get', `${T}/connectors/${connector.id}/runs`).expect(200)).body;
    expect(runs.map((r: { kind: string; status: string }) => `${r.kind}:${r.status}`)).toEqual([
      'PUSH:SUCCESS',
      'PUSH:PARTIAL',
      'PUSH:PARTIAL',
    ]);
    // Nouvelle clé : l'ancienne ne vaut plus
    const old = pushKey;
    pushKey = (await hr.send('post', `${T}/connectors/${connector.id}/key`).expect(200)).body.key;
    await send(json, 'application/json', { key: old }).expect(401);
    await hr.send('patch', `${T}/connectors/${connector.id}`, { isActive: false }).expect(200);
    expect(rule(await send(json).expect(409))).toBe('CONNECTOR_INACTIVE');
    await hr.send('patch', `${T}/connectors/${connector.id}`, { isActive: true }).expect(200);
  });

  it('fichier déposé (simulation puis intégration) et API interrogée (reprise, échec journalisé)', async () => {
    const hr = w.hr.session;
    const file = (
      await hr
        .send('post', `${T}/connectors`, {
          code: 'EXPORT',
          labels: fr('Export pointeuse'),
          type: 'FILE',
          identifier: 'EMPLOYEE_NUMBER',
          companyId: w.company,
          timezone: TZ,
          mapping: {
            identifier: 'Matricule',
            date: 'Date',
            time: 'Heure',
            direction: 'Sens',
            dateFormat: 'DD/MM/YYYY',
          },
        })
        .expect(201)
    ).body;
    const fmt = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    const content = Buffer.from(
      `Matricule,Date,Heure,Sens\n${w.karim.number},${fmt(SUN)},10:00,IN\n${w.karim.number},${fmt(SUN)},11:00,OUT\nZZZ999,${fmt(SUN)},10:00,IN\n`,
    );
    const upload = (simulate: boolean) =>
      hr.binary('post', `${T}/connectors/${file.id}/file?simulate=${simulate}`, content, {
        'X-File-Name': 'export.csv',
      });
    const parse = (res: request.Response) =>
      JSON.parse((res.body as Buffer).toString()) as {
        accepted: number;
        duplicates: number;
        rejected: { reason: string }[];
      };
    const simulated = parse(await upload(true).expect(200));
    expect(simulated).toMatchObject({ accepted: 2, rejected: [{ reason: 'UNKNOWN_IDENTIFIER' }] });
    const count = () =>
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.timePunch.count({ where: { connectorId: file.id } }),
      );
    expect(await count()).toBe(0);
    expect(parse(await upload(false).expect(200)).accepted).toBe(2);
    expect(parse(await upload(false).expect(200))).toMatchObject({ accepted: 0, duplicates: 2 });
    expect(await count()).toBe(2);
    expect(rule(await hr.send('post', `${T}/connectors/${file.id}/key`).expect(409))).toBe(
      'CONNECTOR_TYPE',
    );

    // API interrogée : serveur de pointage local (autorisé en test), jeton Bearer, reprise
    const seen: { auth?: string; since?: string | null }[] = [];
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      seen.push({ auth: req.headers.authorization, since: url.searchParams.get('since') });
      if (req.headers.authorization !== 'Bearer s3cr3t') {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          data: {
            items: [{ id: 'p1', employee: { badge: 'B-100' }, at: `${SUN}T16:00:00Z`, type: 'IN' }],
          },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const pull = (
        await hr
          .send('post', `${T}/connectors`, {
            code: 'API_POINTAGE',
            labels: fr('API du prestataire'),
            type: 'PULL_API',
            identifier: 'BADGE',
            timezone: TZ,
            mapping: {
              externalId: 'id',
              identifier: 'employee.badge',
              timestamp: 'at',
              direction: 'type',
            },
            pull: {
              url: `http://127.0.0.1:${port}/punches`,
              authType: 'BEARER',
              sinceParam: 'since',
              arrayPath: 'data.items',
              intervalMinutes: 5,
            },
            secret: 's3cr3t',
          })
          .expect(201)
      ).body;
      expect(pull).toMatchObject({ hasSecret: true, cursor: null });
      expect(JSON.stringify(pull)).not.toContain('s3cr3t');
      expect(
        (await hr.send('post', `${T}/connectors/${pull.id}/test`).expect(200)).body,
      ).toMatchObject({ accepted: 1 });
      expect(
        (await hr.send('post', `${T}/connectors/${pull.id}/pull`).expect(200)).body,
      ).toMatchObject({ accepted: 1 });
      expect((await hr.send('get', `${T}/connectors/${pull.id}`).expect(200)).body.cursor).toBe(
        `${SUN}T16:00:00.000Z`,
      );
      expect(
        (await hr.send('post', `${T}/connectors/${pull.id}/pull`).expect(200)).body,
      ).toMatchObject({ accepted: 0, duplicates: 1 });
      expect(seen.at(-1)).toEqual({ auth: 'Bearer s3cr3t', since: `${SUN}T16:00:00.000Z` });
      // Mauvais secret : échec signalé ET journalisé
      await hr.send('patch', `${T}/connectors/${pull.id}`, { secret: 'faux' }).expect(200);
      expect(rule(await hr.send('post', `${T}/connectors/${pull.id}/pull`).expect(502))).toBe(
        'PULL_FAILED',
      );
      const runs = (await hr.send('get', `${T}/connectors/${pull.id}/runs`).expect(200)).body;
      expect(runs[0]).toMatchObject({ kind: 'PULL', status: 'FAILED', error: 'HTTP 401' });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('isole les données d’un autre client et respecte la licence', async () => {
    const other = await tenantWithAdmin(app, superadmin, { modules: ['leave', 'time'] });
    const connector = (await w.hr.session.send('get', `${T}/connectors`).expect(200)).body[0].id;
    for (const path of [`${T}/connectors/${connector}`, `${T}/connectors/${connector}/runs`]) {
      expect((await other.browser.send('get', path)).status, path).toBe(404);
    }
    expect(
      (await other.browser.send('get', `${T}/attendance?from=${MON}&to=${SUN}`).expect(200)).body,
    ).toEqual([]);
    expect(
      (await other.browser.send('get', `${T}/planning?from=${MON}&to=${SUN}`).expect(200)).body
        .people,
    ).toEqual([]);
    await other.browser
      .send('post', `${T}/punches`, {
        employmentId: w.karim.employmentId,
        date: MON,
        time: '09:00',
        direction: 'IN',
        reason: 'Intrusion',
      })
      .expect(404);
    const unlicensed = await tenantWithAdmin(app, superadmin, { modules: ['leave'] });
    expect((await unlicensed.browser.send('get', `${T}/connectors`).expect(403)).body.code).toBe(
      ErrorCode.MODULE_DISABLED,
    );
  });
});
