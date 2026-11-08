/**
 * Point d'entrée des seeds : `pnpm db:seed`
 * Exécuté avec le rôle propriétaire (DATABASE_MIGRATION_URL).
 * Variables : SEED_DEMO=false pour n'insérer que les référentiels.
 */
import { createPrismaClient } from '../src/client.js';
import { seedDemoData } from './demo-data.js';
import { seedPermissions, syncPermissionCatalog } from './permissions.js';
import { seedReferenceData } from './reference-data.js';

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_MIGRATION_URL'];
  if (!connectionString) {
    throw new Error('DATABASE_MIGRATION_URL is not defined (see .env.example)');
  }
  const prisma = createPrismaClient({ connectionString, applicationName: 'ghr-seed' });
  try {
    await seedReferenceData(prisma);
    console.log('✔ Référentiels : langues, devises, pays, modules');
    if (process.env['SEED_DEMO'] !== 'false') {
      await seedDemoData(prisma);
      console.log('✔ Données de démonstration : tenants « atlas » et « beta »');
    }
    // Après les tenants : catalogue de permissions + rôles système de chaque tenant
    if (process.env['SEED_SYNC_TENANT_ROLES'] === 'false') {
      await syncPermissionCatalog(prisma);
      console.log('✔ Catalogue de permissions synchronisé');
    } else {
      await seedPermissions(prisma);
      console.log('✔ Catalogue de permissions et rôles système synchronisés');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('✖ Seed failed:', error);
  process.exitCode = 1;
});
