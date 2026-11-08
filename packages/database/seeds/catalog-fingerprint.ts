/**
 * Empreinte du catalogue livré par le produit (référentiels, permissions, rôles système) et
 * des tenants dont les rôles système sont synchronisés.
 *
 * `pnpm db:sync` (lancé à chaque `pnpm dev`) saute le seed quand l'empreinte enregistrée dans
 * la base est identique : vers une base distante (≈ 80 ms par requête), le seed complet coûte
 * plus de 10 s pour ne rien changer.
 *
 * Stockage : ligne unique de `platform.catalog_sync_state`, accessible au seul propriétaire
 * (ghr_owner ; aucun rôle applicatif). Toute défaillance va dans le sens sûr : ligne absente
 * (nouvelle base) ou empreinte différente ⇒ synchronisation complète. L'empreinte n'est
 * posée qu'après une synchronisation complète réussie.
 *
 * (Un paramètre de base `ALTER DATABASE … SET ghr.*` a été écarté : PostgreSQL l'interdit à
 * un non-superutilisateur, comme ghr_owner ou l'administrateur d'un service managé.)
 */
import { createHash } from 'node:crypto';
import { PERMISSIONS, SYSTEM_ROLE_PERMISSIONS, SYSTEM_ROLES } from '@ghr/contracts';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { COUNTRIES, CURRENCIES, LANGUAGES, MODULES } from './reference-data.js';

/** Incrémenter si la logique de synchronisation change sans que les données changent */
const FINGERPRINT_VERSION = 1;

export function computeCatalogFingerprint(tenantIds: readonly string[]): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        version: FINGERPRINT_VERSION,
        languages: LANGUAGES,
        currencies: CURRENCIES,
        countries: COUNTRIES,
        modules: MODULES,
        permissions: PERMISSIONS,
        systemRoles: SYSTEM_ROLES,
        systemRolePermissions: SYSTEM_ROLE_PERMISSIONS,
        tenants: [...tenantIds].sort(),
      }),
    )
    .digest('hex');
}

export async function currentCatalogFingerprint(prisma: PrismaClient): Promise<string> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  return computeCatalogFingerprint(tenants.map((t) => t.id));
}

export async function storedCatalogFingerprint(prisma: PrismaClient): Promise<string | null> {
  const row = await prisma.catalogSyncState.findUnique({ where: { id: 1 } });
  return row?.fingerprint ?? null;
}

export async function storeCatalogFingerprint(
  prisma: PrismaClient,
  fingerprint: string,
): Promise<void> {
  await prisma.catalogSyncState.upsert({
    where: { id: 1 },
    create: { id: 1, fingerprint },
    update: { fingerprint, syncedAt: new Date() },
  });
}
