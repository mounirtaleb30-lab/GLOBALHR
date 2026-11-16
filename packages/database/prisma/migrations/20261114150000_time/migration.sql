-- Temps et presences : horaires et postes types, planning d'equipe, pointages (connecteurs,
-- application, manager), feuilles de temps, journees et anomalies (ADR-071).
-- CreateEnum
CREATE TYPE "TimeCaptureMode" AS ENUM ('PUNCH', 'TIMESHEET');

-- CreateEnum
CREATE TYPE "PlannedDayKind" AS ENUM ('WORK', 'REST');

-- CreateEnum
CREATE TYPE "PunchDirection" AS ENUM ('IN', 'OUT', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('CONNECTOR', 'WEB', 'MANAGER');

-- CreateEnum
CREATE TYPE "PunchStatus" AS ENUM ('VALID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TimeConnectorType" AS ENUM ('PUSH_API', 'FILE', 'PULL_API');

-- CreateEnum
CREATE TYPE "TimeConnectorIdentifier" AS ENUM ('EMPLOYEE_NUMBER', 'BADGE');

-- CreateEnum
CREATE TYPE "ConnectorRunKind" AS ENUM ('PUSH', 'FILE', 'PULL', 'TEST');

-- CreateEnum
CREATE TYPE "ConnectorRunStatus" AS ENUM ('SUCCESS', 'PARTIAL', 'FAILED', 'SIMULATED');

-- CreateEnum
CREATE TYPE "AttendanceDayStatus" AS ENUM ('OK', 'ANOMALY', 'RESOLVED', 'LEAVE', 'REST');

-- CreateEnum
CREATE TYPE "AttendanceResolution" AS ENUM ('JUSTIFIED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "TimesheetStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "time_settings" (
    "tenant_id" UUID NOT NULL,
    "web_clocking" BOOLEAN NOT NULL DEFAULT false,
    "allowed_networks" TEXT[],
    "default_schedule_id" UUID,
    "last_computed_on" DATE,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "time_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "time_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "capture_mode" "TimeCaptureMode" NOT NULL DEFAULT 'PUNCH',
    "tolerance_minutes" INTEGER NOT NULL DEFAULT 5,
    "days" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "time_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_shift_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "time_shift_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_schedule_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "time_schedule_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_planned_days" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "PlannedDayKind" NOT NULL,
    "shift_type_id" UUID,
    "start_time" TEXT,
    "end_time" TEXT,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "time_planned_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_badges" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "deactivated_at" TIMESTAMPTZ(6),

    CONSTRAINT "time_badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_connectors" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "type" "TimeConnectorType" NOT NULL,
    "identifier" "TimeConnectorIdentifier" NOT NULL,
    "company_id" UUID,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "mapping" JSONB,
    "pull" JSONB,
    "secret_enc" TEXT,
    "ingest_key_hash" BYTEA,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "cursor" TIMESTAMPTZ(6),
    "next_pull_at" TIMESTAMPTZ(6),
    "lease_until" TIMESTAMPTZ(6),
    "lease_owner" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "time_connectors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_connector_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "connector_id" UUID NOT NULL,
    "kind" "ConnectorRunKind" NOT NULL,
    "status" "ConnectorRunStatus" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "received" INTEGER NOT NULL DEFAULT 0,
    "accepted" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "file_name" TEXT,
    "details" JSONB,
    "created_by" UUID,

    CONSTRAINT "time_connector_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_punches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL,
    "local_date" DATE NOT NULL,
    "local_minutes" INTEGER NOT NULL,
    "direction" "PunchDirection" NOT NULL,
    "source" "PunchSource" NOT NULL,
    "status" "PunchStatus" NOT NULL DEFAULT 'VALID',
    "connector_id" UUID,
    "run_id" UUID,
    "dedup_key" TEXT,
    "device_id" TEXT,
    "ip" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "time_punches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_days" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "planned_minutes" INTEGER NOT NULL,
    "worked_minutes" INTEGER NOT NULL,
    "anomalies" JSONB NOT NULL,
    "status" "AttendanceDayStatus" NOT NULL,
    "resolution" "AttendanceResolution",
    "resolution_comment" TEXT,
    "resolved_at" TIMESTAMPTZ(6),
    "resolved_by" UUID,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_timesheets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "days" JSONB NOT NULL,
    "comment" TEXT,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "time_timesheets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "time_schedules_tenant_id_id_key" ON "time_schedules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "time_schedules_tenant_id_code_key" ON "time_schedules"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "time_shift_types_tenant_id_id_key" ON "time_shift_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "time_shift_types_tenant_id_code_key" ON "time_shift_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "time_schedule_assignments_tenant_id_employment_id_idx" ON "time_schedule_assignments"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "time_schedule_assignments_employment_id_valid_from_key" ON "time_schedule_assignments"("employment_id", "valid_from");

-- CreateIndex
CREATE INDEX "time_planned_days_tenant_id_date_idx" ON "time_planned_days"("tenant_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "time_planned_days_employment_id_date_key" ON "time_planned_days"("employment_id", "date");

-- CreateIndex
CREATE INDEX "time_badges_tenant_id_employment_id_idx" ON "time_badges"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_time_badges_active_code" ON "time_badges"("tenant_id", "code") WHERE (is_active);

-- CreateIndex
CREATE UNIQUE INDEX "time_connectors_ingest_key_hash_key" ON "time_connectors"("ingest_key_hash");

-- CreateIndex
CREATE INDEX "time_connectors_next_pull_at_idx" ON "time_connectors"("next_pull_at");

-- CreateIndex
CREATE UNIQUE INDEX "time_connectors_tenant_id_id_key" ON "time_connectors"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "time_connectors_tenant_id_code_key" ON "time_connectors"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "time_connector_runs_tenant_id_connector_id_started_at_idx" ON "time_connector_runs"("tenant_id", "connector_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "time_connector_runs_tenant_id_id_key" ON "time_connector_runs"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "time_punches_tenant_id_employment_id_local_date_idx" ON "time_punches"("tenant_id", "employment_id", "local_date");

-- CreateIndex
CREATE UNIQUE INDEX "ux_time_punches_dedup" ON "time_punches"("connector_id", "dedup_key") WHERE (dedup_key IS NOT NULL);

-- CreateIndex
CREATE INDEX "time_days_tenant_id_date_status_idx" ON "time_days"("tenant_id", "date", "status");

-- CreateIndex
CREATE UNIQUE INDEX "time_days_employment_id_date_key" ON "time_days"("employment_id", "date");

-- CreateIndex
CREATE INDEX "time_timesheets_tenant_id_status_idx" ON "time_timesheets"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "time_timesheets_employment_id_week_start_key" ON "time_timesheets"("employment_id", "week_start");

-- AddForeignKey
ALTER TABLE "time_settings" ADD CONSTRAINT "time_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_settings" ADD CONSTRAINT "fk_time_settings_default_schedule" FOREIGN KEY ("tenant_id", "default_schedule_id") REFERENCES "time_schedules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_schedules" ADD CONSTRAINT "time_schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_shift_types" ADD CONSTRAINT "time_shift_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_schedule_assignments" ADD CONSTRAINT "time_schedule_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_schedule_assignments" ADD CONSTRAINT "fk_time_schedule_assignments_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_schedule_assignments" ADD CONSTRAINT "fk_time_schedule_assignments_schedule" FOREIGN KEY ("tenant_id", "schedule_id") REFERENCES "time_schedules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_planned_days" ADD CONSTRAINT "time_planned_days_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_planned_days" ADD CONSTRAINT "fk_time_planned_days_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_planned_days" ADD CONSTRAINT "fk_time_planned_days_shift_type" FOREIGN KEY ("tenant_id", "shift_type_id") REFERENCES "time_shift_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_badges" ADD CONSTRAINT "time_badges_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_badges" ADD CONSTRAINT "fk_time_badges_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_connectors" ADD CONSTRAINT "time_connectors_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_connectors" ADD CONSTRAINT "fk_time_connectors_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_connector_runs" ADD CONSTRAINT "time_connector_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_connector_runs" ADD CONSTRAINT "fk_time_connector_runs_connector" FOREIGN KEY ("tenant_id", "connector_id") REFERENCES "time_connectors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "time_punches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "fk_time_punches_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "fk_time_punches_connector" FOREIGN KEY ("tenant_id", "connector_id") REFERENCES "time_connectors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_punches" ADD CONSTRAINT "fk_time_punches_run" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "time_connector_runs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_days" ADD CONSTRAINT "time_days_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_days" ADD CONSTRAINT "fk_time_days_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "time_timesheets" ADD CONSTRAINT "time_timesheets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_timesheets" ADD CONSTRAINT "fk_time_timesheets_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------
-- Controles (ADR-071)
-- ---------------------------------------------------------------------------
ALTER TABLE public.time_settings
  ADD CONSTRAINT ck_time_settings_networks CHECK (cardinality(allowed_networks) <= 50);
ALTER TABLE public.time_schedules
  ADD CONSTRAINT ck_time_schedules_tolerance CHECK (tolerance_minutes BETWEEN 0 AND 120),
  ADD CONSTRAINT ck_time_schedules_days CHECK (jsonb_typeof(days) = 'array' AND jsonb_array_length(days) = 7);
ALTER TABLE public.time_shift_types
  ADD CONSTRAINT ck_time_shift_types_range CHECK (
    start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND end_time > start_time AND break_minutes BETWEEN 0 AND 480);
ALTER TABLE public.time_schedule_assignments
  ADD CONSTRAINT ck_time_schedule_assignments_dates CHECK (valid_to IS NULL OR valid_to > valid_from);
-- Jour travaille : plage horaire valide ; repos : aucune heure
ALTER TABLE public.time_planned_days
  ADD CONSTRAINT ck_time_planned_days_range CHECK (
    (kind = 'REST' AND start_time IS NULL AND end_time IS NULL)
    OR (kind = 'WORK' AND start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time > start_time)),
  ADD CONSTRAINT ck_time_planned_days_break CHECK (break_minutes BETWEEN 0 AND 480);
ALTER TABLE public.time_badges
  ADD CONSTRAINT ck_time_badges_deactivated CHECK (is_active = (deactivated_at IS NULL));
ALTER TABLE public.time_connectors
  ADD CONSTRAINT ck_time_connectors_config CHECK (
    (type = 'PUSH_API' OR mapping IS NOT NULL) AND (type <> 'PULL_API' OR pull IS NOT NULL));
ALTER TABLE public.time_connector_runs
  ADD CONSTRAINT ck_time_connector_runs_counts CHECK (
    received >= 0 AND accepted >= 0 AND duplicates >= 0 AND rejected >= 0);
-- Pointage : minute locale valide ; saisie du manager motivee ; annulation motivee
ALTER TABLE public.time_punches
  ADD CONSTRAINT ck_time_punches_minutes CHECK (local_minutes BETWEEN 0 AND 1439),
  ADD CONSTRAINT ck_time_punches_manager CHECK (source <> 'MANAGER' OR length(btrim(coalesce(reason, ''))) > 0),
  ADD CONSTRAINT ck_time_punches_connector CHECK ((source = 'CONNECTOR') = (connector_id IS NOT NULL)),
  ADD CONSTRAINT ck_time_punches_cancelled CHECK (
    (status = 'CANCELLED') = (cancelled_at IS NOT NULL AND length(btrim(coalesce(cancel_reason, ''))) > 0));
ALTER TABLE public.time_days
  ADD CONSTRAINT ck_time_days_minutes CHECK (planned_minutes BETWEEN 0 AND 1440 AND worked_minutes BETWEEN 0 AND 1440),
  ADD CONSTRAINT ck_time_days_anomalies CHECK (jsonb_typeof(anomalies) = 'array'),
  ADD CONSTRAINT ck_time_days_resolution CHECK (
    (status = 'RESOLVED') = (resolution IS NOT NULL AND resolved_at IS NOT NULL
                             AND length(btrim(coalesce(resolution_comment, ''))) > 0));
ALTER TABLE public.time_timesheets
  ADD CONSTRAINT ck_time_timesheets_monday CHECK (extract(isodow FROM week_start) = 1),
  ADD CONSTRAINT ck_time_timesheets_days CHECK (jsonb_typeof(days) = 'object'),
  ADD CONSTRAINT ck_time_timesheets_submitted CHECK (status = 'DRAFT' OR submitted_at IS NOT NULL),
  ADD CONSTRAINT ck_time_timesheets_decided CHECK (
    (status IN ('APPROVED', 'REJECTED')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL));

-- Un pointage ne change jamais : seule son annulation (statut, auteur, motif) est permise
CREATE OR REPLACE FUNCTION public.ghr_time_punch_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'GHR_PUNCH_FROZEN: a cancelled punch cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.employment_id <> OLD.employment_id OR NEW.at <> OLD.at OR NEW.direction <> OLD.direction
     OR NEW.source <> OLD.source OR NEW.local_date <> OLD.local_date
     OR NEW.local_minutes <> OLD.local_minutes
     OR NEW.connector_id IS DISTINCT FROM OLD.connector_id
     OR NEW.dedup_key IS DISTINCT FROM OLD.dedup_key OR NEW.reason IS DISTINCT FROM OLD.reason THEN
    RAISE EXCEPTION 'GHR_PUNCH_IMMUTABLE: punches are never modified (cancel and re-enter)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_time_punches_guard
  BEFORE UPDATE ON public.time_punches
  FOR EACH ROW EXECUTE FUNCTION public.ghr_time_punch_guard();

-- Feuille de temps validee : definitive
CREATE OR REPLACE FUNCTION public.ghr_time_timesheet_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'GHR_TIMESHEET_FROZEN: an approved timesheet cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.employment_id <> OLD.employment_id OR NEW.week_start <> OLD.week_start THEN
    RAISE EXCEPTION 'GHR_TIMESHEET_IMMUTABLE: person and week are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_time_timesheets_guard
  BEFORE UPDATE ON public.time_timesheets
  FOR EACH ROW EXECUTE FUNCTION public.ghr_time_timesheet_guard();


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
                failed_login_count, must_change_password, version, created_at, updated_at, created_by)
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
    IF to_regclass('public.employee_pay_items') IS NOT NULL THEN
      REVOKE ALL ON public.employee_pay_items FROM ghr_worker;
    END IF;
    IF to_regclass('public.payslip_templates') IS NOT NULL THEN
      REVOKE ALL ON public.payslip_templates FROM ghr_worker;
    END IF;
    REVOKE DELETE ON public.payroll_rule_sets FROM ghr_app;
  END IF;

  -- Paie reelle (6.10) : calculee par l'API (le worker ne detient pas les cles de donnees) ;
  -- resultats en ajout seul ; periodes, calculs et cumuls jamais supprimes
  IF to_regclass('public.payroll_runs') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_periods, public.payroll_variables, public.payroll_runs,
                  public.payroll_results, public.payroll_cumulatives FROM ghr_worker;
    REVOKE UPDATE, DELETE ON public.payroll_results FROM ghr_app;
    REVOKE DELETE ON public.payroll_periods, public.payroll_runs, public.payroll_cumulatives FROM ghr_app;
  END IF;

  -- Coordonnees bancaires et exports de paie (6.12) : geres par l'API seule ; comptes jamais
  -- supprimes (trigger) ; journal des fichiers produits en ajout seul
  IF to_regclass('public.payroll_exports') IS NOT NULL THEN
    REVOKE ALL ON public.employee_bank_accounts, public.payroll_export_templates,
                  public.payroll_exports FROM ghr_worker;
    REVOKE DELETE ON public.employee_bank_accounts FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.payroll_exports FROM ghr_app;
  END IF;

  -- Notifications (6.13) : gerees par l'API ; le worker n'en a pas l'usage (contenu des
  -- e-mails chiffre). Relances en ajout seul. Le SuperAdmin met en file l'e-mail d'invitation
  -- d'un administrateur client (textes du client lus, file en ajout seul pour lui).
  IF to_regclass('public.email_messages') IS NOT NULL THEN
    REVOKE ALL ON public.notifications, public.notification_templates, public.notification_preferences,
                  public.notification_settings, public.workflow_task_reminders,
                  public.email_messages FROM ghr_worker;
    REVOKE UPDATE, DELETE ON public.workflow_task_reminders FROM ghr_app;
    GRANT SELECT ON public.notification_templates TO ghr_platform;
    GRANT INSERT ON public.email_messages TO ghr_platform;
  END IF;

  -- Formation et competences (6.14) : gerees par l'API ; le worker n'en a pas l'usage.
  -- Sessions, inscriptions, demandes et evaluations ne sont jamais supprimees (annulation).
  IF to_regclass('public.training_sessions') IS NOT NULL THEN
    REVOKE ALL ON public.training_domains, public.training_providers, public.training_reasons,
                  public.training_questionnaires, public.skill_categories, public.skills,
                  public.training_courses, public.training_course_skills, public.training_sessions,
                  public.training_participants, public.training_requests, public.training_plans,
                  public.training_evaluations, public.employee_skills, public.training_settings
      FROM ghr_worker;
    REVOKE DELETE ON public.training_sessions, public.training_participants,
                     public.training_requests, public.training_evaluations FROM ghr_app;
  END IF;

  -- Entretiens et performance (6.15) : geres par l'API ; le worker n'en a pas l'usage.
  -- Campagnes, entretiens et actions de developpement jamais supprimes.
  IF to_regclass('public.reviews') IS NOT NULL THEN
    REVOKE ALL ON public.review_templates, public.review_campaigns, public.reviews,
                  public.objectives, public.development_actions FROM ghr_worker;
    REVOKE DELETE ON public.review_campaigns, public.reviews, public.development_actions FROM ghr_app;
  END IF;

  -- Carriere et talents (6.16) : geres par l'API ; le worker n'en a pas l'usage.
  -- Revues, positionnements, postes, viviers, souhaits et feedbacks jamais supprimes
  -- (cloture, retrait, annulation) ; seul un successeur peut etre retire d'un plan.
  IF to_regclass('public.talent_assessments') IS NOT NULL THEN
    REVOKE ALL ON public.talent_settings, public.talent_review_sessions, public.talent_assessments,
                  public.positions, public.succession_candidates, public.talent_pools,
                  public.talent_pool_members, public.mobility_wishes, public.feedback_templates,
                  public.feedback_requests, public.feedback_respondents FROM ghr_worker;
    REVOKE DELETE ON public.talent_review_sessions, public.talent_assessments, public.positions,
                     public.talent_pools, public.talent_pool_members, public.mobility_wishes,
                     public.feedback_templates, public.feedback_requests, public.feedback_respondents
      FROM ghr_app;
  END IF;

  -- Temps et presences (6.17) : geres par l'API ; le worker n'en a pas l'usage.
  -- Pointages, journees, feuilles de temps, connecteurs et journaux jamais supprimes
  -- (annulation motivee) ; seul un ajustement de planning peut etre retire (retour a l'horaire).
  IF to_regclass('public.time_punches') IS NOT NULL THEN
    REVOKE ALL ON public.time_settings, public.time_schedules, public.time_shift_types,
                  public.time_schedule_assignments, public.time_planned_days, public.time_badges,
                  public.time_connectors, public.time_connector_runs, public.time_punches,
                  public.time_days, public.time_timesheets FROM ghr_worker;
    REVOKE DELETE ON public.time_schedules, public.time_shift_types, public.time_schedule_assignments,
                     public.time_badges, public.time_connectors, public.time_connector_runs,
                     public.time_punches, public.time_days, public.time_timesheets FROM ghr_app;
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
