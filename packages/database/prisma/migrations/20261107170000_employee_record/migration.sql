-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "IdentityDocumentType" AS ENUM ('NATIONAL_ID', 'PASSPORT', 'RESIDENCE_PERMIT', 'SOCIAL_SECURITY');

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "custom_attributes" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_personal_information" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "preferred_name" TEXT,
    "birth_last_name" TEXT,
    "nationality_code" CHAR(2),
    "birth_date" DATE,
    "gender" TEXT,
    "marital_status" TEXT,
    "personal_email" CITEXT,
    "personal_phone" TEXT,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_personal_information_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_identity_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "doc_type" "IdentityDocumentType" NOT NULL,
    "number_enc" TEXT NOT NULL,
    "number_bidx" BYTEA NOT NULL,
    "number_last4" TEXT NOT NULL,
    "issuing_country" CHAR(2) NOT NULL,
    "expires_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "employee_identity_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_number" CITEXT NOT NULL,
    "hire_date" DATE NOT NULL,
    "seniority_date" DATE NOT NULL,
    "termination_date" DATE,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "employments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "establishment_id" UUID,
    "manager_employment_id" UUID,
    "cost_center_id" UUID,
    "job_id" UUID,
    "fte" DECIMAL(5,4) NOT NULL DEFAULT 1,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_number_sequences" (
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "padding" INTEGER NOT NULL DEFAULT 6,
    "next_value" BIGINT NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "employee_number_sequences_pkey" PRIMARY KEY ("tenant_id","company_id")
);

