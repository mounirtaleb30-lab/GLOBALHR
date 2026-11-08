/**
 * Congés, suite (T5-10, ADR-059) : règles d'acquisition (validation), acquisition mensuelle au
 * prorata avec ancienneté, idempotence, clôture annuelle (report plafonné, expiration du
 * surplus), expiration des jours reportés ; calcul à la demande (droits, audit) ; justificatif
 * C3 d'une absence (dépôt, discrétion, unicité, conservation) ; demande d'annulation par le
 * collaborateur (circuit, refus, approbation et restitution, conflit avec les RH) ; import des
 * soldes (licence, anomalies, écritures).
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import {
  type AccrualPolicy,
  type PrismaClient,
  createPrismaClient,
  planAccruals,
  runLeaveAccruals,
} from '@ghr/database';
import {
  type FakeClamd,
  type FakeS3,
  samplePdf,
  startFakeClamd,
  startFakeS3,
} from '@ghr/server-kit/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { E, L, S, W, fr, leaveHelpers, plus, request_, rule } from './leave-helpers.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let s3: FakeS3;
let clamd: FakeClamd;
let appDb: PrismaClient;
const platform = platformDb();
const { user, world, leaveWorkflow } = leaveHelpers(() => ({ app, superadmin }));
const I = '/api/v1/imports';
const DT = '/api/v1/employee-settings/document-types';
/** Corps JSON d'une réponse (les envois binaires renvoient un Buffer) */
const json = <T>(res: request.Response) =>
  (Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body) as T;

beforeAll(async () => {
  [s3, clamd] = await Promise.all([startFakeS3(), startFakeClamd()]);
  app = await createApp(
    testConfig({
      STORAGE_S3_ENDPOINT: s3.endpoint,
      STORAGE_S3_ACCESS_KEY: 'test-access',
      STORAGE_S3_SECRET_KEY: 'test-secret',
      STORAGE_S3_BUCKET: 'ghr-test',
      ANTIVIRUS_MODE: 'clamav',
      CLAMAV_PORT: String(clamd.port),
      IMPORTS_RUNNER_ENABLED: 'true',
      IMPORTS_SWEEP_INTERVAL_MS: '300',
    }),
  );
  await app.init();
  // Rôle applicatif (comme le worker : RLS) pour simuler le passage du temps
  appDb = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await Promise.all([s3.close(), clamd.close(), appDb.$disconnect(), platform.$disconnect()]);
});

interface Balance {
  type: { code: string };
  periodStart: string;
  balance: number;
  available: number;
  entries: {
    entryType: string;
    quantity: number;
    comment: string | null;
    automatic: boolean;
    accrualPeriod: string | null;
  }[];
}

async function balancesOf(b: Browser, employeeId: string) {
  return (await b.send('get', `${L}/balances?employeeId=${employeeId}`).expect(200))
    .body as Balance[];
}
const balanceFor = (list: Balance[], code: string, year: number) =>
  list.find((x) => x.type.code === code && x.periodStart === `${year}-01-01`);

