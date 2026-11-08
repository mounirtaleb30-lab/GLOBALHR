import type { PrismaClient } from './generated/prisma/client.js';
import { type TenantTransaction, runInTenantContext } from './tenant-context.js';

/**
 * Verrou de structure du tenant courant (ADR-052) : sérialise les changements de structure
 * et le recalcul de la table de fermeture (deux changements concurrents ne peuvent pas
 * créer ensemble un cycle que chacun, isolément, n'aurait pas créé).
 */
export async function lockOrgStructure(tx: TenantTransaction): Promise<void> {
  // $executeRaw : la fonction renvoie `void`, type que $queryRaw ne sait pas désérialiser
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('ghr:org-structure:' || public.app_current_tenant()::text, 0))`;
}

/** Recalcule la table de fermeture du tenant courant pour la structure en vigueur à `asOf` */
export async function refreshOrgClosure(tx: TenantTransaction, asOf?: Date): Promise<number> {
  const rows = asOf
    ? await tx.$queryRaw<{ n: number }[]>`SELECT public.org_refresh_closure(${asOf}::date) AS n`
    : await tx.$queryRaw<{ n: number }[]>`SELECT public.org_refresh_closure(current_date) AS n`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * Passage du worker : recalcule la fermeture d'un tenant si elle date d'un jour antérieur
 * (une version datée dans le futur est entrée en vigueur). Renvoie true si recalculée.
 */
export async function refreshOrgClosureIfStale(
  client: PrismaClient,
  tenantId: string,
): Promise<boolean> {
  return runInTenantContext(client, { tenantId }, async (tx) => {
    const [state] = await tx.$queryRaw<{ stale: boolean }[]>`
      SELECT NOT EXISTS (
        SELECT 1 FROM public.org_closure_states WHERE tenant_id = public.app_current_tenant() AND as_of = current_date
      ) AS stale`;
    if (!state?.stale) return false;
    await refreshOrgClosure(tx);
    return true;
  });
}
