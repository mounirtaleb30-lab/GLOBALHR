/**
 * Isolation inter-tenant au niveau base — docs/04-architecture-multi-tenant.md §8 (ISO-03, ISO-04)
 * A = « atlas », B = « beta » (tenants de démonstration créés par le global setup).
 */
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/client.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { InvalidTenantContextError, runInTenantContext } from '../src/tenant-context.js';
import {
  TENANT_A,
  TENANT_B,
  createPool,
  inTenant,
  listTenantTables,
  pgErrorCode,
  testDatabaseUrl,
} from './helpers.js';

let app: pg.Pool;
let worker: pg.Pool;
let tenantTables: string[];

beforeAll(async () => {
  app = createPool('app');
  worker = createPool('worker');
  tenantTables = await listTenantTables(app);
});

afterAll(async () => {
  await Promise.all([app.end(), worker.end()]);
});

describe('ISO-03 — sans contexte tenant, aucune ligne n’est visible (échec fermé)', () => {
  it('renvoie 0 ligne sur chaque table tenant', async () => {
    for (const table of tenantTables) {
      const count = await inTenant(app, null, async (c) => {
        const { rows } = await c.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM public."${table}"`,
        );
        return Number(rows[0]?.n);
      });
      expect(count, table).toBe(0);
    }
  });

  it('refuse toute insertion sans contexte', async () => {
    const code = await inTenant(app, null, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO org_unit_types (id, tenant_id, code, labels, rank, updated_at)
                           VALUES ($1, $2, 'X', '{"fr":"X"}', 9, now())`,
          [uuidv7(), TENANT_A],
        ),
      ),
    );
    expect(code).toBe('42501');
  });
});

describe('ISO-04 — le tenant B ne voit ni ne modifie les données du tenant A', () => {
  it('chaque tenant ne voit que ses propres lignes', async () => {
    for (const table of tenantTables) {
      const foreign = await inTenant(app, TENANT_B, async (c) => {
        const { rows } = await c.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM public."${table}" WHERE tenant_id <> $1`,
          [TENANT_B],
        );
        return Number(rows[0]?.n);
      });
      expect(foreign, table).toBe(0);
    }
    const companiesA = await inTenant(
      app,
      TENANT_A,
      async (c) => (await c.query('SELECT code FROM companies')).rowCount,
    );
    const companiesB = await inTenant(
      app,
      TENANT_B,
      async (c) => (await c.query('SELECT code FROM companies')).rowCount,
    );
    expect(companiesA).toBe(3);
    expect(companiesB).toBe(1);
  });

  it('un identifiant du tenant A ne permet ni lecture, ni modification, ni suppression depuis B', async () => {
    const companyA = await inTenant(
      app,
      TENANT_A,
      async (c) =>
        (await c.query<{ id: string }>(`SELECT id FROM companies WHERE code = 'ATLAS-MA'`)).rows[0]
          ?.id,
    );
    expect(companyA).toBeDefined();

    await inTenant(app, TENANT_B, async (c) => {
      expect((await c.query('SELECT 1 FROM companies WHERE id = $1', [companyA])).rowCount).toBe(0);
      expect(
        (await c.query(`UPDATE companies SET legal_name = 'pwned' WHERE id = $1`, [companyA]))
          .rowCount,
      ).toBe(0);
      expect((await c.query('DELETE FROM companies WHERE id = $1', [companyA])).rowCount).toBe(0);
    });

    const legalName = await inTenant(
      app,
      TENANT_A,
      async (c) =>
        (
          await c.query<{ legal_name: string }>('SELECT legal_name FROM companies WHERE id = $1', [
            companyA,
          ])
        ).rows[0]?.legal_name,
    );
    expect(legalName).toBe('Atlas Maroc SA');
  });

  it('refuse d’insérer ou de déplacer une ligne vers un autre tenant (WITH CHECK)', async () => {
    const insertCode = await inTenant(app, TENANT_B, (c) =>
      pgErrorCode(
        c.query(
          `INSERT INTO org_unit_types (id, tenant_id, code, labels, rank, updated_at)
                           VALUES ($1, $2, 'INTRUS', '{"fr":"Intrus"}', 9, now())`,
          [uuidv7(), TENANT_A],
        ),
      ),
    );
    expect(insertCode).toBe('42501');

    const moveCode = await inTenant(app, TENANT_B, (c) =>
      pgErrorCode(c.query(`UPDATE org_unit_types SET tenant_id = $1`, [TENANT_A])),
    );
    expect(moveCode).toBe('42501');
  });
});

describe('runInTenantContext (client Prisma)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createPrismaClient({ connectionString: testDatabaseUrl('app'), poolMax: 2 });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('applique le contexte du tenant à toutes les requêtes de la transaction', async () => {
    const codes = await runInTenantContext(prisma, { tenantId: TENANT_B }, (tx) =>
      tx.company.findMany({ select: { code: true } }),
    );
    expect(codes).toEqual([{ code: 'BETA-MA' }]);
  });

  it('ne laisse pas fuiter le contexte hors de la transaction (set_config local)', async () => {
    await runInTenantContext(prisma, { tenantId: TENANT_A }, (tx) => tx.company.count());
    // Requête suivante hors contexte, potentiellement sur la même connexion du pool
    expect(await prisma.company.count()).toBe(0);
  });

  it('rejette un tenantId qui n’est pas un UUID (aucune requête émise)', async () => {
    await expect(
      runInTenantContext(prisma, { tenantId: "x' OR '1'='1" }, (tx) => tx.company.count()),
    ).rejects.toBeInstanceOf(InvalidTenantContextError);
  });
});

describe('Relais outbox — politique dédiée au rôle ghr_worker', () => {
  it('le worker voit les événements de tous les tenants, l’application seulement les siens', async () => {
    // Événement écrit et VALIDÉ par l'application dans le contexte du tenant A
    const client = await app.connect();
    const eventId = uuidv7();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_A]);
      await client.query(
        `INSERT INTO outbox_events (id, tenant_id, aggregate_type, aggregate_id, event_type, payload)
         VALUES ($1, $2, 'test', $3, 'TestEvent', '{}')`,
        [eventId, TENANT_A, uuidv7()],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    const seenByWorker = (
      await worker.query('SELECT 1 FROM outbox_events WHERE id = $1', [eventId])
    ).rowCount;
    const seenByAppAsB = await inTenant(
      app,
      TENANT_B,
      async (c) => (await c.query('SELECT 1 FROM outbox_events WHERE id = $1', [eventId])).rowCount,
    );
    expect(seenByWorker).toBe(1);
    expect(seenByAppAsB).toBe(0);

    // Le worker peut marquer l'événement publié, mais pas le réattribuer à un autre tenant
    expect(
      (await worker.query('UPDATE outbox_events SET published_at = now() WHERE id = $1', [eventId]))
        .rowCount,
    ).toBe(1);
    expect(
      await pgErrorCode(
        worker.query('UPDATE outbox_events SET tenant_id = $1 WHERE id = $2', [TENANT_B, eventId]),
      ),
    ).toBe('42501');
    // … et ne voit aucune autre table tenant sans contexte
    expect((await worker.query('SELECT 1 FROM companies')).rowCount).toBe(0);
  });
});