describe('Règles d’acquisition', () => {
  it('refuse une règle incohérente et enregistre une règle complète', async () => {
    const { t, types } = await world();
    const bad = (body: object) => t.browser.send('post', `${S}/types`, body);
    const base = { labels: fr('X'), category: 'ANNUAL', tracksBalance: true };
    // Acquisition sans droit annuel ni date ; ancienneté sans acquisition ; type non décompté
    expect(rule(await bad({ ...base, code: 'A1', accrualMethod: 'MONTHLY' }))).toBe(
      'LEAVE_POLICY_INVALID',
    );
    expect(
      rule(
        await bad({ ...base, code: 'A2', seniority: { stepYears: 5, stepDays: 1.5, maxDays: 6 } }),
      ),
    ).toBe('LEAVE_POLICY_INVALID');
    expect(
      rule(
        await bad({
          ...base,
          code: 'A3',
          tracksBalance: false,
          accrualMethod: 'MONTHLY',
          annualEntitlement: 18,
          accrualFrom: '2026-01-01',
        }),
      ),
    ).toBe('LEAVE_POLICY_INVALID');
    // Quantités par demi-journées : validation du schéma
    expect(
      (
        await bad({
          ...base,
          code: 'A4',
          accrualMethod: 'MONTHLY',
          annualEntitlement: 18.3,
          accrualFrom: '2026-01-01',
        })
      ).status,
    ).toBe(400);

    const created = await t.browser
      .send('post', `${S}/types`, {
        ...base,
        code: 'CPA',
        accrualMethod: 'MONTHLY',
        annualEntitlement: 18,
        accrualFrom: '2026-01-01',
        seniority: { stepYears: 5, stepDays: 1.5, maxDays: 6 },
        carryOverMaxDays: 5,
        carryOverExpiryMonths: 3,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      accrualMethod: 'MONTHLY',
      annualEntitlement: 18,
      accrualFrom: '2026-01-01',
      seniority: { stepYears: 5, stepDays: 1.5, maxDays: 6 },
      carryOverMaxDays: 5,
      carryOverExpiryMonths: 3,
      requiresDocument: false,
      documentTypeId: null,
    });
    // Modification contrôlée sur l'état complet : plus de report ⇒ l'échéance devient incohérente
    expect(
      rule(await t.browser.send('patch', `${S}/types/${created.body.id}`, { carryOverMaxDays: 0 })),
    ).toBe('LEAVE_POLICY_INVALID');
    // Justificatif exigé sans type de document
    expect(
      rule(await t.browser.send('patch', `${S}/types/${types.MAL}`, { requiresDocument: true })),
    ).toBe('LEAVE_POLICY_INVALID');
  });
});

