/**
 * Administration de la plateforme : clients, provisioning, cycle de vie, modules,
 * administrateurs clients, licences, paramètres, journal — chaîne HTTP complète.
 */
import 'reflect-metadata';
import { ErrorCode, type ProvisionResult } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext, type PrismaClient } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { sha256 } from '../src/core/security/crypto.js';
import {
  Browser,
  createPlatformAccount,
  enrollAndSignIn,
  platformDb,
  unique,
} from './platform-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let platform: PrismaClient;
let owner: PrismaClient;
let admin: Browser;

const P = '/api/v1/platform';
const today = new Date().toISOString().slice(0, 10);
const nextYear = `${new Date().getUTCFullYear() + 1}-12-31`;

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  platform = platformDb();
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  admin = new Browser(app);
  await enrollAndSignIn(admin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await Promise.all([platform.$disconnect(), owner.$disconnect()]);
});

async function createClient(name = unique('Client')) {
  const res = await admin
    .send('post', `${P}/clients`, { name, legalName: `${name} SA`, countryCode: 'MA' })
    .expect(201);
  return res.body as { id: string; name: string };
}

function provisionBody(clientId: string, overrides: Record<string, unknown> = {}) {
  const slug = unique('t').toLowerCase();
  return {
    clientId,
    slug,
    name: `Tenant ${slug}`,
    environment: 'PRODUCTION',
    modules: ['leave'],
    license: {
      plan: 'ENTERPRISE',
      startsOn: today,
      endsOn: nextYear,
      maxEmployees: 500,
      maxUsers: 3,
    },
    admin: { email: `admin@${slug}.test`, displayName: 'Admin Client' },
    ...overrides,
  };
}

async function provision(overrides: Record<string, unknown> = {}): Promise<ProvisionResult> {
  const client = await createClient();
  const res = await admin
    .send('post', `${P}/tenants`, provisionBody(client.id, overrides))
    .expect(201);
  return res.body as ProvisionResult;
}

describe('Clients', () => {
  it('crée, liste (pagination par curseur), consulte et modifie un client', async () => {
    const created = await createClient('Groupe Horizon');
    const second = await createClient();
    const page1 = await admin.send('get', `${P}/clients?limit=1`).expect(200);
    expect(page1.body.data).toHaveLength(1);
    expect(page1.body.data[0].id).toBe(second.id); // plus récent d'abord
    const page2 = await admin
      .send('get', `${P}/clients?limit=1&cursor=${page1.body.page.nextCursor}`)
      .expect(200);
    expect(page2.body.data[0].id).toBe(created.id);

    const search = await admin.send('get', `${P}/clients?q=horizon`).expect(200);
    expect(search.body.data.map((c: { id: string }) => c.id)).toContain(created.id);

    const updated = await admin
      .send('patch', `${P}/clients/${created.id}`, { billingEmail: 'billing@horizon.ma' })
      .expect(200);
    expect(updated.body.billingEmail).toBe('billing@horizon.ma');
  });

  it('refuse un pays inconnu et un champ non déclaré', async () => {
    await admin
      .send('post', `${P}/clients`, { name: 'X', legalName: 'X SA', countryCode: 'ZZ' })
      .expect(400);
    await admin
      .send('post', `${P}/clients`, {
        name: 'X',
        legalName: 'X SA',
        countryCode: 'MA',
        status: 'INACTIVE',
      })
      .expect(400);
  });

  it('refuse de désactiver un client qui a des tenants actifs', async () => {
    const result = await provision();
    const res = await admin
      .send('patch', `${P}/clients/${result.tenant.clientId}`, { status: 'INACTIVE' })
      .expect(422);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.INVALID_STATE_TRANSITION);
  });

  it('renvoie 404 pour un client inexistant', async () => {
    await admin.send('get', `${P}/clients/0195f2a0-0000-7000-8000-00000000abcd`).expect(404);
  });
});

