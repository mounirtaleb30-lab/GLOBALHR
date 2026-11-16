/**
 * Entretiens et performance (ADR-068) avec les RÔLES SYSTÈME : DRH (campagnes, revue RH),
 * manager (évaluateur de son équipe), salariés (auto-évaluation, signature), dont un sans
 * compte. Grilles, campagne, lancement, étapes, visibilité, objectifs pondérés, plan de
 * développement (demande de formation), figement, clôture, isolation.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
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
const R = `${P}/reviews`;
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
  res.body.code === ErrorCode.PERFORMANCE_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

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
  const nadia = await hire('Nadia', { assignment: { managerEmploymentId: sara.employmentId } });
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
  const hr = await user('HR_DIRECTOR', [{ type: 'TENANT' }]);
  const saraUser = await user('MANAGER', [{ type: 'MANAGED_DIRECT' }], sara.id);
  const karimUser = await user(null, [], karim.id);
  // Référentiels : compétence, motif de formation, circuit de demande de formation
  const category = (
    await t.browser
      .send('post', '/api/v1/skills/categories', {
        code: 'MGT',
        labels: fr('Management'),
        kind: 'BEHAVIORAL',
      })
      .expect(201)
  ).body.id as string;
  const skill = (
    await t.browser
      .send('post', '/api/v1/skills', { code: 'LEAD', labels: fr('Animer'), categoryId: category })
      .expect(201)
  ).body.id as string;
  const reasons = (await t.browser.send('post', '/api/v1/training/reasons/standard').expect(200))
    .body as { id: string; code: string }[];
  const def = (
    await t.browser
      .send('post', `${W}/definitions`, {
        code: 'FORMATION',
        labels: fr('Formation'),
        subjectType: 'TRAINING_REQUEST',
      })
      .expect(201)
  ).body.id as string;
  await t.browser
    .send('put', `${W}/definitions/${def}/draft`, {
      graph: {
        nodes: [
          { key: 'start', type: 'start', labels: fr('Début') },
          {
            key: 'rh',
            type: 'approval',
            labels: fr('RH'),
            approvers: [{ type: 'ROLE', roleCode: 'HR_DIRECTOR' }],
            mode: 'ANY',
          },
          { key: 'ok', type: 'end', result: 'APPROVED', labels: fr('OK') },
          { key: 'ko', type: 'end', result: 'REJECTED', labels: fr('KO') },
        ],
        transitions: [
          { from: 'start', to: 'rh' },
          { from: 'rh', to: 'ok', outcome: 'APPROVED' },
          { from: 'rh', to: 'ko', outcome: 'REJECTED' },
        ],
      },
    })
    .expect(200);
  await t.browser.send('post', `${W}/definitions/${def}/publish`).expect(200);
  await t.browser.send('patch', `${W}/definitions/${def}`, { isActive: true }).expect(200);
  return { t, company, sara, karim, nadia, hr, saraUser, karimUser, skill, reasons, user };
}

const sections = (skill: string) => [
  { key: 'objectifs', type: 'OBJECTIVES', labels: fr('Objectifs de l’année') },
  {
    key: 'bilan',
    type: 'QUESTIONS',
    labels: fr('Bilan'),
    answeredBy: 'BOTH',
    questions: [
      { key: 'global', type: 'RATING', labels: fr('Année écoulée') },
      { key: 'remarques', type: 'TEXT', labels: fr('Remarques'), required: false },
    ],
  },
  {
    key: 'competences',
    type: 'SKILLS',
    labels: fr('Compétences'),
    skills: [{ skillId: skill, expectedLevel: 3 }],
  },
  { key: 'suivants', type: 'NEXT_OBJECTIVES', labels: fr('Objectifs suivants') },
  { key: 'pdi', type: 'DEVELOPMENT', labels: fr('Développement') },
  { key: 'global', type: 'OVERALL', labels: fr('Appréciation') },
];

describe('Entretiens annuels', () => {
  it('déroule les étapes avec la bonne visibilité, objectifs pondérés et plan de développement', async () => {
    const w = await world();
    const hr = w.hr.session;
    const template = (
      await hr
        .send('post', `${P}/templates`, {
          code: 'ANNUEL',
          labels: fr('Grille annuelle'),
          sections: sections(w.skill),
        })
        .expect(201)
    ).body.id as string;
    // Grille mal formée : deux appréciations globales
    await hr
      .send('post', `${P}/templates`, {
        code: 'BAD',
        labels: fr('X'),
        sections: [
          { key: 'a', type: 'OVERALL', labels: fr('A') },
          { key: 'b', type: 'OVERALL', labels: fr('B') },
        ],
      })
      .expect(400);
    const campaign = (
      await hr
        .send('post', `${P}/campaigns`, {
          code: `EA${year}`,
          labels: fr(`Entretiens annuels ${year}`),
          kind: 'ANNUAL',
          year,
          companyIds: [w.company],
          hiredBefore: today(),
          dueDate: addDays(30),
          selfAssessment: true,
          hrReview: true,
          signature: true,
          defaultTemplateId: template,
        })
        .expect(201)
    ).body.id as string;
    const preview = (await hr.send('get', `${P}/campaigns/${campaign}/preview`).expect(200)).body;
    expect(preview).toMatchObject({ eligible: 3, withoutEvaluator: 1 });
    // Le manager ne gère pas les campagnes
    await w.saraUser.session.send('post', `${P}/campaigns/${campaign}/launch`).expect(403);
    const launched = (await hr.send('post', `${P}/campaigns/${campaign}/launch`).expect(200)).body;
    expect(launched).toMatchObject({
      status: 'LAUNCHED',
      counts: { SELF_ASSESSMENT: 2, MANAGER_REVIEW: 1 },
    });
    await hr.send('post', `${P}/campaigns/${campaign}/launch`).expect(409);
    expect(
      rule(
        await hr
          .send('patch', `${P}/templates/${template}`, { sections: sections(w.skill).slice(0, 2) })
          .expect(409),
      ),
    ).toBe('TEMPLATE_IN_USE');

    // Auto-évaluation de Karim ; son manager ne la voit qu'une fois remise
    const [mine] = (await w.karimUser.session.send('get', `${R}?scope=mine`).expect(200)).body;
    const K = `${R}/${mine.id}`;
    const notices = (
      await w.karimUser.session.send('get', '/api/v1/account/notifications').expect(200)
    ).body.data as { eventType: string }[];
    expect(notices.map((n) => n.eventType)).toContain('performance.self_assessment');
    expect((await w.karimUser.session.send('get', K).expect(200)).body.can.selfAssess).toBe(true);
    await w.karimUser.session
      .send('put', `${K}/self`, {
        answers: { bilan: { questions: { global: 4, remarques: 'Bonne année' } } },
      })
      .expect(200);
    const early = (await w.saraUser.session.send('get', K).expect(200)).body;
    expect(early).toMatchObject({ selfAnswers: null, can: { managerReview: false } });
    await w.karimUser.session.send('post', `${K}/self/submit`).expect(200);

    // Objectifs (évaluateur seulement, à son étape) : poids = 100
    await w.karimUser.session
      .send('post', `${K}/objectives`, { title: 'Moi', weight: 100 })
      .expect(403);
    const add = (body: object) =>
      w.saraUser.session.send('post', `${K}/objectives`, body).expect(201);
    await add({ title: 'Chiffre d’affaires', weight: 60, target: '1 M MAD' });
    await add({ title: 'Satisfaction client', weight: 30 });
    const withObjectives = (await add({ title: 'Prochaine année', weight: 100, next: true })).body;
    const [o1, o2] = withObjectives.objectives as { id: string }[];
    expect(withObjectives.selfAnswers.bilan.questions.global).toBe(4);
    expect(rule(await w.saraUser.session.send('post', `${K}/manager/submit`).expect(422))).toBe(
      'ANSWERS_INCOMPLETE',
    );
    const answers = {
      bilan: { questions: { global: 3 } },
      competences: { skills: { [w.skill]: 3 } },
      objectifs: { objectives: { [o1!.id]: { achievement: 100 }, [o2!.id]: { achievement: 50 } } },
      global: { rating: 4, comment: 'Année solide' },
    };
    await w.saraUser.session.send('put', `${K}/manager`, { answers }).expect(200);
    expect(rule(await w.saraUser.session.send('post', `${K}/manager/submit`).expect(422))).toBe(
      'OBJECTIVE_WEIGHTS',
    );
    await w.saraUser.session.send('patch', `${K}/objectives/${o2!.id}`, { weight: 40 }).expect(200);
    await w.saraUser.session
      .send('post', `${K}/actions`, {
        type: 'TRAINING',
        title: 'Excel avancé',
        reasonId: w.reasons.find((r) => r.code === 'DEVELOPPEMENT')!.id,
      })
      .expect(201);
    await w.saraUser.session
      .send('post', `${K}/actions`, { type: 'MENTORING', title: 'Parrainage par un senior' })
      .expect(201);
    const submitted = (await w.saraUser.session.send('post', `${K}/manager/submit`).expect(200))
      .body;
    expect(submitted).toMatchObject({ status: 'HR_REVIEW', objectivesScore: 80, overallRating: 4 });

    // Le salarié ne voit pas l'évaluation avant la signature
    const hidden = (await w.karimUser.session.send('get', K).expect(200)).body;
    expect(hidden).toMatchObject({ managerAnswers: null, overallRating: null, actions: [] });
    expect(hidden.objectives.every((o: { achievement: null }) => o.achievement === null)).toBe(
      true,
    );

    // Revue RH : renvoi, puis validation
    await hr
      .send('post', `${K}/hr`, { decision: 'RETURN', comment: 'Préciser les objectifs' })
      .expect(200);
    await w.saraUser.session.send('post', `${K}/manager/submit`).expect(200);
    const ready = (await hr.send('post', `${K}/hr`, { decision: 'APPROVE' }).expect(200)).body;
    expect(ready.status).toBe('SIGNATURE');

    // Signatures : le salarié découvre l'évaluation, commente et signe ; puis le manager
    const shown = (await w.karimUser.session.send('get', K).expect(200)).body;
    expect(shown).toMatchObject({ overallRating: 4, can: { sign: true } });
    expect(shown.managerAnswers.global.comment).toBe('Année solide');
    await w.karimUser.session
      .send('post', `${K}/sign`, { comment: 'D’accord avec le bilan' })
      .expect(200);
    await w.karimUser.session.send('post', `${K}/sign`, {}).expect(409);
    const done = (await w.saraUser.session.send('post', `${K}/sign`, {}).expect(200)).body;
    expect(done).toMatchObject({ status: 'COMPLETED', employeeComment: 'D’accord avec le bilan' });
    // Action « formation » : demande créée et soumise au circuit
    const training = done.actions.find((a: { type: string }) => a.type === 'TRAINING');
    expect(training).toMatchObject({ trainingRequest: 'CREATED' });
    const request = (
      await hr.send('get', `/api/v1/training/requests/${training.trainingRequestId}`).expect(200)
    ).body;
    expect(request).toMatchObject({
      status: 'PENDING_APPROVAL',
      origin: 'MANAGER',
      title: 'Excel avancé',
    });
    // Figé : API et base ; seul l'avancement du plan évolue (pas par le salarié)
    expect(
      rule(await w.saraUser.session.send('put', `${K}/manager`, { answers }).expect(409)),
    ).toBe('WRONG_STEP');
    const frozen = await runInTenantContext(
      owner,
      { tenantId: w.t.tenantId },
      (tx) => tx.$executeRaw`UPDATE reviews SET overall_rating = 1 WHERE id = ${mine.id}::uuid`,
    ).catch((e: Error) => e.message);
    expect(String(frozen)).toContain('GHR_REVIEW_FROZEN');
    const mentoring = done.actions.find((a: { type: string }) => a.type === 'MENTORING');
    await w.karimUser.session
      .send('patch', `${K}/actions/${mentoring.id}`, { status: 'DONE' })
      .expect(403);
    await w.saraUser.session
      .send('patch', `${K}/actions/${mentoring.id}`, { status: 'IN_PROGRESS' })
      .expect(200);

    // Nadia (sans compte) : directement chez le manager ; sa signature suffit
    const team = (await w.saraUser.session.send('get', `${R}?scope=team`).expect(200)).body as {
      id: string;
      employeeName: string;
      status: string;
    }[];
    const nadia = team.find((x) => x.employeeName.startsWith('Nadia'))!;
    expect(nadia.status).toBe('MANAGER_REVIEW');
    const N = `${R}/${nadia.id}`;
    const nd = (await w.saraUser.session.send('get', N).expect(200)).body;
    expect(nd.employeeHasAccount).toBe(false);
    await w.saraUser.session
      .send('post', `${N}/objectives`, { title: 'Qualité', weight: 100 })
      .expect(201);
    const nObj = (await w.saraUser.session.send('get', N).expect(200)).body.objectives[0].id;
    await w.saraUser.session
      .send('put', `${N}/manager`, {
        answers: {
          bilan: { questions: { global: 5 } },
          competences: { skills: { [w.skill]: 4 } },
          objectifs: { objectives: { [nObj]: { achievement: 120 } } },
          global: { rating: 5 },
        },
      })
      .expect(200);
    await w.saraUser.session.send('post', `${N}/manager/submit`).expect(200);
    await hr.send('post', `${N}/hr`, { decision: 'APPROVE' }).expect(200);
    expect((await w.saraUser.session.send('post', `${N}/sign`, {}).expect(200)).body.status).toBe(
      'COMPLETED',
    );

    // Entretien de Sara : pas d'évaluateur (pas de manager) ; jamais elle-même
    const all = (await hr.send('get', `${P}/campaigns/${campaign}/reviews`).expect(200)).body as {
      id: string;
      employeeName: string;
      evaluatorName: string | null;
    }[];
    const saraReview = all.find((x) => x.employeeName.startsWith('Sara'))!;
    expect(saraReview.evaluatorName).toBeNull();
    expect(
      rule(
        await hr
          .send('patch', `${R}/${saraReview.id}/evaluator`, { evaluatorUserId: w.saraUser.userId })
          .expect(422),
      ),
    ).toBe('EVALUATOR_IS_EMPLOYEE');
    await hr
      .send('patch', `${R}/${saraReview.id}/evaluator`, { evaluatorUserId: w.hr.userId })
      .expect(200);

    // Sans rôle sur la personne : introuvable ; autre client : introuvable
    const stranger = await w.user(null, []);
    await stranger.session.send('get', K).expect(404);
    const other = await tenantWithAdmin(app, superadmin, { modules: ['skill', 'performance'] });
    await other.browser.send('get', K).expect(404);

    // Clôture : l'entretien non terminé est annulé
    const closed = (await hr.send('post', `${P}/campaigns/${campaign}/close`).expect(200)).body;
    expect(closed).toMatchObject({ status: 'CLOSED', counts: { COMPLETED: 2, CANCELLED: 1 } });
    await hr.send('patch', `${P}/campaigns/${campaign}`, { dueDate: addDays(60) }).expect(409);
  });
});