describe('Acquisition automatique et clôture annuelle', () => {
  it('crédite au prorata avec l’ancienneté, sans double écriture ; reporte, fait expirer', async () => {
    const { t, hire } = await world();
    const y0 = new Date().getUTCFullYear() - 1;
    const policy: AccrualPolicy = {
      method: 'MONTHLY',
      annualHalves: 36,
      accrualFrom: `${y0}-01-01`,
      seniority: { stepYears: 5, stepHalves: 3, maxHalves: 12 },
    };
    const cpa = (
      await t.browser
        .send('post', `${S}/types`, {
          code: 'CPA',
          labels: fr('Congés acquis'),
          category: 'ANNUAL',
          tracksBalance: true,
          accrualMethod: 'MONTHLY',
          annualEntitlement: 18,
          accrualFrom: `${y0}-01-01`,
          seniority: { stepYears: 5, stepDays: 1.5, maxDays: 6 },
          carryOverMaxDays: 5,
          carryOverExpiryMonths: 3,
        })
        .expect(201)
    ).body.id as string;
    // Type réservé à la France : rien pour une société marocaine
    await t.browser
      .send('post', `${S}/types`, {
        code: 'FRX',
        labels: fr('France'),
        category: 'ANNUAL',
        tracksBalance: true,
        countryCode: 'FR',
        accrualMethod: 'MONTHLY',
        annualEntitlement: 25,
        accrualFrom: `${y0}-01-01`,
      })
      .expect(201);
    const chloe = await hire('Chloé', {
      hireDate: `${y0}-03-16`,
      seniorityDate: `${y0 - 10}-03-16`,
    });
    const span = {
      hireDate: `${y0}-03-16`,
      seniorityDate: `${y0 - 10}-03-16`,
      terminationDate: null,
    };
    const halves = (today: string, year = y0) =>
      planAccruals(policy, span, year, today).reduce((s, p) => s + p.halves, 0);

    // 1. Mi-juin : mars (au prorata), avril, mai — ancienneté de 10 ans (+3 j / an)
    const june = `${y0}-06-10`;
    const first = await runLeaveAccruals(appDb, t.tenantId, { today: june });
    expect(first.entries).toBeGreaterThanOrEqual(3);
    let list = await balancesOf(t.browser, chloe.id);
    const accrued = balanceFor(list, 'CPA', y0)!;
    expect(accrued.balance).toBe(halves(june) / 2);
    expect(accrued.entries.map((e) => e.accrualPeriod)).toEqual([
      `${y0}-03-01`,
      `${y0}-04-01`,
      `${y0}-05-01`,
    ]);
    expect(accrued.entries.every((e) => e.automatic && e.entryType === 'ACCRUAL')).toBe(true);
    expect(list.find((x) => x.type.code === 'FRX')).toBeUndefined();

    // 2. Idempotent : un second passage le même jour n'écrit rien pour Chloé
    await runLeaveAccruals(appDb, t.tenantId, { today: june });
    expect(balanceFor(await balancesOf(t.browser, chloe.id), 'CPA', y0)!.entries).toHaveLength(3);

    // 3. Début d'année suivante : fin des acquisitions, report de 5 j, surplus expiré
    const january = `${y0 + 1}-01-02`;
    await runLeaveAccruals(appDb, t.tenantId, { today: january });
    const yearTotal = halves(january);
    list = await balancesOf(t.browser, chloe.id);
    const closed = balanceFor(list, 'CPA', y0)!;
    expect(closed.balance).toBe(0);
    expect(closed.entries.filter((e) => e.entryType === 'ACCRUAL')).toHaveLength(10);
    expect(closed.entries.find((e) => e.entryType === 'CARRY_OVER')!.quantity).toBe(-5);
    expect(closed.entries.find((e) => e.entryType === 'EXPIRY')!.quantity).toBe(
      -(yearTotal / 2 - 5),
    );
    expect(balanceFor(list, 'CPA', y0 + 1)!.balance).toBe(5);
    await runLeaveAccruals(appDb, t.tenantId, { today: january });
    expect(balanceFor(await balancesOf(t.browser, chloe.id), 'CPA', y0 + 1)!.balance).toBe(5);

    // 4. 2 j pris en février ; à la fin mars, 3 des 5 j reportés expirent
    const feb = new Date(Date.UTC(y0 + 1, 1, 8));
    feb.setUTCDate(feb.getUTCDate() + ((8 - feb.getUTCDay()) % 7));
    const monday = feb.toISOString().slice(0, 10);
    const chloeEmployment = chloe.employmentId;
    await t.browser
      .send('post', `${L}/requests`, request_(chloeEmployment, cpa, monday, plus(monday, 1)))
      .expect(201);
    const april = `${y0 + 1}-04-02`;
    await runLeaveAccruals(appDb, t.tenantId, { today: april });
    const current = balanceFor(await balancesOf(t.browser, chloe.id), 'CPA', y0 + 1)!;
    const expiry = current.entries.find((e) => e.entryType === 'EXPIRY')!;
    expect(expiry).toMatchObject({
      quantity: -3,
      accrualPeriod: `${y0 + 1}-03-31`,
      automatic: true,
    });
    expect(current.balance).toBe(5 - 2 - 3 + halves(april, y0 + 1) / 2);
  });

  it('calcul à la demande : réservé au paramétrage, audité', async () => {
    const { t } = await world();
    const hr = await user(t, ['leave.request:manage'], [{ type: 'TENANT' }]);
    await hr.session.send('post', `${L}/accruals/run`).expect(403);
    const res = await t.browser.send('post', `${L}/accruals/run`).expect(200);
    expect(Object.keys(res.body).sort()).toEqual([
      'accruedDays',
      'carriedDays',
      'entries',
      'expiredDays',
    ]);
    const audit = await t.browser.send('get', '/api/v1/audit/logs?action=leave.accruals&limit=5');
    expect(audit.body.data.map((e: { action: string }) => e.action)).toContain(
      'leave.accruals_run',
    );
  });
});

