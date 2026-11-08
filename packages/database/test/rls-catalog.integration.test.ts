/**
 * Méta-tests sur le catalogue PostgreSQL — docs/04-architecture-multi-tenant.md §8
 * Ils échouent dès qu'une migration future oublie la RLS ou une FK composite.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listExpectedMigrations } from '../src/migrations.js';
import { createPool, listTenantTables } from './helpers.js';

let owner: pg.Pool;

beforeAll(() => {
  owner = createPool('owner');
});

afterAll(async () => {
  await owner.end();
});

describe('ISO-01 — toute table tenant est protégée par une RLS forcée', () => {
  it('trouve les tables tenant attendues', async () => {
    const tables = await listTenantTables(owner);
    expect(tables).toEqual(
      expect.arrayContaining([
        'users',
        'roles',
        'companies',
        'org_unit_versions',
        'audit_logs',
        'outbox_events',
        // Phase 4 — authentification des utilisateurs clients
        'user_sessions',
        'user_refresh_tokens',
        'user_auth_challenges',
        'user_recovery_codes',
        'password_history',
        // Scellement du journal d'audit (ADR-046)
        'audit_seals',
        // Workflows (ADR-049)
        'workflow_definitions',
        'workflow_versions',
        'workflow_instances',
        'workflow_tasks',
        'workflow_events',
        // Cycle de vie de l'emploi et délégations (ADR-054)
        'employee_contracts',
        'contract_amendments',
        'employee_movements',
        'employee_terminations',
        'offboarding_tasks',
        'delegations',
        // Documents RH (ADR-055)
        'files',
        'document_types',
        'employee_documents',
        // Imports (ADR-056)
        'import_jobs',
        'import_rows',
        // Congés (ADR-057)
        'leave_types',
        'leave_balances',
        'leave_ledger_entries',
        'leave_requests',
        'leave_request_days',
        'holidays',
      ]),
    );
  });

  it('active ET force la RLS avec une politique tenant_isolation sur chaque table tenant', async () => {
    const { rows } = await owner.query<{
      relname: string;
      rls: boolean;
      forced: boolean;
      has_policy: boolean;
    }>(`
      SELECT c.relname,
             c.relrowsecurity      AS rls,
             c.relforcerowsecurity AS forced,
             EXISTS (SELECT 1 FROM pg_policies p
                     WHERE p.schemaname = 'public' AND p.tablename = c.relname
                       AND p.policyname = 'tenant_isolation') AS has_policy
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);

    const nonCompliant = rows
      .filter((r) => !r.rls || !r.forced || !r.has_policy)
      .map((r) => r.relname);
    expect(nonCompliant).toEqual([]);
  });

  it("n'expose aucune table public sans tenant_id hormis la table technique Prisma", async () => {
    const { rows } = await owner.query<{ relname: string }>(`
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                        WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)`);
    expect(rows.map((r) => r.relname)).toEqual(['_prisma_migrations']);
  });
});

describe('ISO-02 — les FK entre tables tenant sont composites (tenant_id, …)', () => {
  it('inclut tenant_id → tenant_id dans chaque clé étrangère entre tables tenant', async () => {
    const { rows } = await owner.query<{ conname: string; compliant: boolean }>(`
      WITH tenant_tables AS (
        SELECT c.oid, a.attnum AS tenant_attnum
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
        WHERE n.nspname = 'public'
      )
      SELECT con.conname,
             EXISTS (
               SELECT 1 FROM unnest(con.conkey, con.confkey) AS k(src, dst)
               WHERE k.src = src.tenant_attnum AND k.dst = dst.tenant_attnum
             ) AS compliant
      FROM pg_constraint con
      JOIN tenant_tables src ON src.oid = con.conrelid
      JOIN tenant_tables dst ON dst.oid = con.confrelid
      WHERE con.contype = 'f'`);

    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.compliant).map((r) => r.conname)).toEqual([]);
  });
});

describe('Rôles PostgreSQL — moindre privilège', () => {
  it('les rôles applicatifs ne sont ni superutilisateurs ni BYPASSRLS', async () => {
    const { rows } = await owner.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles
       WHERE rolname IN ('ghr_owner', 'ghr_app', 'ghr_worker', 'ghr_platform') ORDER BY rolname`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r.rolsuper, r.rolname).toBe(false);
      expect(r.rolbypassrls, r.rolname).toBe(false);
    }
  });

  it('ghr_backup contourne la RLS pour sauvegarder mais ne peut rien modifier', async () => {
    const { rows } = await owner.query<{ bypass: boolean; can_write: boolean; can_read: boolean }>(`
      SELECT (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'ghr_backup') AS bypass,
             has_table_privilege('ghr_backup', 'public.companies', 'INSERT,UPDATE,DELETE,TRUNCATE') AS can_write,
             has_table_privilege('ghr_backup', 'public.companies', 'SELECT') AS can_read`);
    expect(rows[0]).toEqual({ bypass: true, can_write: false, can_read: true });
  });

  it("ghr_app n'a que la lecture sur le schéma platform et aucun accès à _prisma_migrations", async () => {
    const { rows } = await owner.query<{
      tenants_write: boolean;
      migrations_read: boolean;
      public_create: boolean;
    }>(`
      SELECT has_table_privilege('ghr_app', 'platform.tenants', 'INSERT,UPDATE,DELETE') AS tenants_write,
             has_table_privilege('ghr_app', 'public._prisma_migrations', 'SELECT')      AS migrations_read,
             has_schema_privilege('ghr_app', 'public', 'CREATE')                       AS public_create`);
    expect(rows[0]).toEqual({ tenants_write: false, migrations_read: false, public_create: false });
  });

  it('ghr_app lit la version du schéma via ghr_schema_version() uniquement', async () => {
    const app = createPool('app');
    try {
      const { rows } = await app.query<{ latest_migration: string; applied_count: number }>(
        'SELECT * FROM public.ghr_schema_version()',
      );
      const expected = listExpectedMigrations();
      expect(rows[0]).toEqual({
        latest_migration: expected.at(-1),
        applied_count: expected.length,
      });
    } finally {
      await app.end();
    }
  });

  it('le journal d’audit est en ajout seul pour les rôles applicatifs', async () => {
    const { rows } = await owner.query<{ role: string; can_insert: boolean; can_modify: boolean }>(`
      SELECT r AS role,
             has_table_privilege(r, 'public.audit_logs', 'INSERT') AS can_insert,
             has_table_privilege(r, 'public.audit_logs', 'UPDATE,DELETE,TRUNCATE') AS can_modify
      FROM unnest(ARRAY['ghr_app', 'ghr_worker']) AS r`);
    expect(rows).toEqual([
      { role: 'ghr_app', can_insert: true, can_modify: false },
      { role: 'ghr_worker', can_insert: true, can_modify: false },
    ]);
  });
});
