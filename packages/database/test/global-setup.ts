/**
 * Prépare la base de TEST (ghr_test) avant les tests d'intégration :
 *  1. suppression des schémas applicatifs (rôle propriétaire)
 *  2. application de TOUTES les migrations versionnées (prisma migrate deploy)
 *  3. référentiels + 2 tenants de démonstration (atlas, beta)
 * La base de développement (ghr_dev) n'est jamais touchée.
 */
import pg from 'pg';
import { createPrismaClient } from '../src/client.js';
import { deployTestMigrations } from '../src/testing.js';
import { seedDemoData } from '../seeds/demo-data.js';
import { seedPermissions } from '../seeds/permissions.js';
import { seedReferenceData } from '../seeds/reference-data.js';
import { loadRootEnv, requireEnv } from './env.js';

export default async function setup(): Promise<void> {
  loadRootEnv();
  const migrationUrl = requireEnv('TEST_DATABASE_MIGRATION_URL');
  if (!/\/ghr_test(\?|$)/.test(migrationUrl)) {
    throw new Error('Refusing to reset a database that is not ghr_test');
  }

  const client = new pg.Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS platform CASCADE');
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }

  deployTestMigrations(migrationUrl);

  const prisma = createPrismaClient({
    connectionString: migrationUrl,
    applicationName: 'ghr-test-setup',
  });
  try {
    await seedReferenceData(prisma);
    await seedDemoData(prisma);
    await seedPermissions(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