describe('Justificatif d’absence', () => {
  it('dépôt C3 par l’absent, discrétion pour le manager, unicité et conservation', async () => {
    const { t, monday, types, alice, bob } = await world();
    const certificate = (
      await t.browser
        .send('post', DT, {
          code: 'CERTIF',
          labels: fr('Certificat médical'),
          defaultConfidentiality: 'C3',
          requiresExpiry: false,
        })
        .expect(201)
    ).body.id as string;
    await t.browser
      .send('patch', `${S}/types/${types.MAL}`, {
        requiresDocument: true,
        documentTypeId: certificate,
      })
      .expect(200);
    const bobUser = await user(
      t,
      [
        'leave.request:read',
        'leave.request:create',
        'employee.record:read',
        'employee.record:read_restricted',
      ],
      [{ type: 'SELF' }],
      bob.id,
    );
    const aliceUser = await user(t, ['leave.request:read'], [{ type: 'MANAGED_DIRECT' }], alice.id);

    const sick = await t.browser
      .send(
        'post',
        `${L}/requests`,
        request_(bob.employmentId, types.MAL, plus(monday, 14), plus(monday, 15)),
      )
      .expect(201);
    expect(sick.body).toMatchObject({ documentRequired: true, hasDocument: false, document: null });
    const mine = await bobUser.session.send('get', `${L}/requests/${sick.body.id}`).expect(200);
    expect(mine.body.can.attachDocument).toBe(true);

    const attach = (b: Browser, id: string) =>
      b.binary('post', `${L}/requests/${id}/document`, samplePdf(), {
        'X-File-Name': encodeURIComponent('arrêt.pdf'),
      });
    const attached = json<{ document: { id: string } }>(
      await attach(bobUser.session, sick.body.id).expect(200),
    );
    expect(attached).toMatchObject({ hasDocument: true, can: { attachDocument: false } });
    const documentId = attached.document.id;
    // Le manager sait que le justificatif est fourni, sans y accéder
    const seen = await aliceUser.session.send('get', `${L}/requests/${sick.body.id}`).expect(200);
    expect(seen.body).toMatchObject({ hasDocument: true, document: null });
    // Un seul justificatif ; conservé tant que l'absence y fait référence
    await attach(t.browser, sick.body.id).expect(409);
    await t.browser.send('delete', `${E}/${bob.id}/documents/${documentId}`).expect(409);
    // Le justificatif est au dossier, en C3
    const detail = await t.browser.send('get', `${E}/${bob.id}`).expect(200);
    expect(detail.body.documents.find((d: { id: string }) => d.id === documentId)).toMatchObject({
      confidentiality: 'C3',
    });

    // Type sans justificatif prévu : refus explicite
    await t.browser
      .send('post', `${L}/balances/adjustments`, {
        employmentId: bob.employmentId,
        leaveTypeId: types.CP,
        year: Number(monday.slice(0, 4)),
        entryType: 'ACCRUAL',
        quantity: 10,
        effectiveDate: `${monday.slice(0, 4)}-01-01`,
        comment: 'Droits',
      })
      .expect(201);
    const paid = await t.browser
      .send('post', `${L}/requests`, request_(bob.employmentId, types.CP, monday, plus(monday, 1)))
      .expect(201);
    const refusedDocument = await attach(t.browser, paid.body.id).expect(422);
    expect(json<{ errors: { code: string }[] }>(refusedDocument).errors[0]!.code).toBe(
      'LEAVE_DOCUMENT_NOT_ALLOWED',
    );
  });
});

