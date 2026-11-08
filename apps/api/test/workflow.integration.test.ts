/**
 * Workflows (ADR-049) : conception (brouillon, validation, publication immuable,
 * activation, simulation) et exécution réelle sur la double validation des attributions de
 * rôles — séparation des tâches, centre de tâches, refus, retrait, absence de validateur.
 */
import 'reflect-metadata';
import { type BuilderGraph, ErrorCode, TENANT_ADMIN_ROLE } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
  today,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
const platform = platformDb();
const W = '/api/v1/workflow';
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;
const L = (fr: string) => ({ fr });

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

/** Rôle privilégié → validation par un administrateur ; sinon approuvé directement */
function doubleValidation(approverRole = TENANT_ADMIN_ROLE): BuilderGraph {
  return {
    nodes: [
      { key: 'start', type: 'start', labels: L('Début') },
      {
        key: 'privileged',
        type: 'condition',
        labels: L('Privilégié ?'),
        expression: 'rolePrivileged',
      },
      {
        key: 'admin',
        type: 'approval',
        labels: L('Validation administrateur'),
        approvers: [{ type: 'ROLE', roleCode: approverRole }],
        mode: 'ANY',
        slaHours: 24,
      },
      { key: 'ok', type: 'end', result: 'APPROVED', labels: L('Approuvé') },
      { key: 'ko', type: 'end', result: 'REJECTED', labels: L('Refusé') },
    ],
    transitions: [
      { from: 'start', to: 'privileged' },
      { from: 'privileged', to: 'admin', outcome: 'TRUE' },
      { from: 'privileged', to: 'ok', outcome: 'FALSE' },
      { from: 'admin', to: 'ok', outcome: 'APPROVED' },
      { from: 'admin', to: 'ko', outcome: 'REJECTED' },
    ],
  };
}

async function publishAndActivate(admin: Browser, graph: BuilderGraph, codeName = 'ROLE_APPROVAL') {
  const created = await admin
    .send('post', `${W}/definitions`, {
      code: codeName,
      labels: L('Double validation'),
      subjectType: 'ROLE_ASSIGNMENT',
    })
    .expect(201);
  const id = created.body.id as string;
  await admin.send('put', `${W}/definitions/${id}/draft`, { graph }).expect(200);
  await admin.send('post', `${W}/definitions/${id}/publish`).expect(200);
  await admin.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
  return id;
}

/** Tenant avec deux administrateurs (A et B) — le second valide ce que le premier demande */
async function tenantWithTwoAdmins() {
  const t = await tenantWithAdmin(app, superadmin);
  const roles = await t.browser.send('get', '/api/v1/iam/roles').expect(200);
  const roleId = (c: string) => roles.body.find((r: { code: string }) => r.code === c).id as string;
  const b = await inviteAndActivate(app, t.browser, t.slug, 'Second administrateur');
  await assign(t.browser, b.userId, roleId(TENANT_ADMIN_ROLE));
  const bBrowser = new Browser(app);
  await tenantSignIn(bBrowser, b);
  return { ...t, b: { ...b, browser: bBrowser }, roleId };
}

