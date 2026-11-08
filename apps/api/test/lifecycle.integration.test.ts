/**
 * Cycle de vie de l'emploi (T5-06/07/08, T3-11, ADR-054) : contrats et avenants, échéances,
 * départs (fermeture datée, retrait des accès, annulation), mouvements avec ou sans circuit,
 * validateur « manager du collaborateur », délégations (PERM-07) et séparation des tâches.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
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
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const S = '/api/v1/employee-settings';
const W = '/api/v1/workflow';
const L = (fr: string) => ({ fr });
const HIRE = addDays(-200);
const problem = (res: request.Response) =>
  JSON.parse(res.text) as { code: string; errors?: { code: string }[] };
const rule = (res: request.Response) => {
  expect(res.status, res.text).toBe(422);
  return problem(res).errors?.[0]?.code;
};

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

type Tenant = Awaited<ReturnType<typeof tenantWithAdmin>>;

/** Société, unités RH / FIN, types de contrat CDI / CDD, motif de départ ; Alice → Bob */
async function world() {
  const t = await tenantWithAdmin(app, superadmin);
  const company = (
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: addDays(-400),
      })
      .expect(201)
  ).body.id as string;
  const type = (
    await t.browser
      .send('post', `${O}/unit-types`, { code: 'DEP', labels: L('Dép'), rank: 1 })
      .expect(201)
  ).body.id as string;
  const unit = async (code: string) =>
    (
      await t.browser
        .send('post', `${O}/units`, {
          companyId: company,
          code,
          labels: L(code),
          unitTypeId: type,
          parentId: null,
          validFrom: addDays(-300),
        })
        .expect(201)
    ).body.id as string;
  const units = { RH: await unit('RH'), FIN: await unit('FIN') };
  const contractType = async (code: string, isFixedTerm: boolean) =>
    (
      await t.browser
        .send('post', `${S}/contract-types`, { code, labels: L(code), isFixedTerm })
        .expect(201)
    ).body.id as string;
  const types = { CDI: await contractType('CDI', false), CDD: await contractType('CDD', true) };
  const reason = (
    await t.browser
      .send('post', `${S}/termination-reasons`, { code: 'RESIGNATION', labels: L('Démission') })
      .expect(201)
  ).body.id as string;
  const hire = async (firstName: string, extra: Record<string, unknown> = {}) => {
    const res = await t.browser
      .send('post', E, {
        firstName,
        lastName: 'Test',
        companyId: company,
        hireDate: HIRE,
        ...extra,
      })
      .expect(201);
    return {
      id: res.body.id as string,
      employmentId: res.body.employments[0].id as string,
      body: res.body,
    };
  };
  const alice = await hire('Alice', {
    assignment: { orgUnitId: units.RH },
    contract: { contractTypeId: types.CDI },
  });
  const bob = await hire('Bob', {
    assignment: { orgUnitId: units.RH, managerEmploymentId: alice.employmentId },
    contract: { contractTypeId: types.CDI },
  });
  return { t, company, units, types, reason, alice, bob, hire };
}

/** Compte utilisateur lié à un dossier, avec un rôle et un périmètre ; session ouverte */
async function user(t: Tenant, permissions: string[], scopes: object[], linkTo?: string) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  if (linkTo)
    await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
  if (permissions.length) {
    const role = await createRole(t.browser, permissions);
    await assign(t.browser, account.userId, role.id, scopes);
  }
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return { session, userId: account.userId };
}

/** Circuit « Mouvement » : une validation par le manager (N+1) du collaborateur concerné */
async function movementWorkflow(t: Tenant) {
  const created = await t.browser
    .send('post', `${W}/definitions`, {
      code: 'MOVES',
      labels: L('Mouvements'),
      subjectType: 'EMPLOYEE_MOVEMENT',
    })
    .expect(201);
  const id = created.body.id as string;
  await t.browser
    .send('put', `${W}/definitions/${id}/draft`, {
      graph: {
        nodes: [
          { key: 'start', type: 'start', labels: L('Début') },
          {
            key: 'manager',
            type: 'approval',
            labels: L('Manager'),
            approvers: [{ type: 'SUBJECT_MANAGER', level: 1 }],
            mode: 'ANY',
          },
          { key: 'ok', type: 'end', result: 'APPROVED', labels: L('OK') },
          { key: 'ko', type: 'end', result: 'REJECTED', labels: L('KO') },
        ],
        transitions: [
          { from: 'start', to: 'manager' },
          { from: 'manager', to: 'ok', outcome: 'APPROVED' },
          { from: 'manager', to: 'ko', outcome: 'REJECTED' },
        ],
      },
    })
    .expect(200);
  await t.browser.send('post', `${W}/definitions/${id}/publish`).expect(200);
  await t.browser.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
}

