/**
 * Carrière et talents (ADR-070) avec les RÔLES SYSTÈME : DRH (pilote, postes clés, viviers),
 * manager (proposeur de son équipe, feedbacks 360°, vue 360° de son équipe), salariés
 * (souhaits de mobilité, répondants), membre de comité sans rôle, auditeur (lecture).
 * Revue des talents (propositions, calibrage, clôture figée), matrice 9 cases, successions et
 * risques, viviers, mobilité, feedback 360° anonymisé, vue 360°, isolation.
 */
import 'reflect-metadata';
import { DEFAULT_FEEDBACK_QUESTIONS, ErrorCode } from '@ghr/contracts';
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

const T = '/api/v1/talent';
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
  res.body.code === ErrorCode.TALENT_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

type Session = { session: Browser; userId: string };
let w: Awaited<ReturnType<typeof world>>;

async function world() {
  const t = await tenantWithAdmin(app, superadmin, {
    modules: ['skill', 'training', 'performance', 'talent'],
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
  const team = { assignment: { managerEmploymentId: sara.employmentId } };
  const karim = await hire('Karim', team);
  const nadia = await hire('Nadia', team);
  const omar = await hire('Omar', team); // sans compte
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
  const committee = await user(null, []);
  const peer = await user(null, []);
  const auditor = await user('AUDITOR', [{ type: 'TENANT' }]);
  return {
    t,
    company,
    sara,
    karim,
    nadia,
    omar,
    hr,
    saraUser,
    karimUser,
    nadiaUser,
    committee,
    peer,
    auditor,
  };
}

/** Entretien terminé pour Karim (appréciation 5) : performance proposée d'office */
async function completedReview() {
  const hr = w.hr.session;
  const template = (
    await hr
      .send('post', `${P}/templates`, {
        code: 'MINI',
        labels: fr('Grille courte'),
        sections: [{ key: 'global', type: 'OVERALL', labels: fr('Appréciation') }],
      })
      .expect(201)
  ).body.id as string;
  const campaign = (
    await hr
      .send('post', `${P}/campaigns`, {
        code: `EA${year}`,
        labels: fr(`Entretiens ${year}`),
        kind: 'ANNUAL',
        year,
        companyIds: [w.company],
        hiredBefore: today(),
        dueDate: addDays(30),
        selfAssessment: false,
        hrReview: false,
        signature: false,
        defaultTemplateId: template,
      })
      .expect(201)
  ).body.id as string;
  await hr.send('post', `${P}/campaigns/${campaign}/launch`).expect(200);
  const reviews = (await w.saraUser.session.send('get', `${P}/reviews?scope=team`).expect(200))
    .body as { id: string; employmentId: string }[];
  const karim = reviews.find((r) => r.employmentId === w.karim.employmentId)!;
  await w.saraUser.session
    .send('put', `${P}/reviews/${karim.id}/manager`, { answers: { global: { rating: 5 } } })
    .expect(200);
  await w.saraUser.session.send('post', `${P}/reviews/${karim.id}/manager/submit`).expect(200);
}

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
  await completedReview();
}, 180_000);

afterAll(async () => {
  await app.close();
  await platform.$disconnect();
  await owner.$disconnect();
});

const all3 = { aspiration: 3, ability: 3, learning_agility: 3, engagement: 3 };
const all1 = { aspiration: 1, ability: 1, learning_agility: 1, engagement: 1 };