describe('Conception des workflows', () => {
  it('crée, valide, publie en version immuable, puis active', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const created = await t.browser
      .send('post', `${W}/definitions`, {
        code: 'ROLE_APPROVAL',
        labels: L('Validation des rôles'),
        subjectType: 'ROLE_ASSIGNMENT',
      })
      .expect(201);
    expect(created.body).toMatchObject({
      isActive: false,
      currentVersion: null,
      hasDraft: true,
      editable: true,
      issues: [],
    });
    const id = created.body.id as string;

    // Brouillon invalide : enregistré (travail en cours) mais publication refusée
    const broken: BuilderGraph = {
      nodes: [
        { key: 'start', type: 'start', labels: L('Début') },
        { key: 'c', type: 'condition', labels: L('c'), expression: 'unknownVar > 1' },
      ],
      transitions: [{ from: 'start', to: 'c' }],
    };
    const saved = await t.browser
      .send('put', `${W}/definitions/${id}/draft`, { graph: broken })
      .expect(200);
    expect(saved.body.issues.map((i: { code: string }) => i.code)).toEqual(
      expect.arrayContaining(['NO_END', 'INVALID_EXPRESSION', 'NO_OUTGOING']),
    );
    const refused = await t.browser.send('post', `${W}/definitions/${id}/publish`).expect(422);
    expect(code(refused)).toBe(ErrorCode.WORKFLOW_INVALID);
    expect(JSON.parse(refused.text).errors.length).toBeGreaterThan(0);

    // Activation impossible sans version publiée
    await t.browser.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(422);

    await t.browser
      .send('put', `${W}/definitions/${id}/draft`, { graph: doubleValidation() })
      .expect(200);
    const published = await t.browser.send('post', `${W}/definitions/${id}/publish`).expect(200);
    expect(published.body).toMatchObject({ currentVersion: 1, hasDraft: false, editable: false });

    // Nouveau brouillon (v2) à partir de la version en vigueur ; la v1 reste en vigueur
    const v2 = await t.browser
      .send('put', `${W}/definitions/${id}/draft`, { graph: doubleValidation('AUDITOR') })
      .expect(200);
    expect(
      v2.body.versions.map(
        (v: { versionNumber: number; status: string }) => `${v.versionNumber}:${v.status}`,
      ),
    ).toEqual(['2:DRAFT', '1:PUBLISHED']);
    await t.browser.send('delete', `${W}/definitions/${id}/draft`).expect(200);

    await t.browser.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
    // Une seule définition active par objet
    const other = await publishAndActivate(t.browser, doubleValidation(), 'OTHER').catch(
      (e: Error) => e,
    );
    expect(other).toBeInstanceOf(Error);
    expect(String(other)).toContain('422');
  });

  it('refuse les nœuds et validateurs non encore exécutables', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const created = await t.browser
      .send('post', `${W}/definitions`, {
        code: 'XX',
        labels: L('X'),
        subjectType: 'ROLE_ASSIGNMENT',
      })
      .expect(201);
    const wait = {
      ...doubleValidation(),
      nodes: [...doubleValidation().nodes, { key: 'w', type: 'wait', labels: L('w'), hours: 2 }],
    };
    await t.browser
      .send('put', `${W}/definitions/${created.body.id}/draft`, { graph: wait })
      .expect(400);
    // Responsable d'unité : pas encore de responsable désigné → refusé (les managers N+1 / N+2
    // sont disponibles depuis ADR-054)
    const unitHead = doubleValidation();
    (unitHead.nodes[2] as { approvers: unknown[] }).approvers = [{ type: 'ORG_UNIT_HEAD' }];
    await t.browser
      .send('put', `${W}/definitions/${created.body.id}/draft`, { graph: unitHead })
      .expect(400);
    const manager = doubleValidation();
    (manager.nodes[2] as { approvers: unknown[] }).approvers = [
      { type: 'SUBJECT_MANAGER', level: 1 },
    ];
    await t.browser
      .send('put', `${W}/definitions/${created.body.id}/draft`, { graph: manager })
      .expect(200);
    // Objet hors catalogue (module non livré) : refusé ; les demandes de congé sont
    // disponibles depuis ADR-057
    await t.browser
      .send('post', `${W}/definitions`, {
        code: 'YY',
        labels: L('Y'),
        subjectType: 'PAYROLL_RUN',
      })
      .expect(400);
    await t.browser
      .send('post', `${W}/definitions`, {
        code: 'ZZ',
        labels: L('Z'),
        subjectType: 'LEAVE_REQUEST',
      })
      .expect(201);
  });

  it('simule un parcours selon le contexte et les décisions', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const created = await t.browser
      .send('post', `${W}/definitions`, {
        code: 'SIM',
        labels: L('Sim'),
        subjectType: 'ROLE_ASSIGNMENT',
      })
      .expect(201);
    const id = created.body.id as string;
    await t.browser
      .send('put', `${W}/definitions/${id}/draft`, { graph: doubleValidation() })
      .expect(200);
    const privileged = await t.browser
      .send('post', `${W}/definitions/${id}/simulate`, {
        context: { rolePrivileged: true },
        decisions: { admin: 'REJECT' },
      })
      .expect(200);
    expect(privileged.body).toMatchObject({
      status: 'REJECTED',
      path: ['start', 'privileged', 'admin', 'ko'],
    });
    const simple = await t.browser
      .send('post', `${W}/definitions/${id}/simulate`, { context: { rolePrivileged: false } })
      .expect(200);
    expect(simple.body.path).toEqual(['start', 'privileged', 'ok']);
    const bad = await t.browser
      .send('post', `${W}/definitions/${id}/simulate`, { context: { rolePrivileged: 'oui' } })
      .expect(400);
    expect(code(bad)).toBe(ErrorCode.VALIDATION_FAILED);
  });
});

