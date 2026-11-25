/**
 * Rappels et corrections de paie (ADR-075). Préparateur : l'administrateur du client (calcule,
 * détecte, demande) ; valideur : le responsable de paie (clôture, décide). Augmentation
 * rétroactive → rappel détecté, inclus, payé, puis référence ; bulletin rectificatif et
 * annulation (double validation, cumuls, régularisation du net) ; réouverture d'une période ;
 * profondeur des rappels ; isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import { assign, inviteAndActivate, tenantSignIn, tenantWithAdmin } from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const P = '/api/v1/payroll';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.PAYROLL_PERIOD_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

type Line = {
  code: string;
  employeeAmount: string;
  retroOrigin?: string;
  correctionOrigin?: string;
};
let w: Awaited<ReturnType<typeof world>>;

/**
 * Société MA01 (règles Maroc publiées) ; Amina 8 000, Bilal 9 000, Chadi 7 000, tous entrés en
 * 2020. Préparateur : l'administrateur ; valideur : un responsable de paie.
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
  await t.browser
    .send('post', `${P}/versions/${pack.id}/publish`, { version: pack.version })
    .expect(200);
  const hire = async (firstName: string, salary: string) => {
    const res = await t.browser
      .send('post', '/api/v1/employees', {
        firstName,
        lastName: 'Paie',
        companyId: company,
        hireDate: '2020-01-01',
      })
      .expect(201);
    const employmentId = res.body.employments[0].id as string;
    await profile(employmentId, '2020-01-01', salary);
    return { id: res.body.id as string, employmentId };
  };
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
  const amina = await hire('Amina', '8000');
  const bilal = await hire('Bilal', '9000');
  const chadi = await hire('Chadi', '7000');
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const account = await inviteAndActivate(app, t.browser, t.slug);
  await assign(t.browser, account.userId, roles.find((r) => r.code === 'PAYROLL_MANAGER')!.id);
  const validator = new Browser(app);
  await tenantSignIn(validator, account);
  // Bilal consulte ses bulletins
  const bilalAccount = await inviteAndActivate(app, t.browser, t.slug);
  await assign(t.browser, bilalAccount.userId, roles.find((r) => r.code === 'EMPLOYEE')!.id, [
    { type: 'SELF' },
  ]);
  await t.browser.send('patch', `/api/v1/employees/${bilal.id}`, { userId: bilalAccount.userId });
  const bilalSession = new Browser(app);
  await tenantSignIn(bilalSession, bilalAccount);
  return { t, company, amina, bilal, chadi, validator, bilalSession, profile };
}

/** Attend la fin du calcul (traité en arrière-plan par l'API) */
async function settle(periodId: string) {
  for (let i = 0; i < 150; i += 1) {
    const p = (await w.t.browser.send('get', `${P}/periods/${periodId}`).expect(200)).body;
    if (p.lastRun && !['QUEUED', 'RUNNING'].includes(p.lastRun.status)) return p;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The payroll run did not finish');
}
async function run(periodId: string) {
  await w.t.browser.send('post', `${P}/periods/${periodId}/runs`).expect(201);
  return settle(periodId);
}
async function close(periodId: string) {
  const p = await run(periodId);
  expect(p.lastRun.status).toBe('COMPLETED');
  await w.validator
    .send('post', `${P}/periods/${periodId}/close`, { runId: p.lastRun.id })
    .expect(200);
}
const open = async (period: string) =>
  (await w.t.browser.send('post', `${P}/periods`, { companyId: w.company, period }).expect(201))
    .body.id as string;
async function lines(
  periodId: string,
  employmentId: string,
): Promise<{ lines: Line[]; totals: Record<string, string> }> {
  const results = (await w.t.browser.send('get', `${P}/periods/${periodId}/results`).expect(200))
    .body as { id: string; employmentId: string }[];
  const result = results.find((r) => r.employmentId === employmentId)!;
  return (
    await w.t.browser.send('get', `${P}/periods/${periodId}/results/${result.id}`).expect(200)
  ).body;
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
  await owner.$disconnect();
});

const ids = {} as Record<'aug' | 'sep' | 'oct' | 'nov', string>;

