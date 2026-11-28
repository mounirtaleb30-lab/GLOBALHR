/**
 * Objectifs saisis par le collaborateur (évaluation, ADR-068 complété) : pendant son
 * auto-évaluation, il saisit plusieurs objectifs de l'année avec leur pondération ; le total ne
 * dépasse jamais 100 % ; il ne touche ni aux objectifs de l'année suivante ni au plan de
 * développement ; après l'envoi, seul le manager les ajuste, et le total doit faire 100 %.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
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
const E = '/api/v1/employees';
const fr = (v: string) => ({ fr: v });
const year = new Date().getUTCFullYear();

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();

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
});

interface Detail {
  id: string;
  status: string;
  objectives: { id: string; title: string; weight: number }[];
  can: { editObjectives: boolean; editNextObjectives: boolean; editActions: boolean };
}

async function scenario() {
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

  const template = (
    await t.browser
      .send('post', `${P}/templates`, {
        code: 'OBJ',
        labels: fr('Grille objectifs'),
        sections: [
          { key: 'obj', type: 'OBJECTIVES', labels: fr('Objectifs') },
          { key: 'next', type: 'NEXT_OBJECTIVES', labels: fr('Objectifs suivants') },
          { key: 'dev', type: 'DEVELOPMENT', labels: fr('Développement') },
          { key: 'global', type: 'OVERALL', labels: fr('Appréciation') },
        ],
      })
      .expect(201)
  ).body.id as string;
  const campaign = (
    await t.browser
      .send('post', `${P}/campaigns`, {
        code: `EV${year}`,
        labels: fr(`Évaluation ${year}`),
        kind: 'ANNUAL',
        year,
        companyIds: [company],
        hiredBefore: today(),
        dueDate: addDays(30),
        selfAssessment: true,
        hrReview: false,
        signature: false,
        defaultTemplateId: template,
      })
      .expect(201)
  ).body.id as string;
  await t.browser.send('post', `${P}/campaigns/${campaign}/launch`).expect(200);
  const mine = (await employee.send('get', `${P}/reviews?scope=mine`).expect(200)).body as {
    id: string;
  }[];
  return { t, manager, employee, reviewId: mine[0]!.id };
}

describe('Objectifs saisis par le collaborateur', () => {
  it('plusieurs objectifs pondérés, total plafonné à 100 %, puis ajustés par le manager', async () => {
    const { manager, employee, reviewId } = await scenario();
    const R = `${P}/reviews/${reviewId}`;
    const detail = (await employee.send('get', R).expect(200)).body as Detail;
    expect(detail.status).toBe('SELF_ASSESSMENT');
    expect(detail.can).toMatchObject({
      editObjectives: true,
      editNextObjectives: false,
      editActions: false,
    });

    // Plusieurs objectifs de l'année, avec pondération
    await employee
      .send('post', `${R}/objectives`, { title: 'Réduire les délais de paie', weight: 50 })
      .expect(201);
    await employee
      .send('post', `${R}/objectives`, { title: 'Former deux collègues', weight: 30 })
      .expect(201);
    const third = await employee
      .send('post', `${R}/objectives`, { title: 'Fiabiliser les déclarations', weight: 20 })
      .expect(201);
    const objectives = (third.body as Detail).objectives;
    expect(objectives.map((o) => o.weight)).toEqual([50, 30, 20]);

    // Au-delà de 100 % : refusé, à l'ajout comme à la modification
    const over = await employee
      .send('post', `${R}/objectives`, { title: 'Un objectif de trop', weight: 1 })
      .expect(422);
    expect(rule(over)).toBe('OBJECTIVE_WEIGHTS_EXCEEDED');
    const heavier = await employee
      .send('patch', `${R}/objectives/${objectives[1]!.id}`, { weight: 31 })
      .expect(422);
    expect(rule(heavier)).toBe('OBJECTIVE_WEIGHTS_EXCEEDED');
    // Rééquilibrage possible sans dépasser
    await employee
      .send('patch', `${R}/objectives/${objectives[1]!.id}`, { weight: 25 })
      .expect(200);
    await employee
      .send('patch', `${R}/objectives/${objectives[2]!.id}`, { weight: 25 })
      .expect(200);

    // Ni objectifs de l'année suivante, ni plan de développement pour le collaborateur
    const nextYear = await employee
      .send('post', `${R}/objectives`, { title: 'Objectif N+1', weight: 50, next: true })
      .expect(403);
    expect(rule(nextYear)).toBe('NOT_YOUR_STEP');
    await employee
      .send('post', `${R}/actions`, { type: 'COACHING', title: 'Coaching' })
      .expect(403);

    // Envoi de l'auto-évaluation : le collaborateur ne modifie plus ses objectifs
    await employee.send('post', `${R}/self/submit`).expect(200);
    const locked = await employee
      .send('patch', `${R}/objectives/${objectives[0]!.id}`, { weight: 40 })
      .expect(403);
    expect(rule(locked)).toBe('NOT_YOUR_STEP');

    // Le manager ajuste ; il ne peut envoyer qu'avec un total de 100 %
    const managed = (await manager.send('get', R).expect(200)).body as Detail;
    expect(managed.objectives.map((o) => o.title)).toEqual([
      'Réduire les délais de paie',
      'Former deux collègues',
      'Fiabiliser les déclarations',
    ]);
    await manager.send('patch', `${R}/objectives/${objectives[2]!.id}`, { weight: 15 }).expect(200);
    const answers = {
      obj: {
        objectives: Object.fromEntries(managed.objectives.map((o) => [o.id, { achievement: 100 }])),
      },
      global: { rating: 4 },
    };
    await manager.send('put', `${R}/manager`, { answers }).expect(200);
    const short = await manager.send('post', `${R}/manager/submit`).expect(422);
    expect(rule(short)).toBe('OBJECTIVE_WEIGHTS');
    await manager.send('patch', `${R}/objectives/${objectives[2]!.id}`, { weight: 25 }).expect(200);
    await manager.send('post', `${R}/manager/submit`).expect(200);
  });
});