describe('Double validation des attributions de rôles', () => {
  it('met en attente un rôle privilégié jusqu’à l’approbation par un AUTRE administrateur', async () => {
    const t = await tenantWithTwoAdmins();
    await publishAndActivate(t.browser, doubleValidation());
    const u = await inviteAndActivate(app, t.browser, t.slug, 'Bénéficiaire');
    const uBrowser = new Browser(app);
    await tenantSignIn(uBrowser, u);

    // Rôle non privilégié : condition fausse → actif immédiatement
    const reader = await createRole(t.browser, ['organization.company:read']);
    const simple = await assign(t.browser, u.userId, reader.id);
    expect(simple).toMatchObject({ status: 'ACTIVE', active: true });

    // Rôle privilégié (AUDITOR) : en attente, aucun droit
    const pending = await assign(t.browser, u.userId, t.roleId('AUDITOR'));
    expect(pending).toMatchObject({ status: 'PENDING_APPROVAL', active: false });
    const capsBefore = await uBrowser.send('get', '/api/v1/account/capabilities').expect(200);
    expect(capsBefore.body.permissions).not.toContain('audit.log:read');

    // Le demandeur (A) n'a pas de tâche : séparation des tâches
    const aTasks = await t.browser.send('get', `${W}/tasks`).expect(200);
    expect(aTasks.body.data).toHaveLength(0);
    // Le bénéficiaire non plus, et il ne voit pas l'instance
    const bTasks = await t.b.browser.send('get', `${W}/tasks`).expect(200);
    expect(bTasks.body.data).toHaveLength(1);
    const task = bTasks.body.data[0];
    expect(task).toMatchObject({
      nodeKey: 'admin',
      status: 'OPEN',
      subjectType: 'ROLE_ASSIGNMENT',
      initiator: 'Admin Client',
    });
    expect(task.subjectSummary).toContain('AUDITOR → Bénéficiaire');
    expect(task.dueAt).not.toBeNull();
    await uBrowser.send('get', `${W}/instances/${task.instanceId}`).expect(404);
    await uBrowser
      .send('post', `${W}/tasks/${task.id}/decision`, { decision: 'APPROVE' })
      .expect(404);
    await t.browser.send('get', `${W}/instances/${task.instanceId}`).expect(200); // demandeur

    const decided = await t.b.browser
      .send('post', `${W}/tasks/${task.id}/decision`, { decision: 'APPROVE', comment: 'Conforme' })
      .expect(200);
    expect(decided.body.status).toBe('APPROVED');
    await t.b.browser
      .send('post', `${W}/tasks/${task.id}/decision`, { decision: 'APPROVE' })
      .expect(422);

    const capsAfter = await uBrowser.send('get', '/api/v1/account/capabilities').expect(200);
    expect(capsAfter.body.permissions).toContain('audit.log:read');
    const detail = await t.browser.send('get', `/api/v1/iam/users/${u.userId}`).expect(200);
    expect(
      detail.body.assignments.find((a: { role: { code: string } }) => a.role.code === 'AUDITOR'),
    ).toMatchObject({
      status: 'ACTIVE',
      active: true,
    });
    const instance = await t.browser.send('get', `${W}/instances/${task.instanceId}`).expect(200);
    expect(instance.body).toMatchObject({
      status: 'APPROVED',
      path: ['start', 'privileged', 'admin', 'ok'],
      tasks: [
        {
          nodeKey: 'admin',
          status: 'APPROVED',
          comment: 'Conforme',
          assignee: 'Second administrateur',
        },
      ],
    });
    const done = await t.b.browser.send('get', `${W}/tasks?status=DONE`).expect(200);
    expect(done.body.data.map((x: { id: string }) => x.id)).toContain(task.id);
  });

  it('un refus rejette l’attribution ; un retrait annule le workflow en cours', async () => {
    const t = await tenantWithTwoAdmins();
    await publishAndActivate(t.browser, doubleValidation());
    const u = await inviteAndActivate(app, t.browser, t.slug);

    await assign(t.browser, u.userId, t.roleId('AUDITOR'));
    const [rejectTask] = (await t.b.browser.send('get', `${W}/tasks`).expect(200)).body.data;
    await t.b.browser
      .send('post', `${W}/tasks/${rejectTask.id}/decision`, { decision: 'REJECT' })
      .expect(200);
    let detail = await t.browser.send('get', `/api/v1/iam/users/${u.userId}`).expect(200);
    const rejected = detail.body.assignments.find(
      (a: { status: string }) => a.status === 'REJECTED',
    );
    expect(rejected).toBeDefined();
    // Une attribution refusée se retire (elle n'a jamais accordé de droit)
    await t.browser
      .send('delete', `/api/v1/iam/users/${u.userId}/assignments/${rejected.id}`)
      .expect(204);

    const pending = await assign(t.browser, u.userId, t.roleId('AUDITOR'));
    await t.browser
      .send('delete', `/api/v1/iam/users/${u.userId}/assignments/${pending.id}`)
      .expect(204);
    expect((await t.b.browser.send('get', `${W}/tasks`).expect(200)).body.data).toHaveLength(0);
    const instances = await t.browser.send('get', `${W}/instances?status=CANCELLED`).expect(200);
    expect(instances.body.data).toHaveLength(1);
    detail = await t.browser.send('get', `/api/v1/iam/users/${u.userId}`).expect(200);
    expect(
      detail.body.assignments.filter((a: { role: { code: string } }) => a.role.code === 'AUDITOR'),
    ).toHaveLength(0);
  });

  it('sans validateur disponible, l’attribution est refusée (jamais d’attribution arbitraire)', async () => {
    const t = await tenantWithTwoAdmins();
    await publishAndActivate(t.browser, doubleValidation('HR_DIRECTOR')); // personne ne détient ce rôle
    const u = await inviteAndActivate(app, t.browser, t.slug);
    const result = await assign(t.browser, u.userId, t.roleId('AUDITOR'));
    expect(result).toMatchObject({ status: 'REJECTED', active: false });
    const errors = await t.browser.send('get', `${W}/instances?status=ERROR`).expect(200);
    expect(errors.body.data[0]).toMatchObject({
      status: 'ERROR',
      error: 'No approver found for step admin',
    });
  });

  it('cloisonne les workflows entre clients', async () => {
    const a = await tenantWithAdmin(app, superadmin);
    const b = await tenantWithAdmin(app, superadmin);
    const id = await publishAndActivate(a.browser, doubleValidation());
    await b.browser.send('get', `${W}/definitions/${id}`).expect(404);
    await b.browser
      .send('put', `${W}/definitions/${id}/draft`, { graph: doubleValidation() })
      .expect(404);
    await b.browser.send('post', `${W}/definitions/${id}/publish`).expect(404);
    expect((await b.browser.send('get', `${W}/definitions`).expect(200)).body).toEqual([]);
    // Le workflow de A ne s'applique pas aux attributions de B
    const u = await inviteAndActivate(app, b.browser, b.slug);
    const roles = await b.browser.send('get', '/api/v1/iam/roles').expect(200);
    const auditor = roles.body.find((r: { code: string }) => r.code === 'AUDITOR').id as string;
    expect(await assign(b.browser, u.userId, auditor)).toMatchObject({ status: 'ACTIVE' });
    expect(today()).toMatch(/^\d{4}-/);
  });
});