describe('Rappels et corrections de paie', () => {
  it('août et septembre clôturés ; profondeur des rappels paramétrable', async () => {
    ids['aug'] = await open('2026-08');
    await close(ids['aug']);
    ids['sep'] = await open('2026-09');
    await close(ids['sep']);
    expect((await w.t.browser.send('get', `${P}/settings`).expect(200)).body).toEqual({
      retroMonths: 12,
    });
    await w.t.browser.send('put', `${P}/settings`, { retroMonths: 0 }).expect(400);
    await w.t.browser.send('put', `${P}/settings`, { retroMonths: 6 }).expect(200);
  }, 120_000);

  it('augmentation rétroactive : rappel détecté, décision exigée, payé sur octobre', async () => {
    // Amina passe à 9 000 au 1er septembre, après la clôture de septembre
    await w.profile(w.amina.employmentId, '2026-09-01', '9000');
    ids['oct'] = await open('2026-10');
    const detected = (
      await w.t.browser.send('post', `${P}/periods/${ids['oct']}/retros/detect`).expect(200)
    ).body;
    // Août : modifié (situation précédente close) mais sans écart → aucun rappel
    expect(detected.retros).toHaveLength(1);
    const retro = detected.retros[0];
    expect(retro).toMatchObject({
      origin: '2026-09',
      status: 'DETECTED',
      person: { employmentId: w.amina.employmentId },
    });
    expect(retro.changes).toContain('PAY_PROFILE');
    expect(retro.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'SALARY_BASE', employee: '1000.00' }),
      ]),
    );

    // Clôture refusée tant que le rappel n'est pas décidé
    const first = await run(ids['oct']);
    expect(
      rule(
        await w.validator
          .send('post', `${P}/periods/${ids['oct']}/close`, { runId: first.lastRun.id })
          .expect(422),
      ),
    ).toBe('RETRO_PENDING');
    await w.t.browser
      .send('post', `${P}/retros/${retro.id}/decide`, { include: false })
      .expect(400);
    await w.t.browser.send('post', `${P}/retros/${retro.id}/decide`, { include: true }).expect(200);
    // Décision après le calcul : il faut recalculer
    expect(
      rule(
        await w.validator
          .send('post', `${P}/periods/${ids['oct']}/close`, { runId: first.lastRun.id })
          .expect(422),
      ),
    ).toBe('RUN_STALE');
    await close(ids['oct']);
    const detail = await lines(ids['oct'], w.amina.employmentId);
    expect(detail.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'SALARY_BASE',
          retroOrigin: '2026-09',
          employeeAmount: '1000.00',
        }),
      ]),
    );
    const posted = (await w.t.browser.send('get', `${P}/periods/${ids['oct']}/retros`).expect(200))
      .body;
    expect(posted[0].status).toBe('POSTED');
    await w.t.browser.send('post', `${P}/retros/${retro.id}/decide`, { include: true }).expect(409);
  }, 120_000);

  it('bulletin rectificatif et annulation : double validation, cumuls, régularisation du net', async () => {
    // Bilal : erreur de salaire découverte sur août (9 500 et non 9 000)
    await w.profile(w.bilal.employmentId, '2026-08-01', '9500');
    await w.t.browser
      .send('post', `${P}/periods/${ids['oct']}/corrections`, {
        employmentId: w.bilal.employmentId,
        kind: 'RECTIFY',
        reason: 'Err',
      })
      .expect(400);
    const rectify = (
      await w.t.browser
        .send('post', `${P}/periods/${ids['aug']}/corrections`, {
          employmentId: w.bilal.employmentId,
          kind: 'RECTIFY',
          reason: 'Salaire de 9 500 depuis août',
        })
        .expect(201)
    ).body;
    expect(rectify).toMatchObject({ status: 'PENDING', origin: '2026-08', canDecide: false });
    expect(Number(rectify.netDelta)).toBeGreaterThan(0);
    expect(
      rule(
        await w.t.browser
          .send('post', `${P}/periods/${ids['aug']}/corrections`, {
            employmentId: w.bilal.employmentId,
            kind: 'CANCEL',
            reason: 'Doublon de demande',
          })
          .expect(409),
      ),
    ).toBe('CORRECTION_PENDING');
    // La personne qui demande ne décide pas
    expect(
      (
        await w.t.browser
          .send('post', `${P}/corrections/${rectify.id}/decide`, { decision: 'APPROVE' })
          .expect(403)
      ).body.code,
    ).toBe(ErrorCode.SOD_VIOLATION);
    const cumulBefore = (
      await w.t.browser
        .send('get', `${P}/employments/${w.bilal.employmentId}/cumulatives`)
        .expect(200)
    ).body[0];
    const approved = (
      await w.validator
        .send('post', `${P}/corrections/${rectify.id}/decide`, { decision: 'APPROVE' })
        .expect(200)
    ).body;
    expect(approved.status).toBe('APPROVED');
    const cumulAfter = (
      await w.t.browser
        .send('get', `${P}/employments/${w.bilal.employmentId}/cumulatives`)
        .expect(200)
    ).body[0];
    expect(Number(cumulAfter.totals.GROSS) - Number(cumulBefore.totals.GROSS)).toBeCloseTo(
      Number(approved.after.gross) - Number(approved.before.gross),
      2,
    );
    const pdf = await w.validator.send('get', `${P}/corrections/${rectify.id}/payslip`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // Le collaborateur voit le bulletin d'août remplacé et le rectificatif
    const mine = (await w.bilalSession.send('get', '/api/v1/account/payslips').expect(200))
      .body as {
      resultId: string;
      period: string;
      kind: string;
      status: string;
    }[];
    const august = mine.filter((p) => p.period === '2026-08');
    expect(august.map((p) => [p.kind, p.status]).sort()).toEqual([
      ['CORRECTED', 'VALID'],
      ['PAYSLIP', 'REPLACED'],
    ]);
    const corrected = august.find((p) => p.kind === 'CORRECTED')!;
    await w.bilalSession
      .send('get', `/api/v1/account/payslips/${corrected.resultId}/pdf`)
      .expect(200);

    // Chadi : bulletin de septembre annulé (versé à tort)
    const cancel = (
      await w.t.browser
        .send('post', `${P}/periods/${ids['sep']}/corrections`, {
          employmentId: w.chadi.employmentId,
          kind: 'CANCEL',
          reason: 'Bulletin versé à tort',
        })
        .expect(201)
    ).body;
    expect(Number(cancel.netDelta)).toBeLessThan(0);
    await w.validator
      .send('post', `${P}/corrections/${cancel.id}/decide`, { decision: 'REJECT' })
      .expect(400);
    await w.validator
      .send('post', `${P}/corrections/${cancel.id}/decide`, { decision: 'APPROVE' })
      .expect(200);

    // Novembre : rappels de Bilal (septembre, octobre), régularisations d'août et de septembre
    ids['nov'] = await open('2026-11');
    const detected = (
      await w.t.browser.send('post', `${P}/periods/${ids['nov']}/retros/detect`).expect(200)
    ).body;
    // Amina : septembre déjà rappelé, octobre calculé à 9 000 → rien ; Bilal : août rectifié
    expect(
      detected.retros.map((r: { origin: string; person: { employmentId: string } }) => [
        r.person.employmentId,
        r.origin,
      ]),
    ).toEqual([
      [w.bilal.employmentId, '2026-09'],
      [w.bilal.employmentId, '2026-10'],
    ]);
    const [sep, oct] = detected.retros as { id: string }[];
    await w.t.browser.send('post', `${P}/retros/${sep!.id}/decide`, { include: true }).expect(200);
    await w.t.browser
      .send('post', `${P}/retros/${oct!.id}/decide`, { include: false, comment: 'Payé à part' })
      .expect(200);
    await close(ids['nov']);
    const bilal = await lines(ids['nov'], w.bilal.employmentId);
    expect(bilal.lines.filter((l) => l.retroOrigin).map((l) => [l.code, l.retroOrigin])).toEqual(
      expect.arrayContaining([['SALARY_BASE', '2026-09']]),
    );
    expect(bilal.lines.some((l) => l.retroOrigin === '2026-10')).toBe(false);
    const adjustment = bilal.lines.find((l) => l.correctionOrigin === '2026-08')!;
    expect(adjustment.code).toBe('NET_ADJUSTMENT');
    expect(adjustment.employeeAmount).toBe(`-${approved.netDelta}`);
    const chadi = await lines(ids['nov'], w.chadi.employmentId);
    expect(chadi.lines.find((l) => l.correctionOrigin === '2026-09')?.employeeAmount).toBe(
      cancel.netDelta.replace('-', ''),
    );
    const settled = (await w.validator.send('get', `${P}/corrections?status=SETTLED`).expect(200))
      .body;
    expect(settled.map((c: { id: string }) => c.id).sort()).toEqual([cancel.id, rectify.id].sort());
  }, 180_000);

  it('réouverture : bloquée par une période ultérieure, double validation, puis nouvelle clôture', async () => {
    expect(
      rule(
        await w.t.browser
          .send('post', `${P}/periods/${ids['oct']}/reopenings`, { reason: 'Erreur de prime' })
          .expect(422),
      ),
    ).toBe('REOPEN_BLOCKED');
    const request = (
      await w.t.browser
        .send('post', `${P}/periods/${ids['nov']}/reopenings`, { reason: 'Prime oubliée' })
        .expect(201)
    ).body;
    expect(request).toMatchObject({ status: 'PENDING', blockers: [], canDecide: false });
    await w.t.browser
      .send('post', `${P}/periods/${ids['nov']}/reopenings`, { reason: 'Encore une fois' })
      .expect(409);
    await w.t.browser
      .send('post', `${P}/reopenings/${request.id}/decide`, { decision: 'APPROVE' })
      .expect(403);
    // La base refuse de rouvrir sans réouverture approuvée
    await expect(
      runInTenantContext(
        owner,
        { tenantId: w.t.tenantId },
        (tx) =>
          tx.$executeRaw`UPDATE payroll_periods SET status = 'OPEN', closed_at = NULL, closed_by = NULL, closed_run_id = NULL WHERE id = ${ids['oct']}::uuid`,
      ),
    ).rejects.toThrow(/immutable/);
    await w.validator
      .send('post', `${P}/reopenings/${request.id}/decide`, { decision: 'APPROVE' })
      .expect(200);
    const period = (await w.t.browser.send('get', `${P}/periods/${ids['nov']}`).expect(200)).body;
    expect(period.status).toBe('OPEN');
    // Cumuls : novembre retiré ; rappels et régularisations de novembre remis en cours
    const cumul = (
      await w.t.browser
        .send('get', `${P}/employments/${w.amina.employmentId}/cumulatives`)
        .expect(200)
    ).body[0];
    expect(cumul.periods).toEqual(['2026-08', '2026-09', '2026-10']);
    const corrections = (
      await w.validator.send('get', `${P}/corrections?status=APPROVED`).expect(200)
    ).body;
    expect(corrections).toHaveLength(2);
    expect(
      (await w.t.browser.send('get', `${P}/periods/${ids['nov']}/retros`).expect(200)).body.map(
        (r: { status: string }) => r.status,
      ),
    ).toEqual(['INCLUDED', 'EXCLUDED']);
    await close(ids['nov']);
    const again = (
      await w.t.browser
        .send('get', `${P}/employments/${w.amina.employmentId}/cumulatives`)
        .expect(200)
    ).body[0];
    expect(again.periods).toEqual(['2026-08', '2026-09', '2026-10', '2026-11']);
    expect((await w.validator.send('get', `${P}/reopenings`).expect(200)).body[0].status).toBe(
      'APPROVED',
    );
  }, 180_000);

  it('isole les données d’un autre client', async () => {
    const other = await tenantWithAdmin(app, superadmin, {
      modules: ['leave', 'contract', 'payroll'],
    });
    const retro = (await w.t.browser.send('get', `${P}/periods/${ids['nov']}/retros`).expect(200))
      .body[0];
    const correction = (await w.validator.send('get', `${P}/corrections`).expect(200)).body[0];
    for (const [method, path, body] of [
      ['get', `${P}/periods/${ids['nov']}/retros`, undefined],
      ['post', `${P}/periods/${ids['nov']}/retros/detect`, undefined],
      ['post', `${P}/retros/${retro.id}/decide`, { include: true }],
      [
        'post',
        `${P}/periods/${ids['aug']}/corrections`,
        {
          employmentId: w.bilal.employmentId,
          kind: 'CANCEL',
          reason: 'Intrusion test',
        },
      ],
      ['get', `${P}/corrections/${correction.id}/payslip`, undefined],
      ['post', `${P}/periods/${ids['oct']}/reopenings`, { reason: 'Intrusion test' }],
    ] as const) {
      expect((await other.browser.send(method, path, body)).status, path).toBe(404);
    }
    expect((await other.browser.send('get', `${P}/corrections`).expect(200)).body).toEqual([]);
    expect((await other.browser.send('get', `${P}/reopenings`).expect(200)).body).toEqual([]);
  }, 120_000);
});
