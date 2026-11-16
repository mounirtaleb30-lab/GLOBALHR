-- Paie, socle (ADR-062) : jeux de regles de paie versionnes (contenu JSON immuable une fois
-- publie, valide par un expert avant toute paie reelle) et elements de paie dates du dossier.
-- CreateEnum
CREATE TYPE "PayrollVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "PayrollValidationStatus" AS ENUM ('TO_VALIDATE', 'VALIDATED');

-- CreateTable
CREATE TABLE "payroll_rule_sets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "country_code" CHAR(2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "source_pack" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "payroll_rule_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_rule_set_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "rule_set_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "PayrollVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "effective_from" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "validation_status" "PayrollValidationStatus" NOT NULL DEFAULT 'TO_VALIDATE',
    "notes" TEXT,
    "content_updated_by" UUID,
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "validated_at" TIMESTAMPTZ(6),
    "validated_by" UUID,
    "validation_comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "payroll_rule_set_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_pay_profiles" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "base_salary_enc" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "dependents" SMALLINT NOT NULL DEFAULT 0,
    "pension_rate" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_pay_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_rule_sets_tenant_id_id_key" ON "payroll_rule_sets"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_rule_sets_tenant_id_code_key" ON "payroll_rule_sets"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_rule_sets_tenant_id_country_code_key" ON "payroll_rule_sets"("tenant_id", "country_code");

