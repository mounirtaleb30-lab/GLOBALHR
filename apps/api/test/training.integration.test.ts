/**
 * Formation et compétences (ADR-067) avec les RÔLES SYSTÈME et des périmètres restreints :
 * responsable formation d'une société, manager (équipe directe), salarié (soi-même, attribution
 * automatique). Catalogue, demandes motivées et circuit, sessions (places, présences, clôture),
 * compétences acquises, attestation PDF, évaluations à chaud et à froid, plan et budget,
 * isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { TrainingEvaluationsScheduler } from '../src/modules/training/index.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const T = '/api/v1/training';
const E = '/api/v1/employees';
const W = '/api/v1/workflow';
const fr = (v: string) => ({ fr: v });
const year = new Date().getUTCFullYear();

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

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

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.TRAINING_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['skill', 'training'] });
  const company = async (code: string, countryCode: string, currencyCode: string) =>
    (
      await t.browser
        .send('post', '/api/v1/organization/companies', {
          code,
          legalName: `${code} SA`,
          countryCode,
          currencyCode,
          timezone: 'UTC',
          validFrom: '2019-01-01',
          registrationNumber: 'RC-998877',
        })
        .expect(201)
    ).body.id as string;
  const ma = await company('MA01', 'MA', 'MAD');
  const ci = await company('CI01', 'CI', 'XOF');
  const hire = async (firstName: string, companyId: string, extra: object = {}) => {
    const res = await t.browser
      .send('post', E, { firstName, lastName: 'Test', companyId, hireDate: '2020-01-01', ...extra })
      .expect(201);
    return { id: res.body.id as string, employmentId: res.body.employments[0].id as string };
  };
  const sara = await hire('Sara', ma);
  const karim = await hire('Karim', ma, { assignment: { managerEmploymentId: sara.employmentId } });
  const paul = await hire('Paul', ci);
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string | null, scopes: object[], linkTo?: string) => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    if (role)
      await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  };
  // Responsable formation de la société marocaine ; manager de Karim ; Karim (soi-même)
  const tm = await user('TRAINING_MANAGER', [{ type: 'COMPANY', refId: ma }]);
  const saraUser = await user('MANAGER', [{ type: 'MANAGED_DIRECT' }], sara.id);
  const karimUser = await user(null, [], karim.id);
  return { t, ma, ci, sara, karim, paul, tm, saraUser, karimUser, user };
}

/** Référentiels et une formation complète (compétence, questionnaires à chaud et à froid) */
async function catalog(tm: Browser) {
  const domain = (
    await tm.send('post', `${T}/domains`, { code: 'MGT', labels: fr('Management') }).expect(201)
  ).body.id as string;
  const provider = (
    await tm
      .send('post', `${T}/providers`, { name: 'Institut Atlas', type: 'EXTERNAL' })
      .expect(201)
  ).body.id as string;
  const reasons = (await tm.send('post', `${T}/reasons/standard`).expect(200)).body as {
    id: string;
    code: string;
  }[];
  const hot = (
    await tm
      .send('post', `${T}/questionnaires`, {
        code: 'CHAUD',
        labels: fr('Évaluation à chaud'),
        kind: 'HOT',
        respondent: 'PARTICIPANT',
        questions: [
          { key: 'global', type: 'RATING', labels: fr('Satisfaction globale') },
          { key: 'useful', type: 'YES_NO', labels: fr('Utile pour votre poste ?') },
          { key: 'remarks', type: 'TEXT', labels: fr('Remarques'), required: false },
        ],
      })
      .expect(201)
  ).body.id as string;
  const cold = (
    await tm
      .send('post', `${T}/questionnaires`, {
        code: 'FROID',
        labels: fr('Évaluation à froid'),
        kind: 'COLD',
        respondent: 'MANAGER',
        questions: [
          {
            key: 'transfer',
            type: 'CHOICE',
            labels: fr('Mise en pratique'),
            choices: [
              { value: 'OUI', labels: fr('Oui') },
              { value: 'PARTIEL', labels: fr('En partie') },
              { value: 'NON', labels: fr('Non') },
            ],
          },
        ],
      })
      .expect(201)
  ).body.id as string;
  const category = (
    await tm
      .send('post', '/api/v1/skills/categories', {
        code: 'MGT',
        labels: fr('Management'),
        kind: 'BEHAVIORAL',
      })
      .expect(201)
  ).body.id as string;
  const skill = (
    await tm
      .send('post', '/api/v1/skills', {
        code: 'LEAD',
        labels: fr('Animer une équipe'),
        categoryId: category,
      })
      .expect(201)
  ).body.id as string;
  const course = (
    await tm
      .send('post', `${T}/courses`, {
        code: 'MGT101',
        title: 'Management d’équipe',
        domainId: domain,
        providerId: provider,
        modality: 'IN_PERSON',
        durationHours: 14,
        indicativeCost: 2000,
        currencyCode: 'MAD',
        hotQuestionnaireId: hot,
        coldQuestionnaireId: cold,
        coldDelayDays: 30,
        skills: [{ skillId: skill, level: 2 }],
      })
      .expect(201)
  ).body as { id: string; providerName: string };
  return { domain, provider, reasons, hot, cold, category, skill, course };
}

