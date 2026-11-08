-- =============================================================================
-- Migration 0002 — Socle de sécurité et d'intégrité (écrite à la main)
--
--  1. Fonctions de contexte (app.tenant_id / app.user_id positionnés par transaction)
--  2. ghr_apply_security() : privilèges + RLS FORCÉE sur toute table public portant tenant_id
--     → à rappeler en fin de CHAQUE migration future qui crée des tables
--  3. Contraintes non exprimables en Prisma : CHECK, EXCLUDE (anti-chevauchement de périodes)
--  4. Journal d'audit append-only (trigger + privilèges)
--  5. Politique de relais outbox réservée au rôle ghr_worker
--
-- Référence : docs/04-architecture-multi-tenant.md §2-5, docs/06-modele-donnees.md §1
-- Rôles requis (créés par infra/postgres/setup-roles.sql) : ghr_owner, ghr_app, ghr_worker
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Contexte de requête
-- -----------------------------------------------------------------------------
-- NULL si non défini → les politiques RLS ne laissent passer AUCUNE ligne (échec fermé).
CREATE OR REPLACE FUNCTION public.app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION public.app_current_user() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- -----------------------------------------------------------------------------
-- 2. Application idempotente des privilèges et de la RLS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ghr_apply_security() RETURNS void
  LANGUAGE plpgsql
AS $$
DECLARE
  r record;
BEGIN
  -- Personne ne crée d'objets dans les schémas applicatifs hormis le propriétaire
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;

  GRANT USAGE ON SCHEMA public, platform TO ghr_app, ghr_worker;

  -- Plateforme : lecture seule pour l'application (statut tenant, modules, référentiels)
  GRANT SELECT ON ALL TABLES IN SCHEMA platform TO ghr_app, ghr_worker;

  -- Données tenant : DML (la RLS restreint ensuite aux lignes du tenant courant)
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT EXECUTE ON FUNCTION public.app_current_tenant(), public.app_current_user() TO ghr_app, ghr_worker;

  -- Table technique Prisma : aucun accès applicatif
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM ghr_app, ghr_worker;
  END IF;

  -- Audit : INSERT + SELECT uniquement
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM ghr_app, ghr_worker;
  END IF;

  -- Outbox : le worker ne peut modifier QUE les colonnes de suivi de publication
  IF to_regclass('public.outbox_events') IS NOT NULL THEN
    REVOKE UPDATE ON public.outbox_events FROM ghr_worker;
    GRANT UPDATE (published_at, attempts, last_error, available_at) ON public.outbox_events TO ghr_worker;
  END IF;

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

-- -----------------------------------------------------------------------------
-- 3. Contraintes d'intégrité métier
-- -----------------------------------------------------------------------------
-- Périodes : borne haute exclusive, NULL = en cours
ALTER TABLE public.companies             ADD CONSTRAINT ck_companies_period             CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.establishments        ADD CONSTRAINT ck_establishments_period        CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.cost_centers          ADD CONSTRAINT ck_cost_centers_period          CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.org_unit_versions     ADD CONSTRAINT ck_org_unit_versions_period     CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.user_role_assignments ADD CONSTRAINT ck_user_role_assignments_period CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE platform.licenses            ADD CONSTRAINT ck_licenses_period              CHECK (ends_on IS NULL OR ends_on > starts_on);
ALTER TABLE platform.licenses            ADD CONSTRAINT ck_licenses_quotas              CHECK (max_employees > 0 AND max_users > 0);

-- Aucun chevauchement de versions pour une même unité organisationnelle
ALTER TABLE public.org_unit_versions ADD CONSTRAINT ex_org_unit_versions_no_overlap
  EXCLUDE USING gist (
    tenant_id   WITH =,
    org_unit_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );
