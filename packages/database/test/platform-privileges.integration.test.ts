/**
 * Cloisonnement entre l'espace SuperAdmin (ghr_platform) et l'application (ghr_app),
 * vérifié directement dans PostgreSQL — indépendamment de tout code applicatif.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TENANT_A, createPool, inTenant, pgErrorCode } from './helpers.js';

let platform: pg.Pool;
let app: pg.Pool;
let owner: pg.Pool;

beforeAll(() => {
  platform = createPool('platform');
  app = createPool('app');
  owner = createPool('owner');
});

afterAll(async () => {
  await Promise.all([platform.end(), app.end(), owner.end()]);
});

const HR_TABLES = [
  'companies',
  'establishments',
  'organizational_units',
  'org_unit_versions',
  'cost_centers',
  'org_unit_types',
  'jobs',
  // Dossier collaborateur (ADR-053) et clés de données
  'employees',
  'employee_personal_information',
  'employee_identity_documents',
  'employments',
  'employee_assignments',
  'employee_number_sequences',
  'tenant_data_keys',
  // Cycle de vie de l'emploi (ADR-054)
  'contract_types',
  'employee_contracts',
  'contract_amendments',
  'employee_movements',
  'termination_reasons',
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
  'work_schedules',
  'holiday_calendars',
  'holidays',
  'leave_types',
  'leave_balances',
  'leave_ledger_entries',
  'leave_requests',
  'leave_request_days',
];

describe('ghr_platform (SuperAdmin) n’a accès à AUCUNE donnée RH', () => {
  it.each(HR_TABLES)('lecture de %s refusée (42501)', async (table) => {
    const code = await inTenant(platform, TENANT_A, (c) =>
      pgErrorCode(c.query(`SELECT 1 FROM public."${table}" LIMIT 1`)),
    );
    expect(code).toBe('42501');
  });

  it('ne peut pas lire les empreintes de mots de passe des utilisateurs tenant', async () => {
    const code = await inTenant(platform, TENANT_A, (c) =>
      pgErrorCode(c.query('SELECT password_hash FROM public.users LIMIT 1')),
    );
    expect(code).toBe('42501');
    const allowed = await inTenant(
      platform,
      TENANT_A,
      async (c) => (await c.query('SELECT id, email, status FROM public.users LIMIT 1')).rowCount,
    );
    expect(allowed).toBeGreaterThanOrEqual(0);
  });

  it.each([
    'SELECT mfa_secret_enc FROM public.users LIMIT 1',
    'SELECT 1 FROM public.user_sessions LIMIT 1',
    'SELECT 1 FROM public.user_refresh_tokens LIMIT 1',
    'SELECT 1 FROM public.user_auth_challenges LIMIT 1',
    'SELECT 1 FROM public.user_recovery_codes LIMIT 1',
    'SELECT 1 FROM public.password_history LIMIT 1',
  ])('ne lit aucun secret d’authentification des utilisateurs tenant : %s', async (sql) => {
    const code = await inTenant(platform, TENANT_A, (c) => pgErrorCode(c.query(sql)));
    expect(code).toBe('42501');
  });

  it('ne peut pas définir le mot de passe ni lever un verrouillage d’un utilisateur tenant', async () => {
    const code = await inTenant(platform, TENANT_A, (c) =>
      pgErrorCode(c.query(`UPDATE public.users SET password_hash = 'x', locked_until = NULL`)),
    );
    expect(code).toBe('42501');
  });

  it('reste soumis à la RLS sur les tables d’identité (sans contexte : aucune ligne)', async () => {
    const { rowCount } = await platform.query('SELECT id FROM public.users');
    expect(rowCount).toBe(0);
  });

  it('ne peut ni modifier ni supprimer le journal d’audit des tenants', async () => {
    const code = await inTenant(platform, TENANT_A, (c) =>
      pgErrorCode(c.query(`DELETE FROM public.audit_logs`)),
    );
    expect(code).toBe('42501');
  });
});

describe('ghr_app (application tenant) n’a accès à AUCUNE donnée d’administration', () => {
  it.each([
    'platform_users',
    'platform_sessions',
    'platform_refresh_tokens',
    'platform_recovery_codes',
    'platform_audit_logs',
    'platform_settings',
    'clients',
  ])('lecture de platform.%s refusée', async (table) => {
    expect(await pgErrorCode(app.query(`SELECT 1 FROM platform."${table}" LIMIT 1`))).toBe('42501');
  });

  it('conserve la lecture des référentiels et du statut des tenants', async () => {
    expect((await app.query('SELECT 1 FROM platform.tenants LIMIT 1')).rowCount).toBe(1);
    expect((await app.query('SELECT 1 FROM platform.countries LIMIT 1')).rowCount).toBe(1);
  });
});

describe('Journal d’administration de la plateforme', () => {
  it('est en ajout seul, y compris pour le propriétaire des tables', async () => {
    const id = uuidv7();
    await platform.query(
      `INSERT INTO platform.platform_audit_logs (id, action, outcome, row_hash) VALUES ($1, 'test.append', 'SUCCESS', $2)`,
      [id, createHash('sha256').update(id).digest()],
    );
    expect(
      await pgErrorCode(
        platform.query(`UPDATE platform.platform_audit_logs SET action = 'x' WHERE id = $1`, [id]),
      ),
    ).toBe('42501');
    expect(
      await pgErrorCode(
        platform.query(`DELETE FROM platform.platform_audit_logs WHERE id = $1`, [id]),
      ),
    ).toBe('42501');
    expect(
      await pgErrorCode(
        owner.query(`DELETE FROM platform.platform_audit_logs WHERE id = $1`, [id]),
      ),
    ).toBe('42501');
  });
});