describe('Demande d’annulation par le collaborateur', () => {
  it('circuit dédié : refus puis approbation avec restitution ; règles et conflit avec les RH', async () => {
    const { t, monday, types, alice, bob } = await world();
    const year = Number(monday.slice(0, 4));
    const aliceUser = await user(t, ['leave.request:read'], [{ type: 'MANAGED_DIRECT' }], alice.id);
    const bobUser = await user(
      t,
      ['leave.request:read', 'leave.request:create'],
      [{ type: 'SELF' }],
      bob.id,
    );
    await t.browser
      .send('post', `${L}/balances/adjustments`, {
        employmentId: bob.employmentId,
        leaveTypeId: types.CP,
        year,
        entryType: 'ACCRUAL',
        quantity: 10,
        effectiveDate: `${year}-01-01`,
        comment: 'Droits',
      })
      .expect(201);
    const absence = await t.browser
      .send('post', `${L}/requests`, request_(bob.employmentId, types.CP, monday, plus(monday, 1)))
      .expect(201);
    expect(absence.body.status).toBe('APPROVED');
    const ask = (b: Browser, id: string) =>
      b.send('post', `${L}/requests/${id}/cancellation-request`, { reason: 'Séjour reporté' });

    // Sans circuit actif : les RH annulent ; pour autrui : interdit
    expect(rule(await ask(bobUser.session, absence.body.id))).toBe(
      'CANCELLATION_APPROVAL_REQUIRED',
    );
    await leaveWorkflow(t, 'LEAVE_CANCELLATION', 'ANNULATION');
    await ask(t.browser, absence.body.id).expect(403);

    // Demande, puis refus du manager : l'absence reste validée, une nouvelle demande est possible
    const asked = await ask(bobUser.session, absence.body.id).expect(200);
    expect(asked.body.cancellation).toMatchObject({ reason: 'Séjour reporté' });
    expect(asked.body.can.requestCancellation).toBe(false);
    expect(rule(await ask(bobUser.session, absence.body.id))).toBe('LEAVE_CANCELLATION_PENDING');
    const decide = async (decision: 'APPROVE' | 'REJECT') => {
      const tasks = (await aliceUser.session.send('get', `${W}/tasks?status=OPEN`).expect(200)).body
        .data as { id: string; subjectType: string }[];
      const task = tasks.find((x) => x.subjectType === 'LEAVE_CANCELLATION')!;
      await aliceUser.session
        .send('post', `${W}/tasks/${task.id}/decision`, { decision })
        .expect(200);
    };
    await decide('REJECT');
    let state = await bobUser.session.send('get', `${L}/requests/${absence.body.id}`).expect(200);
    expect(state.body).toMatchObject({ status: 'APPROVED', cancellation: null });
    expect(state.body.can.requestCancellation).toBe(true);

    // Nouvelle demande, approuvée : annulation et restitution des 2 jours
    await ask(bobUser.session, absence.body.id).expect(200);
    await decide('APPROVE');
    state = await bobUser.session.send('get', `${L}/requests/${absence.body.id}`).expect(200);
    expect(state.body.status).toBe('CANCELLED');
    const balance = (await t.browser.send('get', `${L}/balances?employeeId=${bob.id}`).expect(200))
      .body[0];
    expect(balance).toMatchObject({ balance: 10, available: 10 });
    expect(balance.entries.at(-1)).toMatchObject({ entryType: 'CANCELLED', quantity: 2 });

    // Les RH annulent pendant une demande en cours : la demande est levée, la tâche close
    const other = await t.browser
      .send(
        'post',
        `${L}/requests`,
        request_(bob.employmentId, types.CP, plus(monday, 7), plus(monday, 8)),
      )
      .expect(201);
    await ask(bobUser.session, other.body.id).expect(200);
    await t.browser.send('post', `${L}/requests/${other.body.id}/cancel`, {}).expect(200);
    const open = (await aliceUser.session.send('get', `${W}/tasks?status=OPEN`).expect(200)).body
      .data as unknown[];
    expect(open).toHaveLength(0);

    // Absence déjà commencée : demande refusée (les RH l'annulent)
    const past = await t.browser
      .send(
        'post',
        `${L}/requests`,
        request_(bob.employmentId, types.JOUR, plus(monday, -28), plus(monday, -28)),
      )
      .expect(201);
    expect(rule(await ask(bobUser.session, past.body.id))).toBe('LEAVE_ALREADY_STARTED');

    const logs = (
      await t.browser
        .send('get', '/api/v1/audit/logs?action=leave.cancellation&limit=20')
        .expect(200)
    ).body.data.map((e: { action: string }) => e.action);
    expect(logs).toEqual(
      expect.arrayContaining(['leave.cancellation_requested', 'leave.cancellation_rejected']),
    );
  });
});

