import pg from 'pg';
import { demoTenantId } from '../seeds/demo-data.js';
import { loadRootEnv, requireEnv } from './env.js';

loadRootEnv();

export const TENANT_A = demoTenantId('atlas');
export const TENANT_B = demoTenantId('beta');

export type Role = 'owner' | 'app' | 'worker' | 'platform';

const urls: Record<Role, string> = {
  owner: requireEnv('TEST_DATABASE_MIGRATION_URL'),
  app: requireEnv('TEST_DATABASE_URL'),
  worker: requireEnv('TEST_WORKER_DATABASE_URL'),
  platform: requireEnv('TEST_PLATFORM_DATABASE_URL'),
};

export function testDatabaseUrl(role: Role): string {
  return urls[role];
}

export function createPool(role: Role): pg.Pool {
  return new pg.Pool({ connectionString: urls[role], max: 4 });
}

/**
 * Exécute `fn` dans une transaction avec un contexte tenant, puis ANNULE la transaction
 * (les tests n'altèrent pas les données partagées).
 */
export async function inTenant<T>(
  pool: pg.Pool,
  tenantId: string | null,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (tenantId) {
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    }
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** Tables du schéma public portant une colonne tenant_id (calculé depuis le catalogue) */
export async function listTenantTables(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ relname: string }>(`
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname`);
  return rows.map((r) => r.relname);
}

/** Code d'erreur PostgreSQL d'une promesse rejetée */
export async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}
