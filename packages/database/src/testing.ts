/**
 * Utilitaires RÉSERVÉS AUX TESTS (export `@ghr/database/testing`).
 */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const PACKAGE_DIR = resolve(import.meta.dirname, '..');

function assertTestDatabase(url: string | undefined): asserts url is string {
  if (!url || !/\/ghr_test(\?|$)/.test(url)) {
    throw new Error(
      'TEST_DATABASE_MIGRATION_URL must target the ghr_test database (run infra/scripts/db-setup first)',
    );
  }
}

/** Applique les migrations manquantes sur la base de test (idempotent, rôle propriétaire) */
export function deployTestMigrations(
  migrationUrl = process.env['TEST_DATABASE_MIGRATION_URL'],
): void {
  assertTestDatabase(migrationUrl);
  const require = createRequire(resolve(PACKAGE_DIR, 'package.json'));
  const prismaCli = resolve(require.resolve('prisma/package.json'), '..', 'build', 'index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: PACKAGE_DIR,
    env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl },
    stdio: 'pipe',
  });
}

/**
 * Base de test prête : migrations + référentiels + catalogue de permissions (sans données
 * de démonstration ni resynchronisation des rôles de chaque tenant, pour rester rapide).
 */
export function prepareTestDatabase(
  migrationUrl = process.env['TEST_DATABASE_MIGRATION_URL'],
): void {
  deployTestMigrations(migrationUrl);
  execFileSync(process.execPath, ['--import', 'tsx', 'seeds/seed.ts'], {
    cwd: PACKAGE_DIR,
    env: {
      ...process.env,
      DATABASE_MIGRATION_URL: migrationUrl,
      SEED_DEMO: 'false',
      SEED_SYNC_TENANT_ROLES: 'false',
    },
    stdio: 'pipe',
  });
}
