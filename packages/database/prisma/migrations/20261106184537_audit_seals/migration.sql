-- =============================================================================
-- Migration — Scellement du journal d'audit par blocs (ADR-046)
-- =============================================================================

-- Lignes existantes : version 1 (empreinte non recalculable de façon certaine : champs
-- absents/nuls non normalisés). Les nouvelles lignes : version 2 (empreinte canonique).
ALTER TABLE "audit_logs" ADD COLUMN "hash_version" SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE "audit_logs" ALTER COLUMN "hash_version" SET DEFAULT 2;
ALTER TABLE public.audit_logs ADD CONSTRAINT ck_audit_logs_hash_version CHECK (hash_version IN (1, 2));

-- CreateTable
CREATE TABLE "audit_seals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "period_start" TIMESTAMPTZ(6),
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "row_count" INTEGER NOT NULL,
    "rows_digest" BYTEA NOT NULL,
    "prev_hash" BYTEA,
    "seal_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_seals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "audit_seals_tenant_id_seq_key" ON "audit_seals"("tenant_id", "seq");

-- AddForeignKey
ALTER TABLE "audit_seals" ADD CONSTRAINT "audit_seals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PARTIE MANUELLE
ALTER TABLE public.audit_seals ADD CONSTRAINT ck_audit_seals_seq CHECK (seq >= 1);
ALTER TABLE public.audit_seals ADD CONSTRAINT ck_audit_seals_rows CHECK (row_count >= 1);
ALTER TABLE public.audit_seals ADD CONSTRAINT ck_audit_seals_period
  CHECK (period_start IS NULL OR period_end > period_start);
ALTER TABLE public.audit_seals ADD CONSTRAINT ck_audit_seals_chain
  CHECK ((seq = 1 AND prev_hash IS NULL AND period_start IS NULL)
      OR (seq > 1 AND prev_hash IS NOT NULL AND period_start IS NOT NULL));

-- Ajout seul, y compris pour le propriétaire des tables
CREATE TRIGGER trg_audit_seals_immutable
  BEFORE UPDATE OR DELETE ON public.audit_seals
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_immutable();
CREATE TRIGGER trg_audit_seals_no_truncate
  BEFORE TRUNCATE ON public.audit_seals
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_logs_immutable();

-- Privilèges : la fonction est redéfinie (elle réinitialise les droits à chaque migration)
CREATE OR REPLACE FUNCTION public.ghr_apply_security() RETURNS void
  LANGUAGE plpgsql
AS $$
DECLARE
  r record;
BEGIN
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  GRANT USAGE ON SCHEMA public, platform TO ghr_app, ghr_worker, ghr_platform;
  GRANT EXECUTE ON FUNCTION public.app_current_tenant(), public.app_current_user(), public.ghr_schema_version()
    TO ghr_app, ghr_worker, ghr_platform;

  -- ---- Schéma platform ------------------------------------------------------
  -- Application / worker : LISTE BLANCHE en lecture (jamais les comptes, sessions, audit plateforme)
  REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM ghr_app, ghr_worker;
  GRANT SELECT ON platform.tenants, platform.tenant_modules, platform.modules, platform.licenses,
                  platform.countries, platform.currencies, platform.languages, platform.permissions
    TO ghr_app, ghr_worker;

  -- SuperAdmin : DML complet, journal en ajout seul
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA platform TO ghr_platform;
  REVOKE UPDATE, DELETE, TRUNCATE ON platform.platform_audit_logs FROM ghr_platform;

  -- ---- Schéma public (données tenant, RLS) ----------------------------------
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;

  -- SuperAdmin : uniquement l'identité nécessaire au provisioning. AUCUNE donnée RH,
  -- et jamais les empreintes de mots de passe (privilèges par colonne).
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ghr_platform;
  GRANT SELECT (id, tenant_id, email, display_name, status, locale, timezone, mfa_enabled,
                last_login_at, created_at, updated_at, created_by, updated_by, version)
    ON public.users TO ghr_platform;
  -- Prisma insère explicitement les colonnes dotées d'une valeur par défaut (version,
  -- mfa_enabled, failed_login_count) : elles sont autorisées ; password_hash, locked_until,
  -- last_login_at, password_changed_at restent interdites.
  GRANT INSERT (id, tenant_id, email, display_name, status, locale, timezone, mfa_enabled,
                failed_login_count, version, created_at, updated_at, created_by)
    ON public.users TO ghr_platform;
  GRANT UPDATE (display_name, status, updated_at, updated_by, version) ON public.users TO ghr_platform;
  GRANT SELECT, INSERT ON public.roles, public.role_permissions, public.user_role_assignments,
                          public.assignment_scopes TO ghr_platform;
  GRANT SELECT, INSERT, UPDATE ON public.security_policies, public.user_invitations TO ghr_platform;
  GRANT INSERT ON public.audit_logs, public.outbox_events TO ghr_platform;

  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM ghr_app, ghr_worker, ghr_platform;
  END IF;

  REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM ghr_app, ghr_worker;
  -- Sceaux du journal : posés par le worker uniquement, jamais modifiés (ADR-046)
  IF to_regclass('public.audit_seals') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_worker;
  END IF;

  REVOKE UPDATE ON public.outbox_events FROM ghr_worker;
  GRANT UPDATE (published_at, attempts, last_error, available_at) ON public.outbox_events TO ghr_worker;

  -- RLS forcée + politique d'isolation sur TOUTE table public portant tenant_id
  FOR r IN
    SELECT c.oid::regclass AS tbl, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
      )
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = r.relname AND p.policyname = 'tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %s
           USING (tenant_id = public.app_current_tenant())
           WITH CHECK (tenant_id = public.app_current_tenant())',
        r.tbl);
    END IF;
  END LOOP;
END
$$;

REVOKE ALL ON FUNCTION public.ghr_apply_security() FROM PUBLIC;

SELECT public.ghr_apply_security();