describe('Carrière et talents', () => {
  let sessionId = '';
  const byName = (list: { person: { displayName: string } }[], name: string) =>
    list.find((a) => a.person.displayName.startsWith(name)) as unknown as {
      id: string;
      [k: string]: unknown;
    };

  it('revue des talents : lancement, propositions, calibrage par le comité, clôture figée', async () => {
    const hr = w.hr.session;
    const sara = w.saraUser.session;
    const settings = (await hr.send('get', `${T}/settings`).expect(200)).body;
    expect(settings.criteria.map((c: { key: string }) => c.key)).toEqual(Object.keys(all3));
    expect(settings.anonymityThreshold).toBe(3);
    await sara.send('get', `${T}/settings`).expect(403);

    const body = {
      name: `Revue ${year}`,
      year,
      companyIds: [w.company],
      dueDate: addDays(20),
      committeeUserIds: [w.committee.userId],
    };
    await sara.send('post', `${T}/sessions`, body).expect(403);
    sessionId = (await hr.send('post', `${T}/sessions`, body).expect(201)).body.id;
    const launched = (await hr.send('post', `${T}/sessions/${sessionId}/launch`).expect(200)).body;
    expect(launched).toMatchObject({ status: 'PROPOSALS', counts: { total: 4, proposed: 0 } });
    expect(rule(await hr.send('post', `${T}/sessions/${sessionId}/launch`).expect(409))).toBe(
      'SESSION_NOT_DRAFT',
    );

    // Le manager voit la session et SES collaborateurs ; un salarié n'y a pas accès
    expect((await sara.send('get', `${T}/sessions`).expect(200)).body).toHaveLength(1);
    const mine = (await sara.send('get', `${T}/sessions/${sessionId}/assessments`).expect(200))
      .body;
    expect(
      mine.map((a: { person: { displayName: string } }) => a.person.displayName).sort(),
    ).toEqual(['Karim Test', 'Nadia Test', 'Omar Test']);
    const karim = byName(mine, 'Karim');
    expect(karim).toMatchObject({
      suggestedPerformance: 3,
      review: { rating: 5 },
      canPropose: true,
    });
    const nadia = byName(mine, 'Nadia');
    expect(nadia['suggestedPerformance']).toBeNull();
    expect((await w.karimUser.session.send('get', `${T}/sessions`).expect(200)).body).toEqual([]);
    await w.karimUser.session.send('get', `${T}/sessions/${sessionId}`).expect(404);

    // Propositions : critères complets, ajustement justifié, jamais sur soi
    const propose = (id: string, input: object, by = sara) =>
      by.send('post', `${T}/assessments/${id}/propose`, input);
    const ok = (
      await propose(karim.id, {
        criteriaScores: all3,
        flightRisk: 'HIGH',
        departureImpact: 'HIGH',
      }).expect(200)
    ).body;
    expect(ok).toMatchObject({
      status: 'PROPOSED',
      proposedPerformance: 3,
      proposedPotential: 3,
      box: 9,
    });
    expect(
      rule(
        await propose(nadia.id, {
          criteriaScores: all1,
          flightRisk: 'LOW',
          departureImpact: 'LOW',
        }).expect(422),
      ),
    ).toBe('OVERRIDE_REASON_REQUIRED');
    await propose(nadia.id, {
      criteriaScores: all1,
      flightRisk: 'LOW',
      departureImpact: 'LOW',
      performanceOverride: 2,
    }).expect(400);
    expect(
      rule(
        await propose(nadia.id, {
          criteriaScores: { aspiration: 1 },
          flightRisk: 'LOW',
          departureImpact: 'LOW',
          performanceOverride: 2,
          overrideReason: 'Nouvelle',
        }).expect(422),
      ),
    ).toBe('CRITERIA_INCOMPLETE');
    expect(
      rule(
        await propose(nadia.id, {
          criteriaScores: { ...all1, inconnu: 2 },
          flightRisk: 'LOW',
          departureImpact: 'LOW',
          performanceOverride: 2,
          overrideReason: 'Nouvelle',
        }).expect(400),
      ),
    ).toBe('CRITERIA_INVALID');
    const nadiaOk = (
      await propose(nadia.id, {
        criteriaScores: all1,
        flightRisk: 'LOW',
        departureImpact: 'MEDIUM',
        performanceOverride: 2,
        overrideReason: 'Arrivée récente, très bons premiers résultats',
      }).expect(200)
    ).body;
    expect(nadiaOk).toMatchObject({ proposedPerformance: 2, proposedPotential: 1, box: 2 });

    const everyone = (await hr.send('get', `${T}/sessions/${sessionId}/assessments`).expect(200))
      .body;
    const saraA = byName(everyone, 'Sara');
    expect(saraA['proposer']).toBeNull(); // sans manager : à proposer par le pilote
    expect(
      rule(
        await propose(saraA.id, {
          criteriaScores: all3,
          flightRisk: 'LOW',
          departureImpact: 'LOW',
          performanceOverride: 3,
          overrideReason: 'x',
        }).expect(403),
      ),
    ).toBe('OWN_ASSESSMENT');
    expect(
      rule(
        await propose(
          saraA.id,
          {
            criteriaScores: all3,
            flightRisk: 'LOW',
            departureImpact: 'LOW',
            performanceOverride: 3,
            overrideReason: 'x',
          },
          w.karimUser.session,
        ).expect(403),
      ),
    ).toBe('NOT_PROPOSER');

    // Calibrage par le comité uniquement, à son étape
    const committee = w.committee.session;
    const calibrate = (id: string, input: object, by = committee) =>
      by.send('post', `${T}/assessments/${id}/calibrate`, input);
    expect(rule(await calibrate(nadia.id, { performance: 3, potential: 2 }).expect(409))).toBe(
      'WRONG_STEP',
    );
    await sara.send('post', `${T}/sessions/${sessionId}/calibration`).expect(403);
    await hr.send('post', `${T}/sessions/${sessionId}/calibration`).expect(200);
    expect(
      rule(
        await propose(karim.id, {
          criteriaScores: all3,
          flightRisk: 'LOW',
          departureImpact: 'LOW',
        }).expect(409),
      ),
    ).toBe('WRONG_STEP');
    expect(
      (await committee.send('get', `${T}/sessions/${sessionId}/assessments`).expect(200)).body,
    ).toHaveLength(4);
    const calibrated = (
      await calibrate(nadia.id, {
        performance: 3,
        potential: 2,
        comment: 'Relevé en comité',
      }).expect(200)
    ).body;
    expect(calibrated).toMatchObject({
      status: 'CALIBRATED',
      finalPerformance: 3,
      finalPotential: 2,
      box: 6,
    });
    expect(
      rule(
        await calibrate(byName(everyone, 'Omar').id, { performance: 2, potential: 2 }).expect(422),
      ),
    ).toBe('NOT_PROPOSED');
    expect(
      rule(await calibrate(karim.id, { performance: 1, potential: 1 }, sara).expect(403)),
    ).toBe('NOT_CALIBRATOR');

    // Clôture : la proposition non calibrée est retenue telle quelle ; tout est figé
    await hr.send('post', `${T}/sessions/${sessionId}/close`).expect(200);
    const final = (await hr.send('get', `${T}/sessions/${sessionId}/assessments`).expect(200)).body;
    expect(byName(final, 'Karim')).toMatchObject({
      status: 'CALIBRATED',
      finalPerformance: 3,
      finalPotential: 3,
      box: 9,
    });
    expect(byName(final, 'Omar')).toMatchObject({ status: 'PENDING', box: null });
    expect(rule(await calibrate(nadia.id, { performance: 1, potential: 1 }).expect(409))).toBe(
      'WRONG_STEP',
    );
    await expect(
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.talentAssessment.update({ where: { id: karim.id }, data: { finalPotential: 1 } }),
      ),
    ).rejects.toThrow(/GHR_TALENT_FROZEN/);
    await expect(
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.talentReviewSession.update({ where: { id: sessionId }, data: { name: 'x' } }),
      ),
    ).rejects.toThrow(/GHR_TALENT_FROZEN/);
  });

  it('postes clés : titulaire, successeurs, carte des risques ; viviers de hauts potentiels', async () => {
    const hr = w.hr.session;
    const position = (
      await hr
        .send('post', `${T}/positions`, {
          code: 'DIR-COM',
          labels: fr('Directeur commercial'),
          companyId: w.company,
          incumbentEmploymentId: w.karim.employmentId,
          isKey: true,
          keyReason: 'Porte 40 % du chiffre d’affaires',
        })
        .expect(201)
    ).body;
    // Titulaire étoile (case 9) à fort risque de départ, sans successeur : risque élevé
    expect(position).toMatchObject({
      isKey: true,
      risk: 'HIGH',
      incumbent: { placement: { box: 9, flightRisk: 'HIGH' } },
    });
    await w.saraUser.session.send('get', `${T}/positions`).expect(403);
    expect(
      rule(
        await hr
          .send('post', `${T}/positions`, {
            code: 'AUTRE',
            labels: fr('Autre'),
            companyId: w.company,
            incumbentEmploymentId: w.karim.employmentId,
          })
          .expect(409),
      ),
    ).toBe('INCUMBENT_TAKEN');
    await hr
      .send('post', `${T}/positions`, {
        code: 'dir-com',
        labels: fr('Doublon'),
        companyId: w.company,
      })
      .expect(409);

    const path = `${T}/positions/${position.id}/successors`;
    expect(
      rule(
        await hr
          .send('post', path, { employmentId: w.karim.employmentId, readiness: 'NOW' })
          .expect(422),
      ),
    ).toBe('INCUMBENT_IS_SUCCESSOR');
    const withSuccessor = (
      await hr
        .send('post', path, { employmentId: w.nadia.employmentId, readiness: 'NOW' })
        .expect(201)
    ).body;
    expect(withSuccessor).toMatchObject({ successorCount: 1, readyNow: 1, risk: 'MEDIUM' });
    expect(withSuccessor.successors[0]).toMatchObject({
      readiness: 'NOW',
      rank: 1,
      placement: { box: 6 },
    });
    await hr
      .send('post', path, { employmentId: w.nadia.employmentId, readiness: 'NOW' })
      .expect(409);
    const later = (
      await hr
        .send('patch', `${path}/${withSuccessor.successors[0].id}`, {
          readiness: 'THREE_FIVE_YEARS',
        })
        .expect(200)
    ).body;
    expect(later.risk).toBe('HIGH');
    const keyOnly = (await hr.send('get', `${T}/positions?keyOnly=true`).expect(200)).body;
    expect(keyOnly.map((p: { code: string }) => p.code)).toEqual(['DIR-COM']);

    // Viviers : suggestions = hauts potentiels (cases 6, 8, 9) de la dernière revue close
    const pool = (
      await hr
        .send('post', `${T}/pools`, { code: 'HIPO', labels: fr('Hauts potentiels') })
        .expect(201)
    ).body;
    expect(pool.suggestions.map((s: { displayName: string }) => s.displayName).sort()).toEqual([
      'Karim Test',
      'Nadia Test',
    ]);
    const added = (
      await hr
        .send('post', `${T}/pools/${pool.id}/members`, {
          employmentId: w.karim.employmentId,
          reason: 'Étoile',
        })
        .expect(201)
    ).body;
    expect(added).toMatchObject({ memberCount: 1, members: [{ placement: { box: 9 } }] });
    expect(added.suggestions.map((s: { displayName: string }) => s.displayName)).toEqual([
      'Nadia Test',
    ]);
    expect(
      rule(
        await hr
          .send('post', `${T}/pools/${pool.id}/members`, { employmentId: w.karim.employmentId })
          .expect(409),
      ),
    ).toBe('ALREADY_MEMBER');
    const nadiaMember = (
      await hr
        .send('post', `${T}/pools/${pool.id}/members`, { employmentId: w.nadia.employmentId })
        .expect(201)
    ).body.members.find(
      (m: { person: { displayName: string } }) => m.person.displayName === 'Nadia Test',
    );
    const removed = (
      await hr.send('delete', `${T}/pools/${pool.id}/members/${nadiaMember.id}`).expect(200)
    ).body;
    expect(removed.memberCount).toBe(1);
    expect((await hr.send('get', `${T}/pools`).expect(200)).body[0]).toMatchObject({
      code: 'HIPO',
      memberCount: 1,
    });
  });

  it('souhaits de mobilité : exprimés par le salarié, avis du manager, manager prévenu', async () => {
    const karim = w.karimUser.session;
    const wish = (
      await karim
        .send('post', `${T}/mobility`, {
          type: 'FUNCTIONAL',
          targetText: 'Responsable grands comptes',
          location: 'Casablanca',
          horizon: 'ONE_YEAR',
        })
        .expect(201)
    ).body;
    expect(wish).toMatchObject({ status: 'ACTIVE', canEdit: true, canComment: false });
    const notes = (
      await w.saraUser.session.send('get', '/api/v1/account/notifications').expect(200)
    ).body.data as { eventType: string }[];
    expect(notes.some((n) => n.eventType === 'talent.mobility_wish')).toBe(true);

    const seen = (await w.saraUser.session.send('get', `${T}/mobility`).expect(200)).body;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ canEdit: false, canComment: true });
    await w.nadiaUser.session.send('get', `${T}/mobility`).expect(403);
    await w.nadiaUser.session
      .send('patch', `${T}/mobility/${wish.id}`, { horizon: 'NOW' })
      .expect(404);
    expect(
      rule(
        await w.saraUser.session
          .send('patch', `${T}/mobility/${wish.id}`, { horizon: 'NOW' })
          .expect(403),
      ),
    ).toBe('NOT_OWNER');
    const commented = (
      await w.saraUser.session
        .send('post', `${T}/mobility/${wish.id}/comment`, {
          comment: 'Soutenu : à préparer avec un mentorat',
        })
        .expect(200)
    ).body;
    expect(commented.managerComment).toMatch(/mentorat/);
    // Sans droit de lecture des talents, on ne commente rien (pas même son propre souhait)
    await karim.send('post', `${T}/mobility/${wish.id}/comment`, { comment: 'Moi' }).expect(404);
    expect(
      rule(
        await w.committee.session
          .send('post', `${T}/mobility`, { type: 'GEOGRAPHIC', horizon: 'LATER' })
          .expect(422),
      ),
    ).toBe('NO_EMPLOYEE_RECORD');
    await karim.send('post', `${T}/mobility/${wish.id}/withdraw`).expect(200);
    expect(
      rule(await karim.send('patch', `${T}/mobility/${wish.id}`, { horizon: 'NOW' }).expect(409)),
    ).toBe('WISH_WITHDRAWN');
    // Le souhait retiré reste visible de son auteur, plus du manager
    expect((await karim.send('get', `${T}/mobility/mine`).expect(200)).body[0].status).toBe(
      'WITHDRAWN',
    );
    expect((await w.saraUser.session.send('get', `${T}/mobility`).expect(200)).body).toHaveLength(
      0,
    );
    // Nouveau souhait actif pour la vue 360°
    await karim
      .send('post', `${T}/mobility`, {
        type: 'GEOGRAPHIC',
        location: 'Tanger',
        horizon: 'TWO_YEARS',
      })
      .expect(201);
  });

  let feedbackId = '';
  it('feedback 360° : répondants contrôlés, réponses individuelles jamais restituées, résultats après clôture', async () => {
    const hr = w.hr.session;
    const sara = w.saraUser.session;
    const template = (
      await hr
        .send('post', `${T}/feedback-templates`, {
          code: 'STD360',
          labels: fr('360° standard'),
          questions: DEFAULT_FEEDBACK_QUESTIONS,
        })
        .expect(201)
    ).body;
    await sara
      .send('post', `${T}/feedback-templates`, {
        code: 'X',
        labels: fr('X'),
        questions: DEFAULT_FEEDBACK_QUESTIONS,
      })
      .expect(403);
    expect(
      (await sara.send('get', `${T}/feedback-templates?active=true`).expect(200)).body,
    ).toHaveLength(1);
    await w.karimUser.session.send('get', `${T}/feedback-templates`).expect(403);

    const request = (respondents: object[], subject = w.karim.employmentId, by = sara) =>
      by.send('post', `${T}/feedback`, {
        subjectEmploymentId: subject,
        templateId: template.id,
        dueDate: addDays(15),
        respondents,
      });
    const others = [
      { userId: w.nadiaUser.userId, relationship: 'PEER' },
      { userId: w.peer.userId, relationship: 'PEER' },
      { userId: w.hr.userId, relationship: 'PEER' },
      { userId: w.committee.userId, relationship: 'INTERNAL_CLIENT' },
      { userId: w.saraUser.userId, relationship: 'MANAGER' },
    ];
    expect(
      rule(await request([{ userId: w.karimUser.userId, relationship: 'PEER' }]).expect(422)),
    ).toBe('INVALID_RESPONDENT');
    expect(rule(await request([others[0]!, others[0]!]).expect(422))).toBe('DUPLICATE_RESPONDENT');
    expect(rule(await request(others, w.sara.employmentId).expect(403))).toBe('INVALID_RESPONDENT');
    await request(others, w.karim.employmentId, w.karimUser.session).expect(403);
    const created = (await request(others).expect(201)).body;
    feedbackId = created.id;
    expect(created.counts).toEqual({ invited: 6, submitted: 0, declined: 0 }); // + auto-évaluation

    // La personne évaluée ne voit pas qui répond
    const asSubject = (
      await w.karimUser.session.send('get', `${T}/feedback/${feedbackId}`).expect(200)
    ).body;
    expect(asSubject.respondents).toBeNull();
    await w.nadiaUser.session.send('get', `${T}/feedback/${feedbackId}`).expect(404);

    const task = async (s: Browser) =>
      (
        (await s.send('get', `${T}/feedback-tasks`).expect(200)).body as {
          respondentId: string;
          anonymous: boolean;
          relationship: string;
        }[]
      ).find((x) => x)!;
    const answers = (n: number, text: string) => ({
      communication: n,
      collaboration: n,
      results: n,
      leadership: n,
      strengths: text,
    });
    const nadiaTask = await task(w.nadiaUser.session);
    expect(nadiaTask).toMatchObject({ anonymous: true, relationship: 'PEER' });
    await w.nadiaUser.session
      .send('put', `${T}/feedback-tasks/${nadiaTask.respondentId}`, {
        answers: { communication: 4 },
      })
      .expect(200);
    expect(
      rule(
        await w.nadiaUser.session
          .send('post', `${T}/feedback-tasks/${nadiaTask.respondentId}/submit`, {
            answers: { communication: 4 },
          })
          .expect(400),
      ),
    ).toBe('ANSWERS_INCOMPLETE');
    await w.nadiaUser.session
      .send('post', `${T}/feedback-tasks/${nadiaTask.respondentId}/submit`, {
        answers: answers(4, 'Toujours disponible pour aider'),
      })
      .expect(200);
    expect(
      rule(
        await w.nadiaUser.session
          .send('post', `${T}/feedback-tasks/${nadiaTask.respondentId}/submit`, {
            answers: answers(1, 'x'),
          })
          .expect(409),
      ),
    ).toBe('ALREADY_ANSWERED');
    // Un répondant ne touche pas au questionnaire d'un autre
    await w.peer.session
      .send('post', `${T}/feedback-tasks/${nadiaTask.respondentId}/decline`)
      .expect(404);
    expect(rule(await hr.send('get', `${T}/feedback/${feedbackId}/results`).expect(409))).toBe(
      'WRONG_STEP',
    );

    for (const [s, n] of [
      [w.peer.session, 2],
      [hr, 3],
      [w.karimUser.session, 5],
      [sara, 4],
    ] as const) {
      const x = await task(s);
      await s
        .send('post', `${T}/feedback-tasks/${x.respondentId}/submit`, {
          answers: answers(n, `Commentaire ${n}`),
        })
        .expect(200);
    }
    const decline = await task(w.committee.session);
    await w.committee.session
      .send('post', `${T}/feedback-tasks/${decline.respondentId}/decline`)
      .expect(200);
    expect(
      (await w.committee.session.send('get', `${T}/feedback-tasks`).expect(200)).body[0].status,
    ).toBe('DECLINED');

    await w.karimUser.session.send('post', `${T}/feedback/${feedbackId}/close`).expect(403);
    const closed = (await sara.send('post', `${T}/feedback/${feedbackId}/close`).expect(200)).body;
    expect(closed.counts).toEqual({ invited: 6, submitted: 5, declined: 1 });
    const results = (
      await w.karimUser.session.send('get', `${T}/feedback/${feedbackId}/results`).expect(200)
    ).body;
    expect(
      results.groups.map((g: { relationship: string; respondents: number }) => [
        g.relationship,
        g.respondents,
      ]),
    ).toEqual([
      ['SELF', 1],
      ['MANAGER', 1],
      ['PEER', 3],
    ]);
    const peers = results.groups.find((g: { relationship: string }) => g.relationship === 'PEER');
    expect(peers.ratings.communication).toBe(3); // (4 + 2 + 3) / 3
    expect(peers.comments.strengths).toEqual([
      'Commentaire 2',
      'Commentaire 3',
      'Toujours disponible pour aider',
    ]);
    expect(results.overall.communication).toBe(3.3); // hors auto-évaluation
    // Aucune réponse individuelle ni identité de répondant dans la restitution
    expect(JSON.stringify(results)).not.toContain(w.nadiaUser.userId);
    await w.nadiaUser.session.send('get', `${T}/feedback/${feedbackId}/results`).expect(404);
    await expect(
      runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.feedbackRespondent.updateMany({
          where: { requestId: feedbackId },
          data: { answers: {} },
        }),
      ),
    ).rejects.toThrow(/GHR_FEEDBACK_FROZEN/);
  });

  it('vue 360° : complète pour les RH et le manager, sans données confidentielles pour soi', async () => {
    const profile = async (s: Browser, id: string, status = 200) =>
      (await s.send('get', `${T}/employees/${id}/profile`).expect(status)).body;
    const asHr = await profile(w.hr.session, w.karim.id);
    expect(asHr.talent).toMatchObject({
      current: { box: 9, flightRisk: 'HIGH', sessionName: `Revue ${year}` },
      positions: [{ code: 'DIR-COM', isKey: true }],
      pools: [{ code: 'HIPO' }],
    });
    expect(asHr.reviews[0]).toMatchObject({ status: 'COMPLETED', overallRating: 5 });
    expect(asHr.mobility.map((m: { location: string }) => m.location)).toEqual(['Tanger']);
    expect(asHr.feedback[0]).toMatchObject({ status: 'CLOSED', submitted: 5 });
    expect(asHr.career[0]).toMatchObject({ companyCode: 'MA01' });

    const asManager = await profile(w.saraUser.session, w.karim.id);
    expect(asManager.talent.current.box).toBe(9);
    expect(asManager.feedback[0].canSeeResults).toBe(true);
    const nadiaSuccessor = await profile(w.saraUser.session, w.nadia.id);
    expect(nadiaSuccessor.talent.successorFor[0]).toMatchObject({
      code: 'DIR-COM',
      readiness: 'THREE_FIVE_YEARS',
    });

    const self = await profile(w.karimUser.session, w.karim.id);
    expect(self.talent).toBeNull();
    expect(self.reviews[0].overallRating).toBe(5);
    expect(self.feedback[0].canSeeResults).toBe(true);
    expect((await profile(w.saraUser.session, w.sara.id)).talent).toBeNull();

    await profile(w.nadiaUser.session, w.karim.id, 404);
    const asAuditor = await profile(w.auditor.session, w.karim.id);
    expect(asAuditor.talent.current.box).toBe(9);
    expect(asAuditor.feedback[0].canSeeResults).toBe(false);
    await w.auditor.session
      .send('post', `${T}/sessions`, { name: 'x', year, companyIds: [w.company] })
      .expect(403);
  });

  it('isole les données d’un autre client et respecte la licence', async () => {
    const other = await tenantWithAdmin(app, superadmin, {
      modules: ['skill', 'training', 'performance', 'talent'],
    });
    const position = (await w.hr.session.send('get', `${T}/positions`).expect(200)).body[0].id;
    const pool = (await w.hr.session.send('get', `${T}/pools`).expect(200)).body[0].id;
    for (const path of [
      `${T}/sessions/${sessionId}`,
      `${T}/sessions/${sessionId}/assessments`,
      `${T}/positions/${position}`,
      `${T}/pools/${pool}`,
      `${T}/feedback/${feedbackId}`,
      `${T}/feedback/${feedbackId}/results`,
      `${T}/employees/${w.karim.id}/profile`,
    ]) {
      expect((await other.browser.send('get', path)).status, path).toBe(404);
    }
    expect((await other.browser.send('get', `${T}/positions`).expect(200)).body).toEqual([]);
    expect((await other.browser.send('get', `${T}/sessions`).expect(200)).body).toEqual([]);

    const unlicensed = await tenantWithAdmin(app, superadmin, {
      modules: ['skill', 'training', 'performance'],
    });
    const res = await unlicensed.browser.send('get', `${T}/sessions`).expect(403);
    expect(res.body.code).toBe(ErrorCode.MODULE_DISABLED);
  });
});
