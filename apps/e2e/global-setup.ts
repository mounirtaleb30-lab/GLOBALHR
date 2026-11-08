/**
 * Préparation E2E : base de test migrée, référentiels présents, compte SuperAdmin créé
 * avec le CLI réel (`platform-user create`) — le CLI est ainsi testé de bout en bout.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { startFakeClamd, startFakeS3 } from '@ghr/server-kit/testing';
import { E2E_CLAMD_PORT, E2E_S3_PORT, ROOT, rootEnv } from './env.js';

export const ACCOUNT_FILE = resolve(import.meta.dirname, '.auth', 'account.json');

/** Crée un compte SuperAdmin via le CLI ; renvoie le mot de passe temporaire affiché */
export function createPlatformAccount(
  email: string,
  name: string,
): { email: string; password: string } {
  const env = rootEnv();
  const output = execFileSync(
    process.execPath,
    ['apps/api/dist/cli/platform-user.js', 'create', '--email', email, '--name', name],
    {
      cwd: ROOT,
      env: { ...process.env, PLATFORM_DATABASE_URL: env['TEST_PLATFORM_DATABASE_URL']! },
      encoding: 'utf8',
    },
  );
  const password = /Mot de passe temporaire[^:]*:\s*(\S+)/.exec(output)?.[1];
  if (!password)
    throw new Error(`Unable to read the temporary password from the CLI output:\n${output}`);
  return { email, password };
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  // Stockage S3 et antivirus de test (mêmes protocoles que MinIO / clamd) — ADR-055
  const [s3, clamd] = await Promise.all([startFakeS3(E2E_S3_PORT), startFakeClamd(E2E_CLAMD_PORT)]);
  const env = rootEnv();
  const migrationUrl = env['TEST_DATABASE_MIGRATION_URL']!;

  // Migrations + référentiels (sans données de démonstration)
  const prismaCli = resolve(ROOT, 'packages/database/node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: resolve(ROOT, 'packages/database'),
    env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl },
    stdio: 'pipe',
  });
  execFileSync(process.execPath, ['--import', 'tsx', 'seeds/seed.ts'], {
    cwd: resolve(ROOT, 'packages/database'),
    env: { ...process.env, DATABASE_MIGRATION_URL: migrationUrl, SEED_DEMO: 'false' },
    encoding: 'utf8',
  });

  // Compte SuperAdmin de test via le CLI (mot de passe temporaire affiché une seule fois)
  const account = createPlatformAccount(`e2e-${Date.now()}@platform.test`, 'E2E SuperAdmin');
  mkdirSync(resolve(ACCOUNT_FILE, '..'), { recursive: true });
  writeFileSync(ACCOUNT_FILE, JSON.stringify(account), 'utf8');

  return async () => {
    await Promise.all([s3.close(), clamd.close()]);
  };
}