describe('Provisioning d’un tenant', () => {
  it('crée en une transaction le tenant, sa licence, ses modules et son espace initial', async () => {
    const result = await provision();
    const tenantId = result.tenant.id;
    expect(result.tenant).toMatchObject({
      status: 'ACTIVE',
      defaultLocale: 'fr',
      defaultCurrency: 'MAD',
    });

    // Lien d'invitation : jeton dans le fragment, jamais stocké en clair
    const url = new URL(result.invitation.invitationUrl!);
    expect(url.pathname).toBe('/fr/activation');
    const token = new URLSearchParams(url.hash.slice(1)).get('token')!;
    expect(token.length).toBeGreaterThanOrEqual(40);

    const modules = await platform.tenantModule.findMany({ where: { tenantId } });
    expect(modules.map((m) => m.moduleCode)).toEqual(
      expect.arrayContaining(['core', 'iam', 'organization', 'employee', 'leave']),
    );
    expect(await platform.license.count({ where: { tenantId } })).toBe(1);

    // Données du tenant, lues sous SON contexte RLS
    const inside = await runInTenantContext(owner, { tenantId }, async (tx) => ({
      policy: await tx.securityPolicy.findUnique({ where: { tenantId } }),
      roles: await tx.role.findMany({ select: { code: true, isSystem: true } }),
      user: await tx.user.findFirst({
        select: { id: true, email: true, status: true, passwordHash: true },
      }),
      invitation: await tx.userInvitation.findFirst(),
      scopes: await tx.assignmentScope.findMany({ select: { scopeType: true } }),
      audit: await tx.auditLog.findMany({ select: { action: true, actorType: true } }),
      events: await tx.outboxEvent.findMany({ select: { eventType: true, payload: true } }),
    }));
    expect(inside.policy).toMatchObject({ passwordMinLength: 12, lockoutThreshold: 5 });
    expect(inside.roles).toHaveLength(10);
    expect(inside.roles.every((r) => r.isSystem)).toBe(true);
    expect(inside.user).toMatchObject({
      email: result.invitation.email,
      status: 'INVITED',
      passwordHash: null,
    });
    expect(Buffer.from(inside.invitation!.tokenHash).equals(sha256(token))).toBe(true);
    expect(inside.scopes).toEqual([{ scopeType: 'TENANT' }]);
    expect(inside.audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['tenant.provisioned', 'user.invited']),
    );
    expect(inside.events.map((e) => e.eventType).sort()).toEqual([
      'Tenant.Provisioned',
      'User.Invited',
    ]);
    expect(JSON.stringify(inside.events)).not.toContain(token); // le jeton ne transite pas par les événements

    // Aucune de ces données n'est visible depuis un autre tenant
    const leaked = await runInTenantContext(
      owner,
      { tenantId: '0195f2a0-0000-7000-8000-000000000001' },
      (tx) => tx.user.count({ where: { tenantId } }),
    );
    expect(leaked).toBe(0);

    const audit = await platform.platformAuditLog.findFirst({
      where: { action: 'tenant.provision', entityId: tenantId },
    });
    expect(audit?.outcome).toBe('SUCCESS');
  });

  it('refuse les dépendances de modules manquantes sans rien créer', async () => {
    const client = await createClient();
    const body = provisionBody(client.id, { modules: ['payroll'] });
    const res = await admin.send('post', `${P}/tenants`, body).expect(422);
    expect(JSON.parse(res.text)).toMatchObject({ code: ErrorCode.MODULE_DEPENDENCY_VIOLATION });
    expect(JSON.parse(res.text).detail).toContain('contract');
    expect(await platform.tenant.count({ where: { slug: body.slug } })).toBe(0);
  });

  it('refuse un identifiant de tenant déjà utilisé (409) sans laisser de données orphelines', async () => {
    const first = await provision();
    const client = await createClient();
    const licensesBefore = await platform.license.count();
    const res = await admin
      .send('post', `${P}/tenants`, provisionBody(client.id, { slug: first.tenant.slug }))
      .expect(409);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.SLUG_ALREADY_EXISTS);
    expect(await platform.license.count()).toBe(licensesBefore);
  });

  it('refuse un tenant pour un client inactif', async () => {
    const client = await createClient();
    await admin.send('patch', `${P}/clients/${client.id}`, { status: 'INACTIVE' }).expect(200);
    await admin.send('post', `${P}/tenants`, provisionBody(client.id)).expect(422);
  });
});

