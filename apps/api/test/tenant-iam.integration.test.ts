/**
 * Administration client (IAM) : utilisateurs, rôles, attributions, périmètres (ABAC),
 * séparation des tâches, dernier administrateur, politique, audit — et ISOLATION
 * inter-tenant de toutes les routes (ISO-05). docs/05-roles-permissions.md §6
 */
import 'reflect-metadata';
import { ErrorCode, PERMISSION_CODES } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext, type PrismaClient } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import {
  Browser,
  createPlatformAccount,
  enrollAndSignIn,
  platformDb,
  unique,
} from './platform-helpers.js';
import {
  type TenantFixture,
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
let owner: PrismaClient;
const platform = platformDb();

let A: TenantFixture & { browser: Browser };
let B: TenantFixture & { browser: Browser };

const IAM = '/api/v1/iam';
const code = (res: request.Response) => (JSON.parse(res.text) as { code: string }).code;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  A = await tenantWithAdmin(app, superadmin, { maxUsers: 30 });
  B = await tenantWithAdmin(app, superadmin, { maxUsers: 30 });
});

afterAll(async () => {
  await app.close();
  await Promise.all([platform.$disconnect(), owner.$disconnect()]);
});

/** Utilisateur connecté porteur d'un rôle personnalisé (non privilégié : pas de MFA) */
async function userWithRole(
  t: TenantFixture & { browser: Browser },
  permissions: string[],
  scopes?: object[],
) {
  const user = await inviteAndActivate(app, t.browser, t.slug);
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, user.userId, role.id, scopes);
  const browser = new Browser(app);
  await tenantSignIn(browser, user);
  return { ...user, browser, role };
}

async function createCompany(tenantId: string, countryCode: string, currencyCode: string) {
  const id = uuidv7();
  await runInTenantContext(owner, { tenantId }, (tx) =>
    tx.company.create({
      data: {
        id,
        tenantId,
        code: unique('C').toUpperCase(),
        legalName: `Société ${countryCode} ${id.slice(-4)}`,
        countryCode,
        currencyCode,
        timezone: 'UTC',
        validFrom: new Date(`${today()}T00:00:00Z`),
      },
    }),
  );
  return id;
}

describe('Utilisateurs', () => {
  it('invite, liste, détaille, modifie, réémet et révoque une invitation', async () => {
    const email = `${unique('invite')}@${A.slug}.test`;
    const invited = await A.browser
      .send('post', `${IAM}/users`, { email, displayName: 'Nadia Invitée' })
      .expect(201);
    expect(invited.body.invitationUrl).toContain(`#tenant=${A.slug}&token=`);
    const userId = invited.body.userId as string;

    const dup = await A.browser
      .send('post', `${IAM}/users`, { email, displayName: 'Doublon' })
      .expect(409);
    expect(code(dup)).toBe(ErrorCode.CONFLICT);

    const list = await A.browser.send('get', `${IAM}/users?status=INVITED&q=nadia`).expect(200);
    expect(list.body.data.map((u: { id: string }) => u.id)).toEqual([userId]);

    const detail = await A.browser.send('get', `${IAM}/users/${userId}`).expect(200);
    expect(detail.body).toMatchObject({
      status: 'INVITED',
      invitation: { state: 'PENDING' },
      assignments: [],
    });

    await A.browser
      .send('patch', `${IAM}/users/${userId}`, { displayName: 'Nadia B.' })
      .expect(200);
    const reissued = await A.browser.send('post', `${IAM}/users/${userId}/invitation`).expect(200);
    expect(reissued.body.invitationUrl).not.toBe(invited.body.invitationUrl);
    await A.browser.send('delete', `${IAM}/users/${userId}/invitation`).expect(204);
    const after = await A.browser.send('get', `${IAM}/users/${userId}`).expect(200);
    expect(after.body).toMatchObject({
      status: 'DISABLED',
      displayName: 'Nadia B.',
      invitation: { state: 'REVOKED' },
    });
  });

  it('respecte le quota d’utilisateurs de la licence', async () => {
    const small = await tenantWithAdmin(app, superadmin, { maxUsers: 2 });
    await small.browser
      .send('post', `${IAM}/users`, { email: `u1@${small.slug}.test`, displayName: 'U1' })
      .expect(201);
    const over = await small.browser
      .send('post', `${IAM}/users`, { email: `u2@${small.slug}.test`, displayName: 'U2' })
      .expect(422);
    expect(code(over)).toBe(ErrorCode.LICENSE_QUOTA_EXCEEDED);
  });

  it('désactive (sessions fermées) puis réactive un utilisateur', async () => {
    const user = await inviteAndActivate(app, A.browser, A.slug);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    await A.browser.send('post', `${IAM}/users/${user.userId}/deactivate`).expect(200);
    await session.send('get', '/api/v1/account/me').expect(401);
    await A.browser.send('post', `${IAM}/users/${user.userId}/deactivate`).expect(422);
    const reactivated = await A.browser
      .send('post', `${IAM}/users/${user.userId}/reactivate`)
      .expect(200);
    expect(reactivated.body.status).toBe('ACTIVE');
    await tenantSignIn(new Browser(app), user);
  });

  it('réinitialise la MFA d’un autre utilisateur (réenrôlement à la connexion suivante)', async () => {
    const admin2 = await inviteAndActivate(app, A.browser, A.slug, 'Second admin');
    const roles = await A.browser.send('get', `${IAM}/roles`).expect(200);
    const tenantAdmin = roles.body.find((r: { code: string }) => r.code === 'TENANT_ADMIN');
    await assign(A.browser, admin2.userId, tenantAdmin.id);
    await tenantSignIn(new Browser(app), admin2); // privilégié : enrôlement MFA

    await A.browser.send('post', `${IAM}/users/${admin2.userId}/reset-mfa`).expect(200);
    const login = await new Browser(app)
      .send('post', '/api/v1/auth/login', {
        tenant: A.slug,
        email: admin2.email,
        password: admin2.password,
      })
      .expect(200);
    expect(login.body.step).toBe('MFA_SETUP');
  });
});