const openTasks = async (b: Browser) =>
  (await b.send('get', `${W}/tasks?status=OPEN`).expect(200)).body.data as {
    id: string;
    onBehalfOf: string | null;
    subjectType: string;
  }[];

describe('Contrats', () => {
  it('applique les règles de contrat, trace les avenants et renouvelle', async () => {
    const { t, types, hire } = await world();
    const cdd = await hire('Cyril', {
      contract: { contractTypeId: types.CDD, endDate: addDays(30), probationEndDate: addDays(10) },
    });
    const contract = cdd.body.employments[0].contracts[0];
    expect(contract).toMatchObject({
      status: 'ACTIVE',
      endDate: addDays(30),
      probationEndDate: addDays(10),
      reference: expect.stringMatching(/-01$/),
    });

    const create = (body: object) =>
      t.browser.send('post', `${E}/employments/${cdd.employmentId}/contracts`, body);
    expect(rule(await create({ contractTypeId: types.CDD, startDate: addDays(30) }))).toBe(
      'CONTRACT_END_REQUIRED',
    );
    expect(
      rule(
        await create({ contractTypeId: types.CDI, startDate: addDays(30), endDate: addDays(90) }),
      ),
    ).toBe('CONTRACT_END_FORBIDDEN');
    expect(rule(await create({ contractTypeId: types.CDI, startDate: addDays(20) }))).toBe(
      'CONTRACT_OVERLAP',
    );
    expect(rule(await create({ contractTypeId: types.CDI, startDate: addDays(-300) }))).toBe(
      'OUTSIDE_EMPLOYMENT',
    );

    // Échéances : fin de CDD et fin d'essai dans les 60 jours
    const deadlines = (await t.browser.send('get', `${E}/deadlines?days=60`).expect(200)).body as {
      kind: string;
      date: string;
      employee: { id: string };
    }[];
    expect(deadlines.filter((d) => d.employee.id === cdd.id).map((d) => d.kind)).toEqual([
      'PROBATION_END',
      'CONTRACT_END',
    ]);

    // Avenant de prolongation : ancienne et nouvelle valeur tracées
    const amended = await t.browser
      .send('post', `${E}/contracts/${contract.id}/amendments`, {
        kind: 'EXTENSION',
        effectiveDate: today(),
        newEndDate: addDays(60),
        description: 'Surcroît d’activité',
      })
      .expect(201);
    expect(amended.body.employments[0].contracts[0]).toMatchObject({ endDate: addDays(60) });
    expect(amended.body.employments[0].contracts[0].amendments[0]).toMatchObject({
      kind: 'EXTENSION',
      previousValue: addDays(30),
      newValue: addDays(60),
    });
    expect(
      rule(
        await t.browser.send('post', `${E}/contracts/${contract.id}/amendments`, {
          kind: 'PROBATION_CHANGE',
          effectiveDate: today(),
          newProbationEndDate: addDays(90),
          description: 'Essai prolongé',
        }),
      ),
    ).toBe('PROBATION_INVALID');

    // Renouvellement en CDI : commence à la fin du CDD
    const renewed = await t.browser
      .send('post', `${E}/contracts/${contract.id}/renewal`, { contractTypeId: types.CDI })
      .expect(201);
    const contracts = renewed.body.employments[0].contracts;
    expect(contracts).toHaveLength(2);
    expect(contracts[1]).toMatchObject({
      startDate: addDays(60),
      endDate: null,
      renewedFromId: contract.id,
      status: 'UPCOMING',
    });
  });
});

