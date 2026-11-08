/**
 * Intégrité du journal d'audit (ADR-046) : scellement par blocs chaînés (rôle ghr_worker),
 * vérification par l'API, détection des falsifications — y compris par le PROPRIÉTAIRE des
 * tables, seul capable de désactiver le trigger d'immutabilité.
 */
import 'reflect-metadata';
import { ErrorCode } from '@ghr/contracts';
import {
  createPrismaClient,
  runInTenantContext,
  sealTenantAudit,
  type PrismaClient,
} from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  createRole,
  assign,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let worker: PrismaClient;
let owner: PrismaClient;
const platform = platformDb();

const VERIFY = '/api/v1/audit/logs/verify';
/**
 * Scelle tout ce qui a été validé jusqu'ici (délai ramené à 0 au lieu de 5 min ; la coupure
 * reste l'horloge de la base) ; les écritures suivantes tombent dans le bloc suivant.
 */
const sealNow = async (tenantId: string) => {
  const seal = await sealTenantAudit(worker, tenantId, { delayMs: 0 });
  await new Promise((r) => setTimeout(r, 5));
  return seal;
};

beforeAll(async () => {
  app = await createApp(testConfig());
  await app.init();
  worker = createPrismaClient({
    connectionString: process.env['TEST_WORKER_DATABASE_URL'] ?? '',
    poolMax: 2,
  });
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await Promise.all([worker.$disconnect(), owner.$disconnect(), platform.$disconnect()]);
});

type OwnerTx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/** Triggers d'immutabilité : requêtes figées (aucun SQL construit dynamiquement) */
const IMMUTABILITY = {
  audit_logs: {
    off: (tx: OwnerTx) =>
      tx.$executeRaw`ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_immutable`,
    on: (tx: OwnerTx) =>
      tx.$executeRaw`ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_immutable`,
  },
  audit_seals: {
    off: (tx: OwnerTx) =>
      tx.$executeRaw`ALTER TABLE public.audit_seals DISABLE TRIGGER trg_audit_seals_immutable`,
    on: (tx: OwnerTx) =>
      tx.$executeRaw`ALTER TABLE public.audit_seals ENABLE TRIGGER trg_audit_seals_immutable`,
  },
};

/** Falsification « hors application » : trigger désactivé par le propriétaire, sous RLS */
async function asOwner(
  tenantId: string,
  table: keyof typeof IMMUTABILITY,
  tamper: (tx: OwnerTx) => Promise<unknown>,
) {
  await owner.$transaction(async (tx) => {
    await IMMUTABILITY[table].off(tx);
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    await tamper(tx);
    await IMMUTABILITY[table].on(tx);
  });
}
describe('Scellement et vérification', () => {
  it('ne scelle que les lignes assez anciennes, puis chaîne les blocs successifs', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    expect(await sealTenantAudit(worker, t.tenantId)).toBeNull(); // lignes trop récentes

    const first = await sealNow(t.tenantId);
    expect(first).toMatchObject({ seq: 1 });
    expect(first!.rowCount).toBeGreaterThan(3); // provisioning (éditeur) + activation + connexion

    const ok = await t.browser.send('post', VERIFY).expect(200);
    expect(ok.body).toMatchObject({ status: 'VERIFIED', seals: 1, issues: [], legacyRows: 0 });
    expect(ok.body.sealedRows).toBe(first!.rowCount);
    expect(ok.body.pendingRows).toBe(0);

    // De nouvelles actions (dont la vérification elle-même) entrent dans le bloc suivant
    await inviteAndActivate(app, t.browser, t.slug);
    const second = await sealNow(t.tenantId);
    expect(second).toMatchObject({ seq: 2 });
    const again = await t.browser.send('post', VERIFY).expect(200);
    expect(again.body).toMatchObject({ status: 'VERIFIED', seals: 2, issues: [] });
  });

  it('détecte une ligne modifiée, une ligne supprimée et un sceau retiré', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    await createRole(t.browser, []);
    await sealNow(t.tenantId);
    await t.browser.send('post', VERIFY).expect(200);
    await sealNow(t.tenantId);

    // Lecture sous RLS (même le propriétaire) : transaction contextualisée
    const logs = await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.auditLog.findMany({
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        select: { id: true, action: true },
      }),
    );
    const target = logs.find((r) => r.action === 'role.created')!.id;
    const victim = logs.find((r) => r.action === 'auth.login')!.id;
    // 1. Modification du contenu d'une ligne (son empreinte stockée est conservée)
    await asOwner(
      t.tenantId,
      'audit_logs',
      (tx) =>
        tx.$executeRaw`UPDATE audit_logs SET action = 'role.viewed' WHERE id = ${target}::uuid`,
    );
    const tampered = await t.browser.send('post', VERIFY).expect(200);
    expect(tampered.body.status).toBe('BROKEN');
    expect(tampered.body.issues).toContainEqual({ type: 'ROW_TAMPERED', rowId: target });

    // 2. Suppression d'une ligne d'une période scellée
    await asOwner(
      t.tenantId,
      'audit_logs',
      (tx) => tx.$executeRaw`DELETE FROM audit_logs WHERE id = ${victim}::uuid`,
    );
    const deleted = await t.browser.send('post', VERIFY).expect(200);
    expect(deleted.body.issues).toContainEqual(
      expect.objectContaining({ type: 'BLOCK_MISMATCH', seq: 1 }),
    );

    // 3. Retrait du premier sceau : la chaîne est rompue
    await asOwner(
      t.tenantId,
      'audit_seals',
      (tx) => tx.$executeRaw`DELETE FROM audit_seals WHERE seq = 1`,
    );
    const unchained = await t.browser.send('post', VERIFY).expect(200);
    expect(unchained.body.issues).toContainEqual({ type: 'CHAIN_BROKEN', seq: 2 });
  });

  it('réserve la vérification aux détenteurs de la permission d’audit', async () => {
    const t = await tenantWithAdmin(app, superadmin);
    const user = await inviteAndActivate(app, t.browser, t.slug);
    const role = await createRole(t.browser, ['iam.user:read']);
    await assign(t.browser, user.userId, role.id);
    const session = new Browser(app);
    await tenantSignIn(session, user);
    const res = await session.send('post', VERIFY).expect(403);
    expect(JSON.parse(res.text).code).toBe(ErrorCode.FORBIDDEN);
  });
});