describe('Séparation des tâches et dernier administrateur', () => {
  it('interdit d’agir sur son propre compte (attributions, MFA, désactivation)', async () => {
    const selfId = (await A.browser.send('get', '/api/v1/account/me').expect(200)).body
      .id as string;
    const roles = await A.browser.send('get', `${IAM}/roles`).expect(200);
    const auditor = roles.body.find((r: { code: string }) => r.code === 'AUDITOR');
    for (const [method, path, body] of [
      [
        'post',
        `${IAM}/users/${selfId}/assignments`,
        { roleId: auditor.id, validFrom: today(), scopes: [{ type: 'TENANT' }] },
      ],
      ['post', `${IAM}/users/${selfId}/reset-mfa`, undefined],
      ['post', `${IAM}/users/${selfId}/temporary-password`, {}],
      ['post', `${IAM}/users/${selfId}/deactivate`, undefined],
    ] as const) {
      const res = await A.browser.send(method, path, body).expect(403);
      expect(code(res)).toBe(ErrorCode.SOD_VIOLATION);
    }
    const detail = await A.browser.send('get', `${IAM}/users/${selfId}`).expect(200);
    const adminAssignment = detail.body.assignments[0].id as string;
    const res = await A.browser
      .send('delete', `${IAM}/users/${selfId}/assignments/${adminAssignment}`)
      .expect(403);
    expect(code(res)).toBe(ErrorCode.SOD_VIOLATION);
  });

  it('refuse de retirer le dernier administrateur actif', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const adminId = (await t.browser.send('get', '/api/v1/account/me').expect(200)).body
      .id as string;
    // Gestionnaire aussi puissant que l'administrateur (sinon : refus anti-escalade)
    const manager = await userWithRole(t, [...PERMISSION_CODES]);
    const detail = await manager.browser.send('get', `${IAM}/users/${adminId}`).expect(200);
    const adminAssignment = detail.body.assignments.find(
      (a: { role: { code: string } }) => a.role.code === 'TENANT_ADMIN',
    );

    const revoke = await manager.browser
      .send('delete', `${IAM}/users/${adminId}/assignments/${adminAssignment.id}`)
      .expect(422);
    expect(code(revoke)).toBe(ErrorCode.LAST_ADMIN);
    const deactivate = await manager.browser
      .send('post', `${IAM}/users/${adminId}/deactivate`)
      .expect(422);
    expect(code(deactivate)).toBe(ErrorCode.LAST_ADMIN);
    await t.browser.send('get', '/api/v1/account/me').expect(200);
  });

  it('interdit à un gestionnaire délégué de neutraliser un compte plus puissant', async () => {
    const adminId = (await A.browser.send('get', '/api/v1/account/me').expect(200)).body
      .id as string;
    const helpdesk = await userWithRole(A, [
      'iam.user:read',
      'iam.user:deactivate',
      'iam.user:reset_mfa',
      'iam.session:revoke',
    ]);
    for (const action of ['deactivate', 'reset-mfa', 'sessions/revoke', 'password-reset']) {
      const res = await helpdesk.browser
        .send('post', `${IAM}/users/${adminId}/${action}`)
        .expect(403);
      expect(code(res)).toBe(ErrorCode.FORBIDDEN);
    }
    // … mais il agit sur un compte qui n'a pas plus de droits que lui
    const peer = await inviteAndActivate(app, A.browser, A.slug);
    await helpdesk.browser.send('post', `${IAM}/users/${peer.userId}/deactivate`).expect(200);
  });
});

