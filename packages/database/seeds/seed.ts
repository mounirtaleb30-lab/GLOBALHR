/**
 * Point d'entrée des seeds : `pnpm db:seed`
 * Exécuté avec le rôle propriétaire (DATABASE_MIGRATION_URL).
 * Variables : SEED_DEMO=false (ou l'option `--no-demo`) pour n'insérer que les référentiels.
 *
 * `pnpm db:sync` (lancé à chaque `pnpm dev`) appelle ce script avec `--no-demo --if-changed` :
 * - sans les données de démonstration, qui réimposent l'état des tenants « atlas » et « beta »
 *   (statut, modules, licence) et annuleraient en silence les réglages faits dans l'espace
 *   SuperAdmin. Les référentiels, le catalogue de permissions et les rôles système appartiennent
 *   au produit (non modifiables par l'interface) : leur synchronisation est sans perte ;
 * - seulement si le catalogue ou la liste des tenants a changé (empreinte enregistrée dans la
 *   base, voir catalog-fingerprint.ts). `pnpm db:seed` synchronise toujours tout.
 */
import { loadWorkspaceEnv } from '@ghr/server-kit';
import { createPrismaClient } from '../src/client.js';
import {
  currentCatalogFingerprint,
  storeCatalogFingerprint,
  storedCatalogFingerprint,
} from './catalog-fingerprint.js';
import { runDataMigrations } from './data-migrations.js';
import { seedDemoData } from './demo-data.js';
import { seedPermissions, syncPermissionCatalog } from './permissions.js';
import { seedReferenceData } from './reference-data.js';

async function main(): Promise<void> {
  // .env et coffre de secrets local (ADR-080), sans écraser l'environnement
  loadWorkspaceEnv(import.meta.dirname);
  const connectionString = process.env['DATABASE_MIGRATION_URL'];
  if (!connectionString) {
    throw new Error('DATABASE_MIGRATION_URL is not defined (see .env.example)');
  }
  const demo = process.env['SEED_DEMO'] !== 'false' && !process.argv.includes('--no-demo');
  const syncRoles = process.env['SEED_SYNC_TENANT_ROLES'] !== 'false';
  const prisma = createPrismaClient({ connectionString, applicationName: 'ghr-seed' });
  try {
    const upToDate =
      process.argv.includes('--if-changed') &&
      !demo &&
      syncRoles &&
      (await storedCatalogFingerprint(prisma)) === (await currentCatalogFingerprint(prisma));
    if (upToDate) {
      console.log('✔ Référentiels, permissions et rôles système déjà à jour');
    } else {
      await syncCatalog(prisma, { demo, syncRoles });
    }
    // Reprises ponctuelles (après les rôles système, dont elles dépendent)
    if (syncRoles) {
      for (const m of await runDataMigrations(prisma)) {
        console.log(`✔ Reprise « ${m.name} » : ${m.changed} élément(s)`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function syncCatalog(
  prisma: ReturnType<typeof createPrismaClient>,
  { demo, syncRoles }: { demo: boolean; syncRoles: boolean },
): Promise<void> {
  {
    await seedReferenceData(prisma);
    console.log('✔ Référentiels : langues, devises, pays, modules');
    if (demo) {
      await seedDemoData(prisma);
      console.log('✔ Données de démonstration : tenants « atlas » et « beta »');
    }
    // Après les tenants : catalogue de permissions + rôles système de chaque tenant
    if (!syncRoles) {
      await syncPermissionCatalog(prisma);
      console.log('✔ Catalogue de permissions synchronisé');
    } else {
      await seedPermissions(prisma);
      console.log('✔ Catalogue de permissions et rôles système synchronisés');
      // Empreinte posée seulement après une synchronisation COMPLÈTE réussie
      await storeCatalogFingerprint(prisma, await currentCatalogFingerprint(prisma));
    }
  }
}

main().catch((error: unknown) => {
  console.error('✖ Seed failed:', error);
  process.exitCode = 1;
});