describe('Cycle de vie', () => {
  it('suspend (motif obligatoire), réactive puis archive ; un tenant archivé est figé', async () => {
    const { tenant } = await provision();
    await admin.send('post', `${P}/tenants/${tenant.id}/suspend`, {}).expect(400);
    const suspended = await admin
      .send('post', `${P}/tenants/${tenant.id}/suspend`, { reason: 'Impayé' })
      .expect(200);
    expect(suspended.body).toMatchObject({ status: 'SUSPENDED', suspensionReason: 'Impayé' });
    await admin.send('post', `${P}/tenants/${tenant.id}/suspend`, { reason: 'Encore' }).expect(422);

    const reactivated = await admin
      .send('post', `${P}/tenants/${tenant.id}/reactivate`)
      .expect(200);
    expect(reactivated.body).toMatchObject({ status: 'ACTIVE', suspensionReason: null });

    await admin.send('post', `${P}/tenants/${tenant.id}/archive`).expect(200);
    const res = await admin.send('post', `${P}/tenants/${tenant.id}/reactivate`).expect(422);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.INVALID_STATE_TRANSITION);
    await admin.send('patch', `${P}/tenants/${tenant.id}`, { name: 'Renamed' }).expect(422);
    await admin
      .send('post', `${P}/tenants/${tenant.id}/admins`, {
        email: 'late@x.test',
        displayName: 'Late',
      })
      .expect(422);

    const events = await runInTenantContext(owner, { tenantId: tenant.id }, (tx) =>
      tx.outboxEvent.findMany({ select: { eventType: true } }),
    );
    expect(events.map((e) => e.eventType)).toEqual(
      expect.arrayContaining(['Tenant.Suspended', 'Tenant.Reactivated', 'Tenant.Archived']),
    );
  });

  it('filtre la liste des tenants par statut', async () => {
    const { tenant } = await provision();
    await admin.send('post', `${P}/tenants/${tenant.id}/suspend`, { reason: 'Test' }).expect(200);
    const list = await admin.send('get', `${P}/tenants?status=SUSPENDED&limit=100`).expect(200);
    expect(list.body.data.map((t: { id: string }) => t.id)).toContain(tenant.id);
    expect(list.body.data.every((t: { status: string }) => t.status === 'SUSPENDED')).toBe(true);
  });
});

describe('Modules', () => {
  it('respecte les dépendances et protège les modules socle', async () => {
    const { tenant } = await provision();
    const base = `${P}/tenants/${tenant.id}/modules`;
    const core = await admin.send('put', `${base}/iam`, { enabled: false }).expect(422);
    expect(JSON.parse(core.text).code).toBe(ErrorCode.MODULE_DEPENDENCY_VIOLATION);
    await admin.send('put', `${base}/payroll`, { enabled: true }).expect(422);
    await admin.send('put', `${base}/time`, { enabled: true }).expect(200);
    const blocked = await admin.send('put', `${base}/leave`, { enabled: false }).expect(422);
    expect(JSON.parse(blocked.text).detail).toContain('time');
    await admin.send('put', `${base}/time`, { enabled: false }).expect(200);
    const list = await admin.send('put', `${base}/leave`, { enabled: false }).expect(200);
    expect(list.body.find((m: { code: string }) => m.code === 'leave').enabled).toBe(false);
    await admin.send('put', `${base}/unknown-module`, { enabled: true }).expect(404);
  });
});