describe('Rôles', () => {
  it('crée un rôle personnalisé, modifie sa matrice, protège les rôles système', async () => {
    const role = await createRole(A.browser, ['iam.user:read']);
    const updated = await A.browser
      .send('patch', `${IAM}/roles/${role.id}`, {
        permissions: ['iam.user:read', 'audit.log:read'],
        labels: { fr: 'Lecteur', en: 'Reader' },
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      permissions: ['audit.log:read', 'iam.user:read'],
      isSystem: false,
    });

    const unknown = await A.browser
      .send('patch', `${IAM}/roles/${role.id}`, { permissions: ['payroll.run:execute'] })
      .expect(400);
    expect(code(unknown)).toBe(ErrorCode.VALIDATION_FAILED);

    const roles = await A.browser.send('get', `${IAM}/roles`).expect(200);
    const system = roles.body.find((r: { code: string }) => r.code === 'TENANT_ADMIN');
    expect(system.permissions).toEqual([...PERMISSION_CODES].sort());
    const readonly = await A.browser
      .send('patch', `${IAM}/roles/${system.id}`, { permissions: [] })
      .expect(422);
    expect(code(readonly)).toBe(ErrorCode.SYSTEM_ROLE_READONLY);
    await A.browser.send('delete', `${IAM}/roles/${system.id}`).expect(422);

    const dup = await A.browser
      .send('post', `${IAM}/roles`, { code: role.code, labels: { fr: 'X' }, permissions: [] })
      .expect(409);
    expect(code(dup)).toBe(ErrorCode.CONFLICT);
  });

  it('ne supprime qu’un rôle jamais attribué', async () => {
    const role = await createRole(A.browser, []);
    const user = await inviteAndActivate(app, A.browser, A.slug);
    await assign(A.browser, user.userId, role.id);
    const inUse = await A.browser.send('delete', `${IAM}/roles/${role.id}`).expect(422);
    expect(code(inUse)).toBe(ErrorCode.INVALID_STATE_TRANSITION);
    const unused = await createRole(A.browser, []);
    await A.browser.send('delete', `${IAM}/roles/${unused.id}`).expect(204);
    await A.browser.send('get', `${IAM}/roles/${unused.id}`).expect(404);
  });

  it('empêche l’escalade : on ne délègue que les permissions que l’on détient', async () => {
    const manager = await userWithRole(A, [
      'iam.role:read',
      'iam.role:create',
      'iam.role:update',
      'iam.assignment:manage',
      'iam.user:read',
    ]);
    const escalate = await manager.browser
      .send('post', `${IAM}/roles`, {
        code: unique('ESC').toUpperCase().replace(/-/g, '_'),
        labels: { fr: 'E' },
        permissions: ['audit.log:read'],
      })
      .expect(403);
    expect(code(escalate)).toBe(ErrorCode.FORBIDDEN);
    // Attribuer un rôle plus puissant que le sien (TENANT_ADMIN) est également refusé
    const roles = await manager.browser.send('get', `${IAM}/roles`).expect(200);
    const tenantAdmin = roles.body.find((r: { code: string }) => r.code === 'TENANT_ADMIN');
    const target = await inviteAndActivate(app, A.browser, A.slug);
    await manager.browser
      .send('post', `${IAM}/users/${target.userId}/assignments`, {
        roleId: tenantAdmin.id,
        validFrom: today(),
        scopes: [{ type: 'TENANT' }],
      })
      .expect(403);
  });
});

