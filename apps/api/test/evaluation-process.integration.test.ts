/**
 * Processus d'évaluation (ADR-086) de bout en bout : 1. le collaborateur saisit ses objectifs ;
 * 2. le manager les renvoie puis les valide (100 %) ; attente de la date d'ouverture (tâche
 * planifiée) ; 3. auto-évaluation : réalisations et taux par objectif ; 4. évaluation du manager
 * avec l'entretien d'évaluation planifié puis rapporté. Notifications de chaque étape.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { PerformanceRunner } from '../src/modules/performance/index.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
  today,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const P = '/api/v1/performance';
const E = '/api/v1/employees';
const fr = (v: string) => ({ fr: v });
const year = new Date().getUTCFullYear();

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.PERFORMANCE_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
  await owner.$disconnect();
});

interface Detail {
  id: string;
  status: string;
  objectives: { id: string; title: string; weight: number }[];
  objectivesReturnComment: string | null;
  selfAnswers: Record<string, unknown> | null;
  interview: {
    scheduledAt: string | null;
    mode: string | null;
    location: string | null;
    report: { summary: string | null } | null;
  };
  can: Record<string, boolean>;
}

async function world() {
  const t = await tenantWithAdmin(app, superadmin, {
    modules: ['skill', 'training', 'performance'],
  });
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
  const karim = await hire('Karim', { assignment: { managerEmploymentId: sara.employmentId } });
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string | null, scopes: object[], linkTo: string) => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    if (role) {
      await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    }
    await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return session;
  };
  const manager = await user('MANAGER', [{ type: 'MANAGED_DIRECT' }], sara.id);
  const employee = await user(null, [], karim.id);
  return { t, company, manager, employee };
}

const template = async (admin: Browser, code: string, withObjectives = true) =>
  (
    await admin
      .send('post', `${P}/templates`, {
        code,
        labels: fr(code),
        sections: [
          ...(withObjectives ? [{ key: 'obj', type: 'OBJECTIVES', labels: fr('Objectifs') }] : []),
          { key: 'global', type: 'OVERALL', labels: fr('Appréciation') },
        ],
      })
      .expect(201)
  ).body.id as string;

const campaignBody = (company: string, templateId: string, extra: object = {}) => ({
  code: `EV${year}`,
  labels: fr(`Évaluation ${year}`),
  kind: 'ANNUAL',
  year,
  companyIds: [company],
  hiredBefore: today(),
  dueDate: addDays(60),
  selfAssessment: true,
  hrReview: false,
  signature: false,
  objectivesByEmployee: true,
  selfAssessmentOpensOn: addDays(30),
  defaultTemplateId: templateId,
  ...extra,
});

const events = async (session: Browser) =>
  (
    (await session.send('get', '/api/v1/account/notifications').expect(200)).body.data as {
      eventType: string;
      body: string;
    }[]
  ).map((n) => n.eventType);

describe('Processus d’évaluation en quatre étapes', () => {
  it('objectifs saisis, renvoyés, validés ; ouverture datée ; auto-évaluation ; entretien', async () => {
    const { t, company, manager, employee } = await world();
    const withObjectives = await template(t.browser, 'GRILLE_OBJ');
    const withoutObjectives = await template(t.browser, 'GRILLE_SANS', false);

    // Campagne : date d'ouverture exigée, grille avec une section Objectifs
    const noDate = await t.browser
      .send(
        'post',
        `${P}/campaigns`,
        campaignBody(company, withObjectives, { selfAssessmentOpensOn: null }),
      )
      .expect(400);
    expect(rule(noDate)).toBe('OPENING_DATE_REQUIRED');
    const noSection = await t.browser
      .send('post', `${P}/campaigns`, campaignBody(company, withoutObjectives))
      .expect(400);
    expect(rule(noSection)).toBe('TEMPLATE_INVALID');
    const campaign = (
      await t.browser
        .send('post', `${P}/campaigns`, campaignBody(company, withObjectives))
        .expect(201)
    ).body as { id: string; objectivesByEmployee: boolean; selfAssessmentOpensOn: string };
    expect(campaign).toMatchObject({
      objectivesByEmployee: true,
      selfAssessmentOpensOn: addDays(30),
    });
    await t.browser.send('post', `${P}/campaigns/${campaign.id}/launch`).expect(200);

    // ── Étape 1 : le collaborateur saisit ses objectifs ──
    const [mine] = (await employee.send('get', `${P}/reviews?scope=mine`).expect(200)).body as {
      id: string;
      status: string;
    }[];
    expect(mine!.status).toBe('OBJECTIVES_SETTING');
    expect(await events(employee)).toContain('performance.objectives_setting');
    const R = `${P}/reviews/${mine!.id}`;
    const empty = await employee.send('post', `${R}/objectives/submit`).expect(422);
    expect(rule(empty)).toBe('OBJECTIVES_REQUIRED');
    await employee
      .send('post', `${R}/objectives`, { title: 'Réduire les délais', weight: 60 })
      .expect(201);
    const second = (
      await employee
        .send('post', `${R}/objectives`, { title: 'Former deux collègues', weight: 30 })
        .expect(201)
    ).body as Detail;
    // L'auto-évaluation n'est pas encore ouverte
    await employee.send('put', `${R}/self`, { answers: {} }).expect(409);
    const submitted = (await employee.send('post', `${R}/objectives/submit`).expect(200))
      .body as Detail;
    expect(submitted.status).toBe('OBJECTIVES_VALIDATION');
    await employee
      .send('patch', `${R}/objectives/${second.objectives[1]!.id}`, { weight: 40 })
      .expect(403);
    expect(await events(manager)).toContain('performance.objectives_validation');

    // ── Étape 2 : le manager renvoie, puis valide ──
    const short = await manager.send('post', `${R}/objectives/validate`).expect(422);
    expect(rule(short)).toBe('OBJECTIVE_WEIGHTS');
    await manager
      .send('post', `${R}/objectives/return`, { comment: 'Ajoutez 10 % sur la formation.' })
      .expect(200);
    const returned = (await employee.send('get', R).expect(200)).body as Detail;
    expect(returned).toMatchObject({
      status: 'OBJECTIVES_SETTING',
      objectivesReturnComment: 'Ajoutez 10 % sur la formation.',
    });
    expect(await events(employee)).toContain('performance.objectives_returned');
    await employee
      .send('patch', `${R}/objectives/${second.objectives[1]!.id}`, { weight: 40 })
      .expect(200);
    await employee.send('post', `${R}/objectives/submit`).expect(200);
    const validated = (await manager.send('post', `${R}/objectives/validate`).expect(200))
      .body as Detail;
    expect(validated.status).toBe('OBJECTIVES_VALIDATED');
    expect(await events(employee)).toContain('performance.objectives_validated');

    // Entretien planifié : le collaborateur est prévenu
    const at = `${addDays(35)}T09:30:00.000Z`;
    await manager
      .send('post', `${R}/interview/plan`, {
        scheduledAt: at,
        mode: 'ON_SITE',
        location: 'Salle 2',
      })
      .expect(200);
    const planned = (await employee.send('get', R).expect(200)).body as Detail;
    expect(planned.interview).toMatchObject({
      scheduledAt: at,
      mode: 'ON_SITE',
      location: 'Salle 2',
    });
    expect(await events(employee)).toContain('performance.interview_scheduled');

    // ── Ouverture datée (tâche planifiée) ──
    const runner = app.get(PerformanceRunner);
    expect(await runner.processTenant(t.tenantId)).toBe(0);
    await runInTenantContext(
      owner,
      { tenantId: t.tenantId },
      (tx) =>
        tx.$executeRaw`UPDATE review_campaigns SET self_assessment_opens_on = CURRENT_DATE
                     WHERE id = ${campaign.id}::uuid`,
    );
    expect(await runner.processTenant(t.tenantId)).toBe(1);
    expect(await runner.processTenant(t.tenantId)).toBe(0);
    const opened = (await employee.send('get', R).expect(200)).body as Detail;
    expect(opened.status).toBe('SELF_ASSESSMENT');
    expect(opened.can.editObjectives).toBe(false);
    expect(await events(employee)).toContain('performance.self_assessment');

    // ── Étape 3 : réalisations et taux par objectif, exigés ──
    const [o1, o2] = opened.objectives;
    await employee
      .send('put', `${R}/self`, {
        answers: { obj: { objectives: { [o1!.id]: { achievement: 90 } } } },
      })
      .expect(200);
    const incomplete = await employee.send('post', `${R}/self/submit`).expect(422);
    expect(rule(incomplete)).toBe('ANSWERS_INCOMPLETE');
    await employee
      .send('put', `${R}/self`, {
        answers: {
          obj: {
            objectives: {
              [o1!.id]: { achievement: 90, comment: 'Délais passés de 5 à 3 jours.' },
              [o2!.id]: { achievement: 100, comment: 'Deux collègues autonomes.' },
            },
          },
        },
      })
      .expect(200);
    const sent = (await employee.send('post', `${R}/self/submit`).expect(200)).body as Detail;
    expect(sent.status).toBe('MANAGER_REVIEW');

    // ── Étape 4 : évaluation du manager et entretien d'évaluation ──
    const seen = (await manager.send('get', R).expect(200)).body as Detail;
    expect(JSON.stringify(seen.selfAnswers)).toContain('Délais passés de 5 à 3 jours.');
    expect(seen.can).toMatchObject({ reportInterview: true, editObjectives: true });
    // Le manager peut encore ajuster les objectifs (total 100 %)
    await manager.send('patch', `${R}/objectives/${o1!.id}`, { weight: 50 }).expect(200);
    await manager.send('patch', `${R}/objectives/${o2!.id}`, { weight: 50 }).expect(200);
    await manager
      .send('put', `${R}/manager`, {
        answers: {
          obj: { objectives: { [o1!.id]: { achievement: 85 }, [o2!.id]: { achievement: 100 } } },
          global: { rating: 4 },
        },
      })
      .expect(200);
    const noInterview = await manager.send('post', `${R}/manager/submit`).expect(422);
    expect(rule(noInterview)).toBe('INTERVIEW_REQUIRED');
    await manager
      .send('put', `${R}/interview`, {
        heldOn: today(),
        mode: 'ON_SITE',
        durationMinutes: 60,
        summary: 'Bonne année, délais nettement réduits.',
        strengths: 'Rigueur, transmission.',
        improvements: 'Anticiper les clôtures.',
        wishes: 'Formation à la paie avancée.',
      })
      .expect(200);
    // Le collaborateur ne voit pas encore le compte rendu
    expect(
      ((await employee.send('get', R).expect(200)).body as Detail).interview.report,
    ).toBeNull();
    const done = (await manager.send('post', `${R}/manager/submit`).expect(200)).body as Detail;
    expect(done.status).toBe('COMPLETED');
    const final = (await employee.send('get', R).expect(200)).body as Detail;
    expect(final.interview.report?.summary).toBe('Bonne année, délais nettement réduits.');
  });

  it('sans compte, le manager saisit et valide lui-même les objectifs', async () => {
    const { t, company } = await world();
    const grid = await template(t.browser, 'GRILLE_OBJ');
    const omar = (
      await t.browser
        .send('post', E, {
          firstName: 'Omar',
          lastName: 'Test',
          companyId: company,
          hireDate: '2020-01-01',
        })
        .expect(201)
    ).body as { employments: { id: string }[] };
    const campaign = (
      await t.browser
        .send('post', `${P}/campaigns`, campaignBody(company, grid, { code: `EVB${year}` }))
        .expect(201)
    ).body.id as string;
    await t.browser.send('post', `${P}/campaigns/${campaign}/launch`).expect(200);
    const reviews = (await t.browser.send('get', `${P}/campaigns/${campaign}/reviews`).expect(200))
      .body as { id: string; employmentId: string; status: string }[];
    const review = reviews.find((r) => r.employmentId === omar.employments[0]!.id)!;
    expect(review.status).toBe('OBJECTIVES_VALIDATION');
    // Le renvoi n'a pas de sens sans compte
    const back = await t.browser
      .send('post', `${P}/reviews/${review.id}/objectives/return`, { comment: 'À revoir' })
      .expect(409);
    expect(rule(back)).toBe('NOT_YOUR_STEP');
  });
});