async function trainingWorkflow(admin: Browser) {
  const created = await admin
    .send('post', `${W}/definitions`, {
      code: 'FORMATION',
      labels: fr('Demande de formation'),
      subjectType: 'TRAINING_REQUEST',
    })
    .expect(201);
  const id = created.body.id as string;
  await admin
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
  await admin.send('post', `${W}/definitions/${id}/publish`).expect(200);
  await admin.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
}

describe('Formation : catalogue, demandes, sessions, évaluations, plan', () => {
  it('gère le catalogue (responsable formation), contrôle les références ; le salarié consulte', async () => {
    const w = await world();
    const c = await catalog(w.tm.session);
    expect(c.course.providerName).toBe('Institut Atlas');
    expect(c.reasons.map((r) => r.code)).toContain('REGLEMENTAIRE');
    // Questionnaire du mauvais type ; code en double
    expect(
      rule(
        await w.tm.session
          .send('post', `${T}/courses`, {
            code: 'X1',
            title: 'X',
            modality: 'REMOTE',
            durationHours: 2,
            hotQuestionnaireId: c.cold,
          })
          .expect(422),
      ),
    ).toBe('QUESTIONNAIRE_KIND');
    await w.tm.session
      .send('post', `${T}/domains`, { code: 'mgt', labels: fr('Doublon') })
      .expect(409);
    // Le salarié lit le catalogue, ne le modifie pas
    const seen = await w.karimUser.session.send('get', `${T}/courses`).expect(200);
    expect(seen.body.map((x: { code: string }) => x.code)).toEqual(['MGT101']);
    await w.karimUser.session
      .send('post', `${T}/domains`, { code: 'X', labels: fr('X') })
      .expect(403);
    // Sans le module : refus, même pour l'administrateur
    const other = await tenantWithAdmin(app, superadmin, { modules: ['leave'] });
    const disabled = await other.browser.send('get', `${T}/courses`).expect(403);
    expect(disabled.body.code).toBe(ErrorCode.MODULE_DISABLED);
  });

  it('demandes motivées : circuit avec le manager, saisie RH directe, jamais pour soi', async () => {
    const w = await world();
    const c = await catalog(w.tm.session);
    const reason = (code: string) => c.reasons.find((r) => r.code === code)!.id;
    const ask = (s: Browser, employmentId: string, extra: object = {}) =>
      s.send('post', `${T}/requests`, {
        employmentId,
        courseId: c.course.id,
        reasonId: reason('DEVELOPPEMENT'),
        ...extra,
      });
    // Sans circuit actif : seule la saisie RH est possible
    expect(rule(await ask(w.karimUser.session, w.karim.employmentId).expect(422))).toBe(
      'APPROVAL_REQUIRED',
    );
    await trainingWorkflow(w.t.browser);
    expect(
      rule(
        await ask(w.karimUser.session, w.karim.employmentId, {
          reasonId: reason('REGLEMENTAIRE'),
        }).expect(400),
      ),
    ).toBe('REASON_DETAILS_REQUIRED');
    const mine = (
      await ask(w.karimUser.session, w.karim.employmentId, {
        reasonId: reason('REGLEMENTAIRE'),
        reasonDetails: 'Habilitation obligatoire',
        desiredPeriod: 'Avant juin',
      }).expect(201)
    ).body;
    expect(mine).toMatchObject({
      status: 'PENDING_APPROVAL',
      origin: 'EMPLOYEE',
      estimatedCost: 2000,
      currencyCode: 'MAD',
      can: { withdraw: true },
    });
    // Le manager (N+1) décide ; le salarié est prévenu
    const tasks = await w.saraUser.session.send('get', `${W}/tasks`).expect(200);
    await w.saraUser.session
      .send('post', `${W}/tasks/${tasks.body.data[0].id}/decision`, { decision: 'APPROVE' })
      .expect(200);
    const approved = (await w.karimUser.session.send('get', `${T}/requests/${mine.id}`).expect(200))
      .body;
    expect(approved).toMatchObject({ status: 'APPROVED', planYear: year });
    const notices = (
      await w.karimUser.session.send('get', '/api/v1/account/notifications').expect(200)
    ).body.data as { eventType: string; link: string }[];
    expect(notices[0]).toMatchObject({
      eventType: 'workflow.request_approved',
      link: '/app/training',
    });
    // Saisie RH directe par le responsable formation (approuvée d'emblée)
    const direct = (await ask(w.tm.session, w.karim.employmentId).expect(201)).body;
    expect(direct).toMatchObject({ status: 'APPROVED', origin: 'HR', directEntry: true });
    // Hors de son périmètre (Côte d'Ivoire) : introuvable
    await ask(w.tm.session, w.paul.employmentId).expect(404);
    // Le salarié ne voit que ses demandes ; il ne peut pas annuler une demande approuvée
    const list = await w.karimUser.session.send('get', `${T}/requests`).expect(200);
    expect(list.body.data).toHaveLength(2);
    await w.karimUser.session.send('post', `${T}/requests/${direct.id}/cancel`).expect(403);
    // Retrait d'une demande en attente par son auteur
    const pending = (
      await ask(w.karimUser.session, w.karim.employmentId, {
        courseId: null,
        title: 'Excel avancé',
      }).expect(201)
    ).body;
    const withdrawn = await w.karimUser.session
      .send('post', `${T}/requests/${pending.id}/withdraw`)
      .expect(200);
    expect(withdrawn.body.status).toBe('CANCELLED');
  });

  it('sessions : places, présences, clôture → compétences, attestation, évaluations ; plan', async () => {
    const w = await world();
    const c = await catalog(w.tm.session);
    await trainingWorkflow(w.t.browser);
    const request = (
      await w.tm.session
        .send('post', `${T}/requests`, {
          employmentId: w.karim.employmentId,
          courseId: c.course.id,
          reasonId: c.reasons.find((r) => r.code === 'ADAPTATION')!.id,
        })
        .expect(201)
    ).body;
    // Session passée (pour noter la présence et clôturer), une place
    const session = (
      await w.tm.session
        .send('post', `${T}/sessions`, {
          courseId: c.course.id,
          companyId: w.ma,
          startDate: addDays(-3),
          endDate: addDays(-2),
          capacity: 1,
          cost: 3000,
          location: 'Casablanca',
        })
        .expect(201)
    ).body;
    expect(session).toMatchObject({ hours: 14, currencyCode: 'MAD', status: 'PLANNED' });
    // Société d'une autre personne ; session hors périmètre
    await w.tm.session
      .send('post', `${T}/sessions`, {
        courseId: c.course.id,
        companyId: w.ci,
        startDate: addDays(10),
        endDate: addDays(10),
      })
      .expect(404);
    const S = `${T}/sessions/${session.id}`;
    await w.tm.session
      .send('post', `${S}/participants`, {
        employmentId: w.karim.employmentId,
        requestId: request.id,
      })
      .expect(201);
    expect(
      (await w.tm.session.send('get', `${T}/requests/${request.id}`).expect(200)).body.status,
    ).toBe('ENROLLED');
    expect(
      rule(
        await w.tm.session
          .send('post', `${S}/participants`, { employmentId: w.sara.employmentId })
          .expect(422),
      ),
    ).toBe('SESSION_FULL');
    await w.tm.session.send('patch', S, { capacity: 3 }).expect(200);
    await w.tm.session
      .send('post', `${S}/participants`, { employmentId: w.sara.employmentId })
      .expect(201);
    expect(
      rule(
        await w.tm.session
          .send('post', `${S}/participants`, { employmentId: w.karim.employmentId })
          .expect(409),
      ),
    ).toBe('ALREADY_ENROLLED');
    expect(
      rule(
        await w.tm.session
          .send('post', `${S}/participants`, { employmentId: w.paul.employmentId })
          .expect(422),
      ),
    ).toBe('COMPANY_MISMATCH');
    const enrolled = (
      (await w.karimUser.session.send('get', '/api/v1/account/notifications').expect(200)).body
        .data as { eventType: string }[]
    ).map((n) => n.eventType);
    expect(enrolled).toContain('training.enrolled');

    // Clôture refusée tant que la présence n'est pas notée
    expect(rule(await w.tm.session.send('post', `${S}/complete`).expect(422))).toBe(
      'ATTENDANCE_INCOMPLETE',
    );
    const detail = (await w.tm.session.send('get', S).expect(200)).body as {
      participants: { id: string; employmentId: string }[];
    };
    const pid = (employmentId: string) =>
      detail.participants.find((p) => p.employmentId === employmentId)!.id;
    await w.tm.session
      .send('put', `${S}/participants/${pid(w.karim.employmentId)}/attendance`, {
        status: 'ATTENDED',
        hoursAttended: 14,
        result: 'PASSED',
      })
      .expect(200);
    await w.tm.session
      .send('put', `${S}/participants/${pid(w.sara.employmentId)}/attendance`, {
        status: 'ABSENT',
      })
      .expect(200);
    const completed = (await w.tm.session.send('post', `${S}/complete`).expect(200)).body;
    expect(completed.status).toBe('COMPLETED');
    expect(
      completed.participants.find(
        (p: { employmentId: string }) => p.employmentId === w.karim.employmentId,
      ),
    ).toMatchObject({
      hotEvaluation: 'PENDING',
      coldEvaluation: 'SCHEDULED',
    });
    // Session clôturée : figée (API et base)
    expect(rule(await w.tm.session.send('patch', S, { cost: 1 }).expect(409))).toBe(
      'SESSION_CLOSED',
    );
    const frozen = await runInTenantContext(
      owner,
      { tenantId: w.t.tenantId },
      (tx) => tx.$executeRaw`UPDATE training_sessions SET cost = 1 WHERE id = ${session.id}::uuid`,
    ).catch((e: Error) => e.message);
    expect(String(frozen)).toContain('GHR_TRAINING_SESSION_CLOSED');

    // Compétence acquise (niveau visé par la formation)
    const skills = await w.karimUser.session.send('get', `${E}/${w.karim.id}/skills`).expect(200);
    expect(skills.body[0]).toMatchObject({
      skillCode: 'LEAD',
      level: 2,
      sources: [expect.objectContaining({ source: 'TRAINING', level: 2 })],
    });
    // Attestation : gestionnaire et intéressé ; jamais pour un absent ni pour autrui
    const pdf = await w.tm.session
      .binary('get', `${T}/participants/${pid(w.karim.employmentId)}/attestation`)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const mine = (await w.karimUser.session.send('get', '/api/v1/account/trainings').expect(200))
      .body;
    expect(mine[0]).toMatchObject({ attestation: true, result: 'PASSED', hoursAttended: 14 });
    await w.karimUser.session
      .binary('get', `/api/v1/account/trainings/${pid(w.karim.employmentId)}/attestation`)
      .expect(200);
    expect(
      rule(
        await w.tm.session
          .send('get', `${T}/participants/${pid(w.sara.employmentId)}/attestation`)
          .expect(422),
      ),
    ).toBe('NOT_ATTENDED');
    await w.saraUser.session
      .binary('get', `/api/v1/account/trainings/${pid(w.karim.employmentId)}/attestation`)
      .expect(404);

    // Évaluation à chaud (le participant) : réponses contrôlées, remise définitive
    const evals = (
      await w.karimUser.session.send('get', '/api/v1/account/training-evaluations').expect(200)
    ).body as { id: string; kind: string }[];
    expect(evals.map((e) => e.kind)).toEqual(['HOT']);
    const E1 = `/api/v1/account/training-evaluations/${evals[0]!.id}`;
    expect(
      rule(await w.karimUser.session.send('post', E1, { answers: { global: 9 } }).expect(400)),
    ).toBe(ErrorCode.VALIDATION_FAILED);
    expect(
      rule(await w.karimUser.session.send('post', E1, { answers: { global: 4 } }).expect(400)),
    ).toBe('INVALID_ANSWERS');
    await w.karimUser.session
      .send('post', E1, { answers: { global: 4, useful: true, remarks: 'Très concret' } })
      .expect(200);
    expect(
      rule(
        await w.karimUser.session
          .send('post', E1, { answers: { global: 5, useful: true } })
          .expect(409),
      ),
    ).toBe('EVALUATION_NOT_AVAILABLE');
    // Évaluation à froid (le manager) : ouverte à l'échéance, prévenue une fois
    expect(
      (await w.saraUser.session.send('get', '/api/v1/account/training-evaluations').expect(200))
        .body,
    ).toEqual([]);
    await runInTenantContext(
      owner,
      { tenantId: w.t.tenantId },
      (tx) =>
        tx.$executeRaw`UPDATE training_evaluations SET available_at = now() - interval '1 hour'
                     WHERE kind = 'COLD'`,
    );
    const scheduler = app.get(TrainingEvaluationsScheduler);
    expect(await scheduler.sweep()).toBeGreaterThanOrEqual(1);
    const coldNotice = (
      (await w.saraUser.session.send('get', '/api/v1/account/notifications').expect(200)).body
        .data as { eventType: string; title: string }[]
    ).find((n) => n.eventType === 'training.evaluation_available');
    expect(coldNotice!.title).toContain('à froid');
    const cold = (
      await w.saraUser.session.send('get', '/api/v1/account/training-evaluations').expect(200)
    ).body[0];
    await w.saraUser.session
      .send('post', `/api/v1/account/training-evaluations/${cold.id}`, {
        answers: { transfer: 'PARTIEL' },
      })
      .expect(200);
    const results = (await w.tm.session.send('get', S).expect(200)).body.evaluations as {
      kind: string;
      submitted: number;
      questions: {
        key: string;
        average: number | null;
        yes: number | null;
        counts: object | null;
      }[];
    }[];
    expect(results.find((r) => r.kind === 'HOT')).toMatchObject({
      submitted: 1,
      questions: expect.arrayContaining([
        expect.objectContaining({ key: 'global', average: 4 }),
        expect.objectContaining({ key: 'useful', yes: 1 }),
      ]),
    });
    expect(results.find((r) => r.kind === 'COLD')!.questions[0]!.counts).toEqual({ PARTIEL: 1 });
    // Questionnaire utilisé : questions figées
    expect(
      rule(
        await w.tm.session
          .send('patch', `${T}/questionnaires/${c.hot}`, {
            questions: [{ key: 'x', type: 'TEXT', labels: fr('X') }],
          })
          .expect(409),
      ),
    ).toBe('QUESTIONNAIRE_IN_USE');

    // Plan et budget : réalisé (session clôturée), engagé (session à venir), prévu (demande)
    await w.tm.session
      .send('post', `${T}/sessions`, {
        courseId: c.course.id,
        companyId: w.ma,
        startDate: `${year}-12-15`,
        endDate: `${year}-12-16`,
        cost: 1000,
      })
      .expect(201);
    await w.tm.session
      .send('post', `${T}/requests`, {
        employmentId: w.sara.employmentId,
        courseId: c.course.id,
        reasonId: c.reasons.find((r) => r.code === 'EVOLUTION')!.id,
      })
      .expect(201);
    const plan = (
      await w.tm.session
        .send('post', `${T}/plans`, { companyId: w.ma, year, budget: 50000 })
        .expect(201)
    ).body;
    expect(plan).toMatchObject({
      currencyCode: 'MAD',
      approvedRequests: 1,
      totals: {
        planned: 2000,
        committed: 1000,
        actual: 3000,
        remaining: 44000,
        hours: 14,
        trainees: 1,
        sessions: 2,
      },
    });
    expect(plan.byDomain[0]).toMatchObject({ labels: { fr: 'Management' }, actual: 3000 });
    expect(
      rule(
        await w.tm.session
          .send('post', `${T}/plans`, { companyId: w.ma, year, budget: 1 })
          .expect(409),
      ),
    ).toBe('PLAN_EXISTS');
    await w.tm.session.send('post', `${T}/plans`, { companyId: w.ci, year, budget: 1 }).expect(404);
    await w.karimUser.session.send('get', `${T}/plans`).expect(403);

    // Isolation : un autre client ne voit ni la session ni la demande
    const other = await tenantWithAdmin(app, superadmin, { modules: ['skill', 'training'] });
    await other.browser.send('get', S).expect(404);
    await other.browser.send('get', `${T}/requests/${request.id}`).expect(404);
  });

  it('compétences : auto-déclaration, évaluation par le manager, droits', async () => {
    const w = await world();
    const c = await catalog(w.tm.session);
    const self = await w.karimUser.session
      .send('post', `${E}/${w.karim.id}/skills`, { skillId: c.skill, level: 2 })
      .expect(200);
    expect(self.body[0].sources).toEqual([expect.objectContaining({ source: 'SELF', level: 2 })]);
    const assessed = await w.saraUser.session
      .send('post', `${E}/${w.karim.id}/skills`, {
        skillId: c.skill,
        level: 3,
        comment: 'Anime bien les réunions',
      })
      .expect(200);
    expect(assessed.body[0]).toMatchObject({ level: 3 });
    expect(assessed.body[0].sources.map((s: { source: string }) => s.source).sort()).toEqual([
      'ASSESSED',
      'SELF',
    ]);
    // Karim n'évalue pas sa manager ; il retire sa propre déclaration, pas l'évaluation
    await w.karimUser.session
      .send('post', `${E}/${w.sara.id}/skills`, { skillId: c.skill, level: 4 })
      .expect(404);
    await w.karimUser.session
      .send('delete', `${E}/${w.karim.id}/skills/${c.skill}?source=ASSESSED`)
      .expect(403);
    const removed = await w.karimUser.session
      .send('delete', `${E}/${w.karim.id}/skills/${c.skill}?source=SELF`)
      .expect(200);
    expect(removed.body[0].sources).toHaveLength(1);
    // Référentiel : réservé à son gestionnaire
    await w.karimUser.session
      .send('post', '/api/v1/skills', { code: 'X', labels: fr('X'), categoryId: c.category })
      .expect(403);
  });
});