describe('Attributions', () => {
  it('valide les dates et les périmètres, puis retire une attribution', async () => {
    const user = await inviteAndActivate(app, A.browser, A.slug);
    const role = await createRole(A.browser, ['organization.company:read']);
    const base = `${IAM}/users/${user.userId}/assignments`;

    const past = await A.browser
      .send('post', base, { roleId: role.id, validFrom: addDays(-1), scopes: [{ type: 'TENANT' }] })
      .expect(400);
    expect(code(past)).toBe(ErrorCode.VALIDATION_FAILED);
    await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: today(),
        validTo: today(),
        scopes: [{ type: 'TENANT' }],
      })
      .expect(400);
    await A.browser
      .send('post', base, { roleId: role.id, validFrom: today(), scopes: [] })
      .expect(400);
    await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: today(),
        scopes: [{ type: 'TENANT' }, { type: 'COUNTRY', refCode: 'MA' }],
      })
      .expect(400);
    await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: today(),
        scopes: [{ type: 'COUNTRY', refCode: 'ZZ' }],
      })
      .expect(400);
    await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: today(),
        scopes: [{ type: 'POPULATION', refId: uuidv7() }],
      })
      .expect(400);
    // Société d'un AUTRE tenant : inexistante vue d'ici
    const foreignCompany = await createCompany(B.tenantId, 'MA', 'MAD');
    await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: today(),
        scopes: [{ type: 'COMPANY', refId: foreignCompany }],
      })
      .expect(400);

    const current = await assign(A.browser, user.userId, role.id, [
      { type: 'COUNTRY', refCode: 'MA' },
    ]);
    const future = await A.browser
      .send('post', base, {
        roleId: role.id,
        validFrom: addDays(10),
        validTo: addDays(40),
        scopes: [{ type: 'TENANT' }],
      })
      .expect(201);
    expect(future.body.active).toBe(false);

    const list = await A.browser.send('get', base).expect(200);
    expect(list.body).toHaveLength(2);
    await A.browser.send('delete', `${base}/${future.body.id}`).expect(204); // future : supprimée
    await A.browser.send('delete', `${base}/${current.id}`).expect(204); // commencée aujourd'hui : supprimée aussi
    expect((await A.browser.send('get', base).expect(200)).body).toHaveLength(0);
  });
});