-- Une unité ne peut pas être son propre parent (les cycles indirects sont contrôlés par le
-- service Organisation en Phase 6, avec un trigger de garde)
ALTER TABLE public.org_unit_versions ADD CONSTRAINT ck_org_unit_versions_not_self_parent
  CHECK (parent_id IS DISTINCT FROM org_unit_id);

-- Libellés traduits : objet JSON {"fr": "...", "en": "...", ...}
ALTER TABLE public.roles             ADD CONSTRAINT ck_roles_labels             CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.cost_centers      ADD CONSTRAINT ck_cost_centers_labels      CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.org_unit_types    ADD CONSTRAINT ck_org_unit_types_labels    CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.org_unit_versions ADD CONSTRAINT ck_org_unit_versions_labels CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE platform.modules         ADD CONSTRAINT ck_modules_labels           CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE platform.permissions     ADD CONSTRAINT ck_permissions_labels       CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE platform.countries       ADD CONSTRAINT ck_countries_labels         CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE platform.currencies      ADD CONSTRAINT ck_currencies_labels        CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE platform.languages       ADD CONSTRAINT ck_languages_labels         CHECK (jsonb_typeof(labels) = 'object');

-- Formats
ALTER TABLE platform.tenants     ADD CONSTRAINT ck_tenants_slug        CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$');
ALTER TABLE platform.permissions ADD CONSTRAINT ck_permissions_code    CHECK (code ~ '^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+:[a-z_]+$');
ALTER TABLE platform.countries   ADD CONSTRAINT ck_countries_code      CHECK (code ~ '^[A-Z]{2}$' AND alpha3 ~ '^[A-Z]{3}$');
ALTER TABLE platform.currencies  ADD CONSTRAINT ck_currencies_code     CHECK (code ~ '^[A-Z]{3}$' AND minor_units BETWEEN 0 AND 4);

-- Politique de sécurité : bornes minimales non contournables par paramétrage
ALTER TABLE public.security_policies ADD CONSTRAINT ck_security_policies_bounds CHECK (
  password_min_length BETWEEN 10 AND 128
  AND password_history_count BETWEEN 0 AND 24
  AND lockout_threshold BETWEEN 3 AND 20
  AND lockout_duration_minutes BETWEEN 1 AND 1440
  AND session_idle_timeout_minutes BETWEEN 5 AND 720
  AND refresh_token_ttl_hours BETWEEN 1 AND 168
);

-- Périmètres ABAC : la référence attendue dépend du type de périmètre
ALTER TABLE public.assignment_scopes ADD CONSTRAINT ck_assignment_scopes_ref CHECK (
  (scope_type IN ('TENANT', 'MANAGED_DIRECT', 'MANAGED_ALL', 'SELF') AND ref_id IS NULL AND ref_code IS NULL)
  OR (scope_type = 'COUNTRY' AND ref_id IS NULL AND ref_code ~ '^[A-Z]{2}$')
  OR (scope_type IN ('COMPANY', 'ESTABLISHMENT', 'ORG_UNIT_TREE', 'POPULATION') AND ref_id IS NOT NULL AND ref_code IS NULL)
);

ALTER TABLE public.outbox_events ADD CONSTRAINT ck_outbox_events_attempts CHECK (attempts >= 0);

-- -----------------------------------------------------------------------------
-- 4. Audit append-only
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_logs_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% refused)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_immutable();

CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_logs_immutable();

-- -----------------------------------------------------------------------------
-- 5. Relais outbox : seul ghr_worker voit les événements de tous les tenants
--    (politique permissive additionnelle ; ghr_app reste limité à tenant_isolation)
-- -----------------------------------------------------------------------------
CREATE POLICY outbox_relay_select ON public.outbox_events
  FOR SELECT TO ghr_worker
  USING (true);

CREATE POLICY outbox_relay_update ON public.outbox_events
  FOR UPDATE TO ghr_worker
  USING (true)
  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- Application des privilèges et de la RLS
-- -----------------------------------------------------------------------------
SELECT public.ghr_apply_security();