describe('Import des soldes', () => {
  it('reprend les soldes ligne par ligne (règles de l’écriture manuelle) ; licence exigée', async () => {
    const { t, monday, bob } = await world();
    const year = Number(monday.slice(0, 4));
    const number = (await t.browser.send('get', `${E}/${bob.id}`).expect(200)).body.employments[0]
      .employeeNumber as string;
    const csv = Buffer.from(
      [
        'company_code;employee_number;leave_type_code;year;entry_type;days;effective_date;comment',
        `MA01;${number};CP;${year};CARRY_OVER;4,5;${year}-01-01;Reprise au 31/12`,
        `MA01;${number};CP;${year};BONUS;1;${year}-01-01;Inconnu`,
        `MA01;999999;CP;${year};ACCRUAL;1;${year}-01-01;Inconnu`,
        `MA01;${number};CP;${year};ADJUSTMENT;0,3;${year}-01-01;Pas une demi-journée`,
        '',
      ].join('\r\n'),
      'utf8',
    );
    const upload = () =>
      t.browser.binary('post', `${I}?kind=LEAVE_BALANCES`, csv, {
        'X-File-Name': encodeURIComponent('soldes.csv'),
      });
    const created = await upload().expect(201);
    const job = json<{ id: string }>(created);
    const waitFor = async (statuses: string[]) => {
      for (let i = 0; i < 150; i++) {
        const res = (await t.browser.send('get', `${I}/${job.id}`).expect(200)).body as {
          status: string;
          counts: Record<string, number>;
        };
        if (statuses.includes(res.status)) return res;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('import never finished');
    };
    await waitFor(['SIMULATED']);
    const rows = (await t.browser.send('get', `${I}/${job.id}/rows?limit=10`).expect(200)).body
      .data as { status: string; errors: { column: string | null }[] }[];
    expect(rows.map((r) => r.status)).toEqual(['VALID', 'INVALID', 'INVALID', 'INVALID']);
    expect(rows[1]!.errors[0]!.column).toBe('entry_type');
    expect(rows[2]!.errors[0]!.column).toBe('employee_number');
    expect(rows[3]!.errors[0]!.column).toBe('days');

    await t.browser.send('post', `${I}/${job.id}/run`).expect(200);
    expect(await waitFor(['COMPLETED', 'COMPLETED_WITH_ERRORS'])).toMatchObject({
      status: 'COMPLETED',
      counts: { APPLIED: 1, SKIPPED: 3 },
    });
    const balance = (await t.browser.send('get', `${L}/balances?employeeId=${bob.id}`).expect(200))
      .body[0];
    expect(balance.balance).toBe(4.5);
    expect(balance.entries[0]).toMatchObject({
      entryType: 'CARRY_OVER',
      quantity: 4.5,
      comment: 'Reprise au 31/12',
      automatic: false,
    });

    // Module désactivé : import refusé d'emblée
    await superadmin
      .send('put', `/api/v1/platform/tenants/${t.tenantId}/modules/leave`, { enabled: false })
      .expect(200);
    const refused = await upload().expect(403);
    expect(json<{ code: string }>(refused).code).toBe(ErrorCode.MODULE_DISABLED);
  });
});
