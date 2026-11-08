-- CreateEnum
CREATE TYPE "MovementKind" AS ENUM ('TRANSFER', 'PROMOTION', 'MANAGER_CHANGE', 'WORKING_TIME', 'OTHER');

-- CreateEnum
CREATE TYPE "MovementStatus" AS ENUM ('PENDING_APPROVAL', 'APPLIED', 'REJECTED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContractAmendmentKind" AS ENUM ('EXTENSION', 'PROBATION_CHANGE', 'OTHER', 'TERMINATION');

-- CreateEnum
CREATE TYPE "TerminationStatus" AS ENUM ('PLANNED', 'CANCELLED');

-- AlterTable
ALTER TABLE "employee_assignments" ADD COLUMN     "movement_id" UUID;

-- AlterTable
ALTER TABLE "workflow_tasks" ADD COLUMN     "decided_by" UUID;

-- CreateTable
CREATE TABLE "employee_movements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "kind" "MovementKind" NOT NULL,
    "effective_date" DATE NOT NULL,
    "reason" TEXT,
    "change_set" JSONB NOT NULL,
    "status" "MovementStatus" NOT NULL,
    "workflow_instance_id" UUID,
    "failure_reason" TEXT,
    "requested_by" UUID,
    "applied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "is_fixed_term" BOOLEAN NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "contract_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_contracts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "contract_type_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "probation_end_date" DATE,
    "status" "ContractStatus" NOT NULL DEFAULT 'ACTIVE',
    "renewed_from_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_amendments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "kind" "ContractAmendmentKind" NOT NULL,
    "effective_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "previous_value" TEXT,
    "new_value" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "contract_amendments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "termination_reasons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "country_code" CHAR(2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "termination_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_terminations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "reason_id" UUID NOT NULL,
    "notice_date" DATE,
    "last_working_day" DATE NOT NULL,
    "termination_date" DATE NOT NULL,
    "rehire_eligible" BOOLEAN NOT NULL DEFAULT true,
    "comment" TEXT,
    "status" "TerminationStatus" NOT NULL DEFAULT 'PLANNED',
    "access_disabled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "employee_terminations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offboarding_tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "termination_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "done_at" TIMESTAMPTZ(6),
    "done_by" UUID,

    CONSTRAINT "offboarding_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delegations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "from_user_id" UUID NOT NULL,
    "to_user_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "reason" TEXT,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "delegations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_movements_tenant_id_employment_id_effective_date_idx" ON "employee_movements"("tenant_id", "employment_id", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_movements_tenant_id_id_key" ON "employee_movements"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_types_tenant_id_id_key" ON "contract_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contract_types_tenant_id_code_key" ON "contract_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "employee_contracts_tenant_id_employment_id_start_date_idx" ON "employee_contracts"("tenant_id", "employment_id", "start_date");

-- CreateIndex
CREATE INDEX "employee_contracts_tenant_id_end_date_idx" ON "employee_contracts"("tenant_id", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_contracts_tenant_id_id_key" ON "employee_contracts"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "contract_amendments_tenant_id_contract_id_idx" ON "contract_amendments"("tenant_id", "contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "termination_reasons_tenant_id_id_key" ON "termination_reasons"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "termination_reasons_tenant_id_code_key" ON "termination_reasons"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "employee_terminations_tenant_id_termination_date_idx" ON "employee_terminations"("tenant_id", "termination_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_terminations_tenant_id_id_key" ON "employee_terminations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_employee_terminations_one_active" ON "employee_terminations"("tenant_id", "employment_id") WHERE (status = 'PLANNED');

-- CreateIndex
CREATE UNIQUE INDEX "offboarding_tasks_tenant_id_termination_id_code_key" ON "offboarding_tasks"("tenant_id", "termination_id", "code");

-- CreateIndex
CREATE INDEX "delegations_tenant_id_to_user_id_starts_at_idx" ON "delegations"("tenant_id", "to_user_id", "starts_at");

-- CreateIndex
CREATE INDEX "delegations_tenant_id_from_user_id_starts_at_idx" ON "delegations"("tenant_id", "from_user_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "delegations_tenant_id_id_key" ON "delegations"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "fk_employee_assignments_movement" FOREIGN KEY ("tenant_id", "movement_id") REFERENCES "employee_movements"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_movements" ADD CONSTRAINT "employee_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_movements" ADD CONSTRAINT "fk_employee_movements_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "contract_types" ADD CONSTRAINT "contract_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "fk_employee_contracts_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "fk_employee_contracts_type" FOREIGN KEY ("tenant_id", "contract_type_id") REFERENCES "contract_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_contracts" ADD CONSTRAINT "fk_employee_contracts_renewed_from" FOREIGN KEY ("tenant_id", "renewed_from_id") REFERENCES "employee_contracts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "contract_amendments" ADD CONSTRAINT "contract_amendments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_amendments" ADD CONSTRAINT "fk_contract_amendments_contract" FOREIGN KEY ("tenant_id", "contract_id") REFERENCES "employee_contracts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "termination_reasons" ADD CONSTRAINT "termination_reasons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_terminations" ADD CONSTRAINT "employee_terminations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_terminations" ADD CONSTRAINT "fk_employee_terminations_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_terminations" ADD CONSTRAINT "fk_employee_terminations_reason" FOREIGN KEY ("tenant_id", "reason_id") REFERENCES "termination_reasons"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "offboarding_tasks" ADD CONSTRAINT "offboarding_tasks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offboarding_tasks" ADD CONSTRAINT "fk_offboarding_tasks_termination" FOREIGN KEY ("tenant_id", "termination_id") REFERENCES "employee_terminations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delegations" ADD CONSTRAINT "fk_delegations_from_user" FOREIGN KEY ("tenant_id", "from_user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "delegations" ADD CONSTRAINT "fk_delegations_to_user" FOREIGN KEY ("tenant_id", "to_user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- PARTIE MANUELLE (ADR-054)
-- Contrats actifs d'un emploi : jamais deux en même temps
ALTER TABLE public.employee_contracts ADD CONSTRAINT ex_employee_contracts_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employment_id WITH =, daterange(start_date, end_date, '[)') WITH &&)
  WHERE (status = 'ACTIVE');
ALTER TABLE public.employee_contracts ADD CONSTRAINT ck_employee_contracts_dates
  CHECK ((end_date IS NULL OR end_date > start_date)
     AND (probation_end_date IS NULL OR (probation_end_date > start_date AND (end_date IS NULL OR probation_end_date <= end_date))));
ALTER TABLE public.contract_types ADD CONSTRAINT ck_contract_types_labels CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.termination_reasons ADD CONSTRAINT ck_termination_reasons_labels CHECK (jsonb_typeof(labels) = 'object');
-- Depart : sortie le lendemain du dernier jour travaille
ALTER TABLE public.employee_terminations ADD CONSTRAINT ck_employee_terminations_dates
  CHECK (termination_date = last_working_day + 1 AND (notice_date IS NULL OR notice_date <= last_working_day));
ALTER TABLE public.offboarding_tasks ADD CONSTRAINT ck_offboarding_tasks_code
  CHECK (code IN ('RETURN_EQUIPMENT', 'FINAL_SETTLEMENT', 'EXIT_INTERVIEW', 'HANDOVER'));
-- Mouvements : propositions figees ; une demande en attente reference son circuit
ALTER TABLE public.employee_movements ADD CONSTRAINT ck_employee_movements_change_set
  CHECK (jsonb_typeof(change_set) = 'object');
ALTER TABLE public.employee_movements ADD CONSTRAINT ck_employee_movements_pending
  CHECK (status <> 'PENDING_APPROVAL' OR workflow_instance_id IS NOT NULL);
-- Delegations : a autrui, periode valide, une seule active a la fois par delegant
ALTER TABLE public.delegations ADD CONSTRAINT ck_delegations_period
  CHECK (ends_at > starts_at AND from_user_id <> to_user_id);
ALTER TABLE public.delegations ADD CONSTRAINT ex_delegations_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, from_user_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (revoked_at IS NULL);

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

  -- Avenants de contrat : ajout seul (ADR-054)
  IF to_regclass('public.contract_amendments') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.contract_amendments FROM ghr_app, ghr_worker;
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