-- CreateTable
CREATE TABLE "tenant_data_keys" (
    "tenant_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_data_keys_pkey" PRIMARY KEY ("tenant_id","version")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employees_tenant_id_id_key" ON "employees"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employees_tenant_id_user_id_key" ON "employees"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "employee_personal_information_tenant_id_employee_id_valid_f_idx" ON "employee_personal_information"("tenant_id", "employee_id", "valid_from");

-- CreateIndex
CREATE INDEX "employee_personal_information_tenant_id_last_name_first_nam_idx" ON "employee_personal_information"("tenant_id", "last_name", "first_name");

-- CreateIndex
CREATE INDEX "employee_identity_documents_tenant_id_number_bidx_idx" ON "employee_identity_documents"("tenant_id", "number_bidx");

-- CreateIndex
CREATE INDEX "employee_identity_documents_tenant_id_employee_id_idx" ON "employee_identity_documents"("tenant_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_identity_documents_tenant_id_id_key" ON "employee_identity_documents"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "employments_tenant_id_employee_id_idx" ON "employments"("tenant_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "employments_tenant_id_id_key" ON "employments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employments_tenant_id_company_id_employee_number_key" ON "employments"("tenant_id", "company_id", "employee_number");

-- CreateIndex
CREATE UNIQUE INDEX "ux_employments_one_primary" ON "employments"("tenant_id", "employee_id") WHERE (is_primary);

-- CreateIndex
CREATE INDEX "employee_assignments_tenant_id_employment_id_valid_from_idx" ON "employee_assignments"("tenant_id", "employment_id", "valid_from");

-- CreateIndex
CREATE INDEX "employee_assignments_tenant_id_org_unit_id_valid_from_idx" ON "employee_assignments"("tenant_id", "org_unit_id", "valid_from");

-- CreateIndex
CREATE INDEX "employee_assignments_tenant_id_manager_employment_id_idx" ON "employee_assignments"("tenant_id", "manager_employment_id");

-- CreateIndex
CREATE INDEX "employee_assignments_tenant_id_establishment_id_idx" ON "employee_assignments"("tenant_id", "establishment_id");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_tenant_id_id_key" ON "jobs"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_tenant_id_code_key" ON "jobs"("tenant_id", "code");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "fk_employees_user" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_personal_information" ADD CONSTRAINT "employee_personal_information_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_personal_information" ADD CONSTRAINT "fk_employee_personal_info_employee" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_identity_documents" ADD CONSTRAINT "employee_identity_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_identity_documents" ADD CONSTRAINT "fk_employee_identity_documents_employee" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employments" ADD CONSTRAINT "employments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employments" ADD CONSTRAINT "fk_employments_employee" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employments" ADD CONSTRAINT "fk_employments_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_manager" FOREIGN KEY ("tenant_id", "manager_employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_org_unit" FOREIGN KEY ("tenant_id", "org_unit_id") REFERENCES "organizational_units"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_establishment" FOREIGN KEY ("tenant_id", "establishment_id") REFERENCES "establishments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_cost_center" FOREIGN KEY ("tenant_id", "cost_center_id") REFERENCES "cost_centers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_job" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_number_sequences" ADD CONSTRAINT "employee_number_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_number_sequences" ADD CONSTRAINT "fk_employee_number_sequences_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tenant_data_keys" ADD CONSTRAINT "tenant_data_keys_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PARTIE MANUELLE (ADR-053)
-- Historique sans chevauchement (GiST, extension btree_gist deja installee)
ALTER TABLE public.employee_personal_information ADD CONSTRAINT ex_employee_personal_info_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employee_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&);
ALTER TABLE public.employee_assignments ADD CONSTRAINT ex_employee_assignments_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employment_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&);

ALTER TABLE public.employee_personal_information ADD CONSTRAINT ck_employee_personal_info_period
  CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.employee_personal_information ADD CONSTRAINT ck_employee_personal_info_gender
  CHECK (gender IS NULL OR gender IN ('FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED'));
ALTER TABLE public.employee_personal_information ADD CONSTRAINT ck_employee_personal_info_marital
  CHECK (marital_status IS NULL OR marital_status IN ('SINGLE', 'MARRIED', 'PARTNERSHIP', 'DIVORCED', 'WIDOWED', 'UNDISCLOSED'));
ALTER TABLE public.employee_assignments ADD CONSTRAINT ck_employee_assignments_period
  CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.employee_assignments ADD CONSTRAINT ck_employee_assignments_fte
  CHECK (fte > 0 AND fte <= 1);
ALTER TABLE public.employee_assignments ADD CONSTRAINT ck_employee_assignments_not_self_manager
  CHECK (manager_employment_id IS DISTINCT FROM employment_id);
ALTER TABLE public.employments ADD CONSTRAINT ck_employments_dates
  CHECK (seniority_date <= hire_date AND (termination_date IS NULL OR termination_date > hire_date));
ALTER TABLE public.employees ADD CONSTRAINT ck_employees_custom_attributes
  CHECK (custom_attributes IS NULL OR jsonb_typeof(custom_attributes) = 'object');
ALTER TABLE public.employee_identity_documents ADD CONSTRAINT ck_employee_identity_documents_last4
  CHECK (char_length(number_last4) BETWEEN 1 AND 4 AND number_enc LIKE 'k%.%' AND octet_length(number_bidx) = 32);
ALTER TABLE public.employee_number_sequences ADD CONSTRAINT ck_employee_number_sequences_values
  CHECK (next_value >= 1 AND padding BETWEEN 1 AND 12 AND prefix ~ '^[A-Z0-9-]{0,10}$');
ALTER TABLE public.tenant_data_keys ADD CONSTRAINT ck_tenant_data_keys_version CHECK (version >= 1);
ALTER TABLE public.jobs ADD CONSTRAINT ck_jobs_labels CHECK (jsonb_typeof(labels) = 'object');

-- Sensibilite C2 desormais proposee (champs du dossier collaborateur)
ALTER TABLE public.custom_fields DROP CONSTRAINT ck_custom_fields_sensitivity;
ALTER TABLE public.custom_fields ADD CONSTRAINT ck_custom_fields_sensitivity CHECK (sensitivity IN ('C0', 'C1', 'C2'));

-- Affectation : periode dans l'emploi, references de la MEME societe que l'emploi
CREATE OR REPLACE FUNCTION public.employee_assignments_consistency() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  emp record;
  ref_company uuid;
BEGIN
  SELECT company_id, hire_date, termination_date INTO emp
    FROM public.employments WHERE tenant_id = NEW.tenant_id AND id = NEW.employment_id;
  IF NOT FOUND THEN
    RETURN NEW; -- cle etrangere composite : refus avec son propre code
  END IF;
  IF NEW.valid_from < emp.hire_date
     OR (emp.termination_date IS NOT NULL AND (NEW.valid_to IS NULL OR NEW.valid_to > emp.termination_date)) THEN
    RAISE EXCEPTION 'the assignment period is outside the employment';
  END IF;
  IF NEW.org_unit_id IS NOT NULL THEN
    SELECT company_id INTO ref_company FROM public.organizational_units WHERE tenant_id = NEW.tenant_id AND id = NEW.org_unit_id;
    IF FOUND AND ref_company <> emp.company_id THEN RAISE EXCEPTION 'the unit belongs to another company'; END IF;
  END IF;
  IF NEW.establishment_id IS NOT NULL THEN
    SELECT company_id INTO ref_company FROM public.establishments WHERE tenant_id = NEW.tenant_id AND id = NEW.establishment_id;
    IF FOUND AND ref_company <> emp.company_id THEN RAISE EXCEPTION 'the establishment belongs to another company'; END IF;
  END IF;
  IF NEW.cost_center_id IS NOT NULL THEN
    SELECT company_id INTO ref_company FROM public.cost_centers WHERE tenant_id = NEW.tenant_id AND id = NEW.cost_center_id;
    IF FOUND AND ref_company <> emp.company_id THEN RAISE EXCEPTION 'the cost center belongs to another company'; END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_employee_assignments_consistency
  BEFORE INSERT OR UPDATE ON public.employee_assignments
  FOR EACH ROW EXECUTE FUNCTION public.employee_assignments_consistency();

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

  -- ---- Schema public (donnees tenant, RLS) ----------------------------------
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;

  -- SuperAdmin : uniquement l'identite necessaire au provisioning. AUCUNE donnee RH.
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ghr_platform;
  GRANT SELECT (id, tenant_id, email, display_name, status, locale, timezone, mfa_enabled,
                last_login_at, created_at, updated_at, created_by, updated_by, version)
    ON public.users TO ghr_platform;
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