describe('Permissions et périmètres (RBAC + ABAC)', () => {
  it('refuse toute route d’administration à un utilisateur sans rôle', async () => {
    const user = await inviteAndActivate(app, A.browser, A.slug);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    await session.send('get', '/api/v1/account/me').expect(200);
    const caps = await session.send('get', '/api/v1/account/capabilities').expect(200);
    expect(caps.body.permissions).toEqual([]);
    for (const path of [
      `${IAM}/users`,
      `${IAM}/roles`,
      `${IAM}/security-policy`,
      '/api/v1/audit/logs',
      '/api/v1/organization/companies',
    ]) {
      const res = await session.send('get', path).expect(403);
      expect(code(res)).toBe(ErrorCode.FORBIDDEN);
    }
  });

  it('filtre les sociétés selon le périmètre et n’accorde l’administration qu’au périmètre TENANT', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const ma = await createCompany(t.tenantId, 'MA', 'MAD');
    const fr = await createCompany(t.tenantId, 'FR', 'EUR');
    const ids = (res: request.Response) =>
      (res.body.data as { id: string }[]).map((c) => c.id).sort();

    const all = await t.browser.send('get', '/api/v1/organization/companies').expect(200);
    expect(ids(all)).toEqual([ma, fr].sort());

    const morocco = await userWithRole(
      t,
      ['organization.company:read', 'iam.user:read'],
      [{ type: 'COUNTRY', refCode: 'MA' }],
    );
    expect(
      ids(await morocco.browser.send('get', '/api/v1/organization/companies').expect(200)),
    ).toEqual([ma]);
    // iam.user:read n'est pas filtrable par pays : non accordé hors périmètre TENANT
    await morocco.browser.send('get', `${IAM}/users`).expect(403);

    const single = await userWithRole(
      t,
      ['organization.company:read'],
      [{ type: 'COMPANY', refId: fr }],
    );
    expect(
      ids(await single.browser.send('get', '/api/v1/organization/companies').expect(200)),
    ).toEqual([fr]);

    // Unité (ADR-053) : vaut pour SA société sur les lectures de l'organisation
    const unitId = uuidv7();
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.organizationalUnit.create({
        data: { id: unitId, tenantId: t.tenantId, companyId: ma, code: 'DRH' },
      }),
    );
    const unit = await userWithRole(
      t,
      ['organization.company:read'],
      [{ type: 'ORG_UNIT_TREE', refId: unitId }],
    );
    const own = await unit.browser.send('get', '/api/v1/organization/companies').expect(200);
    expect(ids(own)).toEqual([ma]);
    const detail = await t.browser.send('get', `${IAM}/users/${unit.userId}`).expect(200);
    expect(detail.body.assignments[0].scopes[0]).toMatchObject({
      type: 'ORG_UNIT_TREE',
      enforced: true,
    });

    // Équipe / soi-même : rien sur l'organisation (échec fermé)
    const team = await userWithRole(t, ['organization.company:read'], [{ type: 'MANAGED_DIRECT' }]);
    const none = await team.browser.send('get', '/api/v1/organization/companies').expect(200);
    expect(none.body.data).toEqual([]);
  });

  it('applique immédiatement un retrait de permission', async () => {
    const reader = await userWithRole(A, ['iam.user:read']);
    await reader.browser.send('get', `${IAM}/users`).expect(200);
    await A.browser
      .send('patch', `${IAM}/roles/${reader.role.id}`, { permissions: [] })
      .expect(200);
    await reader.browser.send('get', `${IAM}/users`).expect(403);
  });
});

describe('Politique de sécurité et audit', () => {
  it('modifie la politique dans les bornes autorisées', async () => {
    const before = await A.browser.send('get', `${IAM}/security-policy`).expect(200);
    expect(before.body).toMatchObject({ passwordMinLength: 12, requireMfaForPrivileged: true });
    const updated = await A.browser
      .send('put', `${IAM}/security-policy`, { passwordMinLength: 14, requireMfaForAll: true })
      .expect(200);
    expect(updated.body).toMatchObject({ passwordMinLength: 14, requireMfaForAll: true });
    await A.browser.send('put', `${IAM}/security-policy`, { passwordMinLength: 8 }).expect(400);
    await A.browser.send('put', `${IAM}/security-policy`, { unknownField: 1 }).expect(400);
    await A.browser
      .send('put', `${IAM}/security-policy`, { passwordMinLength: 12, requireMfaForAll: false })
      .expect(200);
  });

  it('journalise les actions et les filtre', async () => {
    const res = await A.browser.send('get', '/api/v1/audit/logs?action=role.&limit=5').expect(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const entry of res.body.data) {
      expect(entry.action.startsWith('role.')).toBe(true);
      expect(entry.actorEmail).toBe(A.admin.email);
    }
    const denied = await A.browser
      .send('get', '/api/v1/audit/logs?action=auth.login&outcome=SUCCESS')
      .expect(200);
    expect(denied.body.data.length).toBeGreaterThan(0);
  });
});

