-- =============================================================================
-- Migration 0003 — Version du schéma exposée aux rôles applicatifs
--
-- Les rôles applicatifs n'ont AUCUN accès à _prisma_migrations. Cette fonction
-- SECURITY DEFINER (exécutée avec les droits du propriétaire) ne révèle que le nom
-- de la dernière migration appliquée et leur nombre : utilisée par le contrôle de
-- disponibilité (/api/health/ready) pour détecter des migrations en attente.
-- =============================================================================

-- PL/pgSQL (et non SQL) : le corps n'est résolu qu'à l'exécution, ce qui permet de
-- rejouer la migration sur une base vierge (base shadow de prisma migrate dev) où
-- _prisma_migrations n'existe pas encore.
CREATE OR REPLACE FUNCTION public.ghr_schema_version()
  RETURNS TABLE (latest_migration text, applied_count integer)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
    SELECT max(m.migration_name)::text, count(*)::integer
    FROM public._prisma_migrations m
    WHERE m.finished_at IS NOT NULL AND m.rolled_back_at IS NULL;
END
$$;

REVOKE ALL ON FUNCTION public.ghr_schema_version() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ghr_schema_version() TO ghr_app, ghr_worker;

SELECT public.ghr_apply_security();