-- CreateIndex
CREATE INDEX "payroll_rule_set_versions_tenant_id_rule_set_id_status_idx" ON "payroll_rule_set_versions"("tenant_id", "rule_set_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_rule_set_versions_tenant_id_id_key" ON "payroll_rule_set_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_rule_set_versions_rule_set_id_version_number_key" ON "payroll_rule_set_versions"("rule_set_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "ux_payroll_versions_one_draft" ON "payroll_rule_set_versions"("rule_set_id") WHERE (status = 'DRAFT');

-- CreateIndex
CREATE UNIQUE INDEX "ux_payroll_versions_effective" ON "payroll_rule_set_versions"("rule_set_id", "effective_from") WHERE (status = 'PUBLISHED');

-- CreateIndex
CREATE INDEX "employee_pay_profiles_tenant_id_employment_id_valid_from_idx" ON "employee_pay_profiles"("tenant_id", "employment_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "employee_pay_profiles_tenant_id_id_key" ON "employee_pay_profiles"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "payroll_rule_sets" ADD CONSTRAINT "payroll_rule_sets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_rule_set_versions" ADD CONSTRAINT "payroll_rule_set_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_rule_set_versions" ADD CONSTRAINT "fk_payroll_versions_rule_set" FOREIGN KEY ("tenant_id", "rule_set_id") REFERENCES "payroll_rule_sets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_pay_profiles" ADD CONSTRAINT "employee_pay_profiles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_pay_profiles" ADD CONSTRAINT "fk_employee_pay_profiles_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- ---- Coherence des versions ----------------------------------------------------------
ALTER TABLE public.payroll_rule_set_versions
  ADD CONSTRAINT ck_payroll_versions_number CHECK (version_number > 0),
  ADD CONSTRAINT ck_payroll_versions_published CHECK (
    status = 'DRAFT' OR (published_at IS NOT NULL AND published_by IS NOT NULL)),
  ADD CONSTRAINT ck_payroll_versions_draft_unvalidated CHECK (
    status <> 'DRAFT' OR validation_status = 'TO_VALIDATE'),
  ADD CONSTRAINT ck_payroll_versions_validated CHECK (
    validation_status = 'TO_VALIDATE' OR (validated_at IS NOT NULL AND validated_by IS NOT NULL)),
  -- Separation des taches : le validateur n'est ni le publieur ni le dernier auteur du contenu
  ADD CONSTRAINT ck_payroll_versions_sod CHECK (
    validated_by IS NULL OR (validated_by IS DISTINCT FROM published_by
                             AND validated_by IS DISTINCT FROM content_updated_by)),
  ADD CONSTRAINT ck_payroll_versions_content CHECK (jsonb_typeof(content) = 'object');

ALTER TABLE public.payroll_rule_sets
  ADD CONSTRAINT ck_payroll_rule_sets_country CHECK (country_code ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT ck_payroll_rule_sets_currency CHECK (currency ~ '^[A-Z]{3}$');

-- Version publiee IMMUABLE : seuls la validation (une fois, irreversible) et le retrait
-- (PUBLISHED -> RETIRED) sont permis ; jamais de suppression
CREATE OR REPLACE FUNCTION public.payroll_versions_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'published payroll versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.content IS DISTINCT FROM OLD.content
    OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
    OR NEW.rule_set_id IS DISTINCT FROM OLD.rule_set_id
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.content_updated_by IS DISTINCT FROM OLD.content_updated_by
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NEW.published_by IS DISTINCT FROM OLD.published_by
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED'))
    OR (OLD.validation_status = 'VALIDATED' AND (
             NEW.validation_status <> 'VALIDATED'
          OR NEW.validated_by IS DISTINCT FROM OLD.validated_by
          OR NEW.validated_at IS DISTINCT FROM OLD.validated_at
          OR NEW.validation_comment IS DISTINCT FROM OLD.validation_comment))
  ) THEN
    RAISE EXCEPTION 'published payroll versions are immutable';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_payroll_versions_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_rule_set_versions
  FOR EACH ROW EXECUTE FUNCTION public.payroll_versions_immutable();

-- ---- Elements de paie du dossier -------------------------------------------------------
ALTER TABLE public.employee_pay_profiles
  ADD CONSTRAINT ck_employee_pay_profiles_period CHECK (valid_to IS NULL OR valid_to > valid_from),
  ADD CONSTRAINT ck_employee_pay_profiles_currency CHECK (currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT ck_employee_pay_profiles_dependents CHECK (dependents BETWEEN 0 AND 30),
  ADD CONSTRAINT ck_employee_pay_profiles_pension CHECK (pension_rate >= 0 AND pension_rate <= 0.5),
  ADD CONSTRAINT ex_employee_pay_profiles_no_overlap
    EXCLUDE USING gist (tenant_id WITH =, employment_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&);

-- Privileges : la fonction est redefinie (elle reinitialise les droits a chaque migration)
CREATE OR REPLACE FUNCTION public.ghr_apply_security() RETURNS void
  LANGUAGE plpgsql
AS $f$
DECLARE
  r record;
BEGIN
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  GRANT USAGE ON SCHEMA public, platform TO ghr_app, ghr_worker, ghr_platform;
  GRANT EXECUTE ON FUNCTION public.app_current_tenant(), public.app_current_user(), public.ghr_schema_version()
    TO ghr_app, ghr_worker, ghr_platform;

  -- ---- Schema platform ------------------------------------------------------
  REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM ghr_app, ghr_worker;
  GRANT SELECT ON platform.tenants, platform.tenant_modules, platform.modules, platform.licenses,
                  platform.countries, platform.currencies, platform.languages, platform.permissions
    TO ghr_app, ghr_worker;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA platform TO ghr_platform;
  REVOKE UPDATE, DELETE, TRUNCATE ON platform.platform_audit_logs FROM ghr_platform;
  -- Etat de synchronisation du catalogue et reprises de donnees : proprietaire seul (seed)
  REVOKE ALL ON platform.catalog_sync_state FROM ghr_platform;
  REVOKE ALL ON platform.data_migrations FROM ghr_platform;

  -- ---- Schema public (donnees tenant, RLS) ----------------------------------
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;

  -- SuperAdmin : uniquement l'identite necessaire au provisioning. AUCUNE donnee RH.
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ghr_platform;
  GRANT SELECT (id, tenant_id, email, display_name, status, locale, timezone, theme_preference, mfa_enabled,
                last_login_at, created_at, updated_at, created_by, updated_by, version)
    ON public.users TO ghr_platform;
  GRANT INSERT (id, tenant_id, email, display_name, status, locale, timezone, theme_preference, mfa_enabled,
                failed_login_count, version, created_at, updated_at, created_by)
    ON public.users TO ghr_platform;
  GRANT UPDATE (display_name, status, updated_at, updated_by, version) ON public.users TO ghr_platform;
  GRANT SELECT, INSERT ON public.roles, public.role_permissions, public.user_role_assignments,
                          public.assignment_scopes TO ghr_platform;
  GRANT SELECT, INSERT, UPDATE ON public.security_policies, public.user_invitations TO ghr_platform;
  GRANT INSERT ON public.audit_logs, public.outbox_events TO ghr_platform;
  -- Identite visuelle du client : definie aussi par le SuperAdmin (ADR-061)
  GRANT SELECT, INSERT, UPDATE ON public.tenant_brandings TO ghr_platform;

  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM ghr_app, ghr_worker, ghr_platform;
  END IF;

  REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM ghr_app, ghr_worker;
  IF to_regclass('public.audit_seals') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_worker;
  END IF;
  -- Cles de donnees (ADR-053) : creees par l'application, jamais modifiees ni supprimees ;
  -- le worker n'en a pas l'usage
  IF to_regclass('public.tenant_data_keys') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.tenant_data_keys FROM ghr_app;
    REVOKE ALL ON public.tenant_data_keys FROM ghr_worker;
  END IF;
  -- Pieces d'identite : jamais modifiees (une correction = suppression + nouvelle piece)
  IF to_regclass('public.employee_identity_documents') IS NOT NULL THEN
    REVOKE UPDATE ON public.employee_identity_documents FROM ghr_app, ghr_worker;
  END IF;

  -- Avenants de contrat : ajout seul (ADR-054)
  IF to_regclass('public.contract_amendments') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.contract_amendments FROM ghr_app, ghr_worker;
  END IF;

  -- Fichiers et documents (ADR-055) : metadonnees immuables (un remplacement = nouveau
  -- fichier) ; le worker n'en a pas l'usage (il ne detient pas les cles de donnees)
  IF to_regclass('public.files') IS NOT NULL THEN
    REVOKE UPDATE, TRUNCATE ON public.files, public.employee_documents FROM ghr_app;
    REVOKE ALL ON public.files, public.employee_documents FROM ghr_worker;
  END IF;

  -- Imports (ADR-056) : traites par l'API ; le worker n'en a pas l'usage
  IF to_regclass('public.import_jobs') IS NOT NULL THEN
    REVOKE ALL ON public.import_jobs, public.import_rows FROM ghr_worker;
  END IF;
  -- Conges (ADR-057) : grand livre en ajout seul ; solde tenu par trigger uniquement
  IF to_regclass('public.leave_ledger_entries') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_ledger_entries FROM ghr_app, ghr_worker;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_balances FROM ghr_app, ghr_worker;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_request_days FROM ghr_app, ghr_worker;
    REVOKE DELETE, TRUNCATE ON public.leave_requests FROM ghr_app, ghr_worker;
  END IF;

  -- Paie (ADR-062) : regles et elements de paie geres par l'API ; le worker n'en a pas
  -- encore l'usage (calcul par lots : increment 6.10). Un jeu de regles n'est jamais supprime.
  IF to_regclass('public.payroll_rule_sets') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_rule_sets, public.payroll_rule_set_versions,
                  public.employee_pay_profiles FROM ghr_worker;
    REVOKE DELETE ON public.payroll_rule_sets FROM ghr_app;
  END IF;

  REVOKE UPDATE ON public.outbox_events FROM ghr_worker;
  GRANT UPDATE (published_at, attempts, last_error, available_at) ON public.outbox_events TO ghr_worker;

  -- RLS forcee + politique d'isolation sur TOUTE table public portant tenant_id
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
$f$;

REVOKE ALL ON FUNCTION public.ghr_apply_security() FROM PUBLIC;

SELECT public.ghr_apply_security();