describe('Isolation inter-tenant (ISO-05)', () => {
  it('une session du tenant B ne lit ni ne modifie aucune donnée du tenant A', async () => {
    const victim = await inviteAndActivate(app, A.browser, A.slug, 'Victime');
    const role = await createRole(A.browser, ['iam.user:read']);
    const assignment = await assign(A.browser, victim.userId, role.id);
    const snapshot = await A.browser.send('get', `${IAM}/users/${victim.userId}`).expect(200);
    const roleBefore = await A.browser.send('get', `${IAM}/roles/${role.id}`).expect(200);

    const reads = [
      `${IAM}/users/${victim.userId}`,
      `${IAM}/users/${victim.userId}/assignments`,
      `${IAM}/roles/${role.id}`,
    ];
    for (const path of reads) {
      const res = await B.browser.send('get', path);
      expect(res.status, path).toBe(404);
    }

    const bRoles = await B.browser.send('get', `${IAM}/roles`).expect(200);
    const bRole = bRoles.body.find((r: { code: string }) => r.code === 'AUDITOR');
    const writes: [method: 'post' | 'patch' | 'delete' | 'put', path: string, body?: object][] = [
      ['patch', `${IAM}/users/${victim.userId}`, { displayName: 'Piraté' }],
      ['post', `${IAM}/users/${victim.userId}/deactivate`],
      ['post', `${IAM}/users/${victim.userId}/reactivate`],
      ['post', `${IAM}/users/${victim.userId}/unlock`],
      ['post', `${IAM}/users/${victim.userId}/reset-mfa`],
      ['post', `${IAM}/users/${victim.userId}/password-reset`],
      ['post', `${IAM}/users/${victim.userId}/temporary-password`, {}],
      ['post', `${IAM}/users/${victim.userId}/sessions/revoke`],
      ['post', `${IAM}/users/${victim.userId}/invitation`],
      ['delete', `${IAM}/users/${victim.userId}/invitation`],
      [
        'post',
        `${IAM}/users/${victim.userId}/assignments`,
        { roleId: bRole.id, validFrom: today(), scopes: [{ type: 'TENANT' }] },
      ],
      [
        'post',
        `${IAM}/users/${victim.userId}/assignments`,
        { roleId: role.id, validFrom: today(), scopes: [{ type: 'TENANT' }] },
      ],
      ['delete', `${IAM}/users/${victim.userId}/assignments/${assignment.id}`],
      ['patch', `${IAM}/roles/${role.id}`, { permissions: [] }],
      ['delete', `${IAM}/roles/${role.id}`],
      ['delete', `/api/v1/account/sessions/${victim.userId}`],
    ];
    for (const [method, path, body] of writes) {
      const res = await B.browser.send(method, path, body);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBeGreaterThanOrEqual(400);
    }

    // Les listes de B ne contiennent rien de A
    const bUsers = await B.browser.send('get', `${IAM}/users?limit=100`).expect(200);
    expect(bUsers.body.data.map((u: { id: string }) => u.id)).not.toContain(victim.userId);
    const companyOfA = await createCompany(A.tenantId, 'MA', 'MAD');
    const bCompanies = await B.browser
      .send('get', '/api/v1/organization/companies?limit=100')
      .expect(200);
    expect(bCompanies.body.data.map((c: { id: string }) => c.id)).not.toContain(companyOfA);
    const bAudit = await B.browser.send('get', '/api/v1/audit/logs?limit=100').expect(200);
    expect(bAudit.body.data.map((e: { entityId: string }) => e.entityId)).not.toContain(
      victim.userId,
    );

    // Données de A strictement inchangées
    const after = await A.browser.send('get', `${IAM}/users/${victim.userId}`).expect(200);
    expect(after.body).toEqual(snapshot.body);
    expect((await A.browser.send('get', `${IAM}/roles/${role.id}`).expect(200)).body).toEqual(
      roleBefore.body,
    );
    await tenantSignIn(new Browser(app), victim);
  });

  it('un jeton d’accès forgé pour un autre tenant est rejeté (signature)', async () => {
    const forged = new Browser(app);
    const [header, payload] = A.browser.jar.get('ghr_ta')!.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as Record<
      string,
      string
    >;
    const tampered = Buffer.from(JSON.stringify({ ...claims, tid: B.tenantId })).toString(
      'base64url',
    );
    forged.jar.set('ghr_ta', `${header}.${tampered}.${A.browser.jar.get('ghr_ta')!.split('.')[2]}`);
    await forged.send('get', '/api/v1/account/me').expect(401);
  });
});