describe('Départs', () => {
  it('ferme l’emploi à date, puis l’annulation rétablit l’affectation et le contrat', async () => {
    const { t, reason, alice, bob } = await world();
    const terminate = (employmentId: string, lastWorkingDay: string) =>
      t.browser.send('post', `${E}/employments/${employmentId}/termination`, {
        reasonId: reason,
        lastWorkingDay,
      });
    // Bob est rattaché à Alice : son équipe doit d'abord être réaffectée
    expect(rule(await terminate(alice.employmentId, addDays(30)))).toBe('HAS_REPORTS');

    const done = await terminate(bob.employmentId, addDays(29));
    expect(done.status, done.text).toBe(201);
    const employment = done.body.employments[0];
    expect(employment).toMatchObject({ terminationDate: addDays(30), status: 'ACTIVE' });
    expect(employment.termination).toMatchObject({
      status: 'PLANNED',
      lastWorkingDay: addDays(29),
      terminationDate: addDays(30),
    });
    expect(employment.termination.tasks.map((x: { code: string }) => x.code)).toEqual([
      'RETURN_EQUIPMENT',
      'FINAL_SETTLEMENT',
      'EXIT_INTERVIEW',
      'HANDOVER',
    ]);
    expect(employment.assignments.at(-1).validTo).toBe(addDays(30));
    expect(employment.contracts[0]).toMatchObject({ endDate: addDays(30) });
    expect(employment.contracts[0].amendments[0]).toMatchObject({
      kind: 'TERMINATION',
      previousValue: null,
    });
    expect(rule(await terminate(bob.employmentId, addDays(40)))).toBe('ALREADY_TERMINATED');
    // Plus de changement après la sortie
    expect(
      rule(
        await t.browser.send('post', `${E}/employments/${bob.employmentId}/assignment-changes`, {
          effectiveDate: addDays(35),
          fte: 0.5,
        }),
      ),
    ).toBe('OUTSIDE_EMPLOYMENT');

    const task = await t.browser
      .send('put', `${E}/terminations/${employment.termination.id}/tasks/RETURN_EQUIPMENT`, {
        done: true,
      })
      .expect(200);
    expect(task.body.employments[0].termination.tasks[0].doneAt).not.toBeNull();

    const cancelled = await t.browser
      .send('post', `${E}/terminations/${employment.termination.id}/cancel`)
      .expect(200);
    const restored = cancelled.body.employments[0];
    expect(restored).toMatchObject({ terminationDate: null, termination: null });
    expect(restored.assignments.at(-1).validTo).toBeNull();
    expect(restored.contracts[0].endDate).toBeNull();
  });

  it('retire immédiatement les accès d’un départ déjà effectif', async () => {
    const { t, reason, hire } = await world();
    const leaver = await hire('Lina');
    const account = await user(t, [], [], leaver.id);
    await account.session.send('get', '/api/v1/account/me').expect(200);
    const res = await t.browser
      .send('post', `${E}/employments/${leaver.employmentId}/termination`, {
        reasonId: reason,
        lastWorkingDay: addDays(-2),
      })
      .expect(201);
    expect(res.body.employments[0].termination).toMatchObject({
      status: 'COMPLETED',
      accessDisabledAt: expect.any(String),
    });
    expect(res.body.employments[0].status).toBe('TERMINATED');
    await account.session.send('get', '/api/v1/account/me').expect(401);
    const userDetail = await t.browser
      .send('get', `/api/v1/iam/users/${account.userId}`)
      .expect(200);
    expect(userDetail.body.status).toBe('DISABLED');
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=user.deactivated_on_termination&limit=5')
      .expect(200);
    expect(audit.body.data[0]).toMatchObject({ entityId: account.userId, actorType: 'SYSTEM' });
    expect(
      rule(
        await t.browser.send(
          'post',
          `${E}/terminations/${res.body.employments[0].termination.id}/cancel`,
        ),
      ),
    ).toBe('TERMINATION_EFFECTIVE');
  });
});