describe('Administrateurs clients', () => {
  it('invite, réémet et révoque des invitations ; applique le quota de la licence', async () => {
    const { tenant, invitation } = await provision(); // maxUsers = 3
    const base = `${P}/tenants/${tenant.id}/admins`;

    const second = await admin
      .send('post', base, { email: 'second@client.test', displayName: 'Second' })
      .expect(201);
    await admin
      .send('post', base, { email: 'second@client.test', displayName: 'Doublon' })
      .expect(409);
    await admin
      .send('post', base, { email: 'third@client.test', displayName: 'Third' })
      .expect(201);
    const quota = await admin
      .send('post', base, { email: 'fourth@client.test', displayName: 'Fourth' })
      .expect(422);
    expect(JSON.parse(quota.text).code).toBe(ErrorCode.LICENSE_QUOTA_EXCEEDED);

    const reissued = await admin
      .send('post', `${base}/${invitation.userId}/invitation`)
      .expect(201);
    expect(reissued.body.invitationUrl).not.toBe(invitation.invitationUrl);

    await admin.send('post', `${base}/${second.body.userId}/revoke`).expect(204);
    const list = await admin.send('get', base).expect(200);
    const byEmail = Object.fromEntries(list.body.map((a: { email: string }) => [a.email, a]));
    expect(byEmail['second@client.test']).toMatchObject({
      status: 'DISABLED',
      invitation: { state: 'REVOKED' },
    });
    expect(byEmail[invitation.email]).toMatchObject({
      status: 'INVITED',
      invitation: { state: 'PENDING' },
    });

    // L'ancien lien de la première invitation est révoqué
    const invitations = await runInTenantContext(owner, { tenantId: tenant.id }, (tx) =>
      tx.userInvitation.findMany({
        where: { userId: invitation.userId },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(invitations).toHaveLength(2);
    expect(invitations[0]!.revokedAt).not.toBeNull();
    expect(invitations[1]!.revokedAt).toBeNull();

    // Un compte désactivé libère une place
    await admin
      .send('post', base, { email: 'fourth@client.test', displayName: 'Fourth' })
      .expect(201);
  });
});

describe('Licences', () => {
  it('ajoute, modifie et révoque une licence ; identifie la licence en cours', async () => {
    const { tenant } = await provision();
    const base = `${P}/tenants/${tenant.id}/licenses`;
    const initial = (await admin.send('get', base).expect(200)).body;
    expect(initial).toHaveLength(1);
    expect(initial[0].isCurrent).toBe(true);

    await admin
      .send('post', base, {
        plan: 'X',
        startsOn: '2030-01-01',
        endsOn: '2029-01-01',
        maxEmployees: 1,
        maxUsers: 1,
      })
      .expect(400);
    const future = await admin
      .send('post', base, {
        plan: 'RENEWAL',
        startsOn: '2030-01-01',
        endsOn: null,
        maxEmployees: 900,
        maxUsers: 900,
      })
      .expect(201);
    expect(future.body.isCurrent).toBe(false);

    const updated = await admin
      .send('patch', `${P}/licenses/${initial[0].id}`, { maxUsers: 50 })
      .expect(200);
    expect(updated.body.maxUsers).toBe(50);
    const revoked = await admin.send('post', `${P}/licenses/${initial[0].id}/revoke`).expect(200);
    expect(revoked.body).toMatchObject({ status: 'REVOKED', isCurrent: false });
    await admin.send('patch', `${P}/licenses/${initial[0].id}`, { maxUsers: 60 }).expect(422);

    // Sans licence en cours, aucune invitation n'est possible
    const res = await admin
      .send('post', `${P}/tenants/${tenant.id}/admins`, { email: 'n@x.test', displayName: 'N' })
      .expect(422);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.LICENSE_QUOTA_EXCEEDED);
  });
});

describe('Paramètres globaux', () => {
  it('valide chaque paramètre selon le registre et journalise le changement', async () => {
    const list = await admin.send('get', `${P}/settings`).expect(200);
    expect(list.body.map((s: { key: string }) => s.key)).toContain('invitations.ttlHours');

    await admin.send('put', `${P}/settings/invitations.ttlHours`, { value: 10_000 }).expect(400);
    await admin.send('put', `${P}/settings/unknown.key`, { value: 1 }).expect(404);
    const updated = await admin
      .send('put', `${P}/settings/invitations.ttlHours`, { value: 48 })
      .expect(200);
    expect(updated.body).toMatchObject({ value: 48, isDefault: false });

    // Effet réel : une nouvelle invitation expire dans 48 h
    const { invitation } = await provision();
    const hours = (new Date(invitation.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThan(48.1);

    const audit = await admin
      .send('get', `${P}/audit-logs?action=platform.setting.update&limit=5`)
      .expect(200);
    expect(audit.body.data[0]).toMatchObject({ entityId: 'invitations.ttlHours', afterData: 48 });
    await admin.send('put', `${P}/settings/invitations.ttlHours`, { value: 72 }).expect(200);
  });
});

describe('Journal et tableau de bord', () => {
  it('trace chaque action d’administration et alimente le tableau de bord avec des données réelles', async () => {
    const { tenant } = await provision();
    const audit = await admin.send('get', `${P}/audit-logs?tenantId=${tenant.id}`).expect(200);
    expect(audit.body.data.map((a: { action: string }) => a.action)).toContain('tenant.provision');
    expect(audit.body.data[0].actorEmail).toMatch(/@platform\.test$/);

    const dashboard = await admin.send('get', `${P}/dashboard`).expect(200);
    expect(dashboard.body.tenants.ACTIVE).toBeGreaterThanOrEqual(1);
    expect(dashboard.body.clients.total).toBeGreaterThanOrEqual(1);
    expect(dashboard.body.recentActivity.length).toBeGreaterThan(0);

    // Licence se terminant sous 30 jours → signalée
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const expiring = await provision({
      license: { plan: 'SHORT', startsOn: today, endsOn: soon, maxEmployees: 10, maxUsers: 5 },
    });
    const refreshed = await admin.send('get', `${P}/dashboard`).expect(200);
    expect(refreshed.body.expiringLicenses.map((l: { tenantId: string }) => l.tenantId)).toContain(
      expiring.tenant.id,
    );
  });
});