describe('Mouvements', () => {
  it('sans circuit : appliqué par la RH, refusé à un simple demandeur', async () => {
    const { t, units, alice, bob } = await world();
    const applied = await t.browser
      .send('post', `${E}/employments/${bob.employmentId}/movements`, {
        kind: 'TRANSFER',
        effectiveDate: addDays(-10),
        changes: { orgUnitId: units.FIN },
      })
      .expect(201);
    const employment = applied.body.employments[0];
    expect(employment.movements[0]).toMatchObject({ status: 'APPLIED', kind: 'TRANSFER' });
    expect(employment.assignments.at(-1)).toMatchObject({
      validFrom: addDays(-10),
      orgUnit: { code: 'FIN' },
    });

    // Manager (équipe directe) : peut demander, pas appliquer sans circuit
    const manager = await user(
      t,
      ['employee.record:read', 'employee.movement:request'],
      [{ type: 'MANAGED_DIRECT' }],
      alice.id,
    );
    expect(
      rule(
        await manager.session.send('post', `${E}/employments/${bob.employmentId}/movements`, {
          kind: 'WORKING_TIME',
          effectiveDate: addDays(5),
          changes: { fte: 0.8 },
        }),
      ),
    ).toBe('MOVEMENT_APPROVAL_REQUIRED');
    // L'interface ne propose la demande que sur le dossier d'autrui
    const bobSeen = await manager.session.send('get', `${E}/${bob.id}`).expect(200);
    expect(bobSeen.body.access).toMatchObject({ manage: false, requestMovement: true });
    const ownSeen = await manager.session.send('get', `${E}/${alice.id}`);
    if (ownSeen.status === 200) expect(ownSeen.body.access.requestMovement).toBe(false);
    // Personne ne demande son propre mouvement
    const self = await manager.session.send(
      'post',
      `${E}/employments/${alice.employmentId}/movements`,
      { kind: 'OTHER', effectiveDate: addDays(5), changes: { fte: 0.5 } },
    );
    expect([403, 404]).toContain(self.status);
  });

  it('avec circuit : validé par le manager du collaborateur, ou par son délégataire (PERM-07)', async () => {
    const { t, units, alice, bob, hire } = await world();
    await movementWorkflow(t);
    const aliceUser = await user(t, ['employee.record:read'], [{ type: 'SELF' }], alice.id);
    const carol = await user(
      t,
      ['employee.record:read'],
      [{ type: 'SELF' }],
      (await hire('Carol')).id,
    );
    const request = (changes: object, effectiveDate = addDays(5)) =>
      t.browser.send('post', `${E}/employments/${bob.employmentId}/movements`, {
        kind: 'TRANSFER',
        effectiveDate,
        changes,
      });

    // 1. Le manager N+1 de Bob (Alice) reçoit la tâche et approuve
    const pending = await request({ orgUnitId: units.FIN });
    expect(pending.status, pending.text).toBe(201);
    expect(pending.body.employments[0].movements[0].status).toBe('PENDING_APPROVAL');
    const [task] = await openTasks(aliceUser.session);
    expect(task).toMatchObject({ subjectType: 'EMPLOYEE_MOVEMENT', onBehalfOf: null });
    await aliceUser.session
      .send('post', `${W}/tasks/${task!.id}/decision`, { decision: 'APPROVE' })
      .expect(200);
    const afterApproval = (await t.browser.send('get', `${E}/${bob.id}`).expect(200)).body
      .employments[0];
    expect(afterApproval.movements[0].status).toBe('APPLIED');
    expect(afterApproval.assignments.at(-1)).toMatchObject({
      validFrom: addDays(5),
      orgUnit: { code: 'FIN' },
    });

    // 2. Alice délègue à Carol : Carol voit et traite la tâche « pour le compte de » Alice
    const delegation = await aliceUser.session
      .send('post', '/api/v1/account/delegations', {
        toUserId: carol.userId,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .expect(201);
    expect(delegation.body.status).toBe('ACTIVE');
    await request({ fte: 0.8 }, addDays(10)).then((r) => expect(r.status, r.text).toBe(201));
    const [delegated] = await openTasks(carol.session);
    expect(delegated!.onBehalfOf).toBeTruthy();
    await carol.session
      .send('post', `${W}/tasks/${delegated!.id}/decision`, { decision: 'APPROVE' })
      .expect(200);
    const instance = (await t.browser.send('get', `${E}/${bob.id}`).expect(200)).body.employments[0]
      .movements[0];
    expect(instance.status).toBe('APPLIED');

    // 3. Délégation révoquée : plus aucune décision possible pour Carol
    await request({ fte: 0.6 }, addDays(15)).then((r) => expect(r.status, r.text).toBe(201));
    const [later] = await openTasks(carol.session);
    await aliceUser.session
      .send('delete', `/api/v1/account/delegations/${delegation.body.id}`)
      .expect(200);
    expect(await openTasks(carol.session)).toEqual([]);
    await carol.session
      .send('post', `${W}/tasks/${later!.id}/decision`, { decision: 'APPROVE' })
      .expect(404);

    // 4. Délégation au collaborateur concerné : il ne voit ni ne décide sa propre demande
    const bobUser = await user(t, [], [], bob.id);
    await aliceUser.session
      .send('post', '/api/v1/account/delegations', {
        toUserId: bobUser.userId,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .expect(201);
    expect(await openTasks(bobUser.session)).toEqual([]);
    const denied = await bobUser.session
      .send('post', `${W}/tasks/${later!.id}/decision`, { decision: 'APPROVE' })
      .expect(403);
    expect(problem(denied).code).toBe(ErrorCode.SOD_VIOLATION);
  });

  it('échoue proprement si la situation a changé avant l’approbation', async () => {
    const { t, company, units, alice, bob } = await world();
    await movementWorkflow(t);
    const aliceUser = await user(t, ['employee.record:read'], [{ type: 'SELF' }], alice.id);
    // Unité cible fermée avant la date d'effet du mouvement, après le dépôt de la demande
    const type = (await t.browser.send('get', `${O}/unit-types`).expect(200)).body[0].id as string;
    const temp = (
      await t.browser
        .send('post', `${O}/units`, {
          companyId: company,
          code: 'TMP',
          labels: L('Temp'),
          unitTypeId: type,
          parentId: null,
          validFrom: addDays(-100),
        })
        .expect(201)
    ).body.id as string;
    await t.browser
      .send('post', `${E}/employments/${bob.employmentId}/movements`, {
        kind: 'TRANSFER',
        effectiveDate: addDays(20),
        changes: { orgUnitId: temp },
      })
      .expect(201);
    await t.browser
      .send('post', `${O}/units/${temp}/close`, { effectiveDate: addDays(10) })
      .expect(200);
    const [task] = await openTasks(aliceUser.session);
    await aliceUser.session
      .send('post', `${W}/tasks/${task!.id}/decision`, { decision: 'APPROVE' })
      .expect(200);
    const movement = (await t.browser.send('get', `${E}/${bob.id}`).expect(200)).body.employments[0]
      .movements[0];
    expect(movement).toMatchObject({ status: 'FAILED', failureReason: 'UNIT_INVALID' });
    expect(units.RH).toBeDefined();
  });
});

describe('Isolation inter-tenant (ISO-05) des routes du cycle de vie', () => {
  it('une session d’un autre tenant ne lit ni ne modifie rien', async () => {
    const A = await world();
    const B = await world();
    const contract = A.alice.body.employments[0].contracts[0].id as string;
    const termination = await A.t.browser
      .send('post', `${E}/employments/${A.bob.employmentId}/termination`, {
        reasonId: A.reason,
        lastWorkingDay: addDays(30),
      })
      .expect(201);
    const terminationId = termination.body.employments[0].termination.id as string;
    const movement = await A.t.browser
      .send('post', `${E}/employments/${A.alice.employmentId}/movements`, {
        kind: 'WORKING_TIME',
        effectiveDate: addDays(5),
        changes: { fte: 0.9 },
      })
      .expect(201);
    const movementId = movement.body.employments[0].movements[0].id as string;
    const victim = await user(A.t, [], []);
    const delegation = await victim.session
      .send('post', '/api/v1/account/delegations', {
        toUserId: (await user(A.t, [], [])).userId,
        startsAt: new Date(Date.now() + 3_600_000).toISOString(),
        endsAt: new Date(Date.now() + 7_200_000).toISOString(),
      })
      .expect(201);
    const before = (await A.t.browser.send('get', `${E}/${A.bob.id}`).expect(200)).body;

    const writes: [method: 'post' | 'put' | 'patch' | 'delete', path: string, body?: object][] = [
      [
        'post',
        `${E}/employments/${A.alice.employmentId}/contracts`,
        { contractTypeId: B.types.CDI, startDate: addDays(400) },
      ],
      [
        'post',
        `${E}/contracts/${contract}/amendments`,
        { kind: 'OTHER', effectiveDate: today(), description: 'x' },
      ],
      ['post', `${E}/contracts/${contract}/renewal`, {}],
      ['post', `${E}/contracts/${contract}/cancel`],
      [
        'post',
        `${E}/employments/${A.alice.employmentId}/termination`,
        { reasonId: B.reason, lastWorkingDay: addDays(10) },
      ],
      ['post', `${E}/terminations/${terminationId}/cancel`],
      ['put', `${E}/terminations/${terminationId}/tasks/HANDOVER`, { done: true }],
      [
        'post',
        `${E}/employments/${A.alice.employmentId}/movements`,
        { kind: 'OTHER', effectiveDate: addDays(5), changes: { fte: 0.5 } },
      ],
      ['delete', `${E}/movements/${movementId}`],
      ['patch', `${S}/contract-types/${A.types.CDD}`, { isActive: false }],
      ['patch', `${S}/termination-reasons/${A.reason}`, { isActive: false }],
      ['delete', `/api/v1/account/delegations/${delegation.body.id}`],
    ];
    for (const [method, path, body] of writes) {
      const res = await B.t.browser.send(method, path, body);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBeGreaterThanOrEqual(400);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBeLessThan(500);
    }

    // Référentiels, échéances et délégations de B : rien de A
    const ids = (res: request.Response) => (res.body as { id: string }[]).map((x) => x.id);
    expect(ids(await B.t.browser.send('get', `${S}/contract-types`).expect(200))).not.toContain(
      A.types.CDD,
    );
    expect(
      ids(await B.t.browser.send('get', `${S}/termination-reasons`).expect(200)),
    ).not.toContain(A.reason);
    expect(ids(await B.t.browser.send('get', '/api/v1/iam/delegations').expect(200))).not.toContain(
      delegation.body.id,
    );
    const deadlines = (await B.t.browser.send('get', `${E}/deadlines?days=365`).expect(200))
      .body as {
      employee: { id: string };
    }[];
    expect(deadlines.map((d) => d.employee.id)).not.toContain(A.alice.id);

    // Données de A strictement inchangées
    expect((await A.t.browser.send('get', `${E}/${A.bob.id}`).expect(200)).body).toEqual(before);
    expect(
      (await victim.session.send('get', '/api/v1/account/delegations').expect(200)).body[0].status,
    ).toBe('UPCOMING');
  });
});

describe('Délégations : règles', () => {
  it('refuse l’auto-délégation des validations d’autrui et les chevauchements', async () => {
    const { t } = await world();
    const a = await user(t, [], []);
    const b = await user(t, [], []);
    const window = {
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 7_200_000).toISOString(),
    };
    const me = (await t.browser.send('get', '/api/v1/account/me').expect(200)).body.id as string;
    // L'administrateur ne se fait pas déléguer les validations d'un autre
    const sod = await t.browser
      .send('post', '/api/v1/iam/delegations', { fromUserId: a.userId, toUserId: me, ...window })
      .expect(403);
    expect(problem(sod).code).toBe(ErrorCode.SOD_VIOLATION);
    await t.browser
      .send('post', '/api/v1/iam/delegations', {
        fromUserId: a.userId,
        toUserId: b.userId,
        ...window,
      })
      .expect(201);
    await a.session
      .send('post', '/api/v1/account/delegations', { toUserId: me, ...window })
      .expect(409);
    await a.session
      .send('post', '/api/v1/account/delegations', { toUserId: a.userId, ...window })
      .expect(400);
    // Un utilisateur sans droit ne crée pas de délégation pour autrui
    await b.session
      .send('post', '/api/v1/account/delegations', {
        fromUserId: a.userId,
        toUserId: b.userId,
        ...window,
      })
      .expect(403);
    expect(
      (await a.session.send('get', '/api/v1/account/delegations').expect(200)).body,
    ).toHaveLength(1);
  });

  it('propose des délégataires par nom, sans e-mail ni soi-même', async () => {
    const { t } = await world();
    const a = await user(t, [], []);
    await user(t, [], []);
    await a.session.send('get', '/api/v1/account/delegations/candidates?q=a').expect(400);
    const found = await a.session
      .send('get', '/api/v1/account/delegations/candidates?q=Utilisateur')
      .expect(200);
    const rows = found.body as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => Object.keys(r).sort().join() === 'displayName,id')).toBe(true);
    expect(rows.some((r) => r['id'] === a.userId)).toBe(false);
  });
});
