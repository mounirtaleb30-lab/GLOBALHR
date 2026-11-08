-- CreateEnum
CREATE TYPE "LeaveCategory" AS ENUM ('ANNUAL', 'SICK', 'EXCEPTIONAL', 'UNPAID', 'RECOVERY', 'AUTHORIZATION');

-- CreateEnum
CREATE TYPE "LeaveCountMethod" AS ENUM ('WORKING_DAYS', 'CALENDAR_DAYS');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('ACCRUAL', 'CARRY_OVER', 'TAKEN', 'CANCELLED', 'ADJUSTMENT', 'EXPIRY');

-- CreateEnum
CREATE TYPE "LeaveRequestStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "establishments" ADD COLUMN     "holiday_calendar_id" UUID,
ADD COLUMN     "work_schedule_id" UUID;

-- CreateTable
CREATE TABLE "work_schedules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "day_halves" SMALLINT[],
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "work_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holiday_calendars" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "country_code" CHAR(2) NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "holiday_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "labels" JSONB NOT NULL,
    "half_day" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "category" "LeaveCategory" NOT NULL,
    "count_method" "LeaveCountMethod" NOT NULL DEFAULT 'WORKING_DAYS',
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "tracks_balance" BOOLEAN NOT NULL DEFAULT false,
    "allow_negative" BOOLEAN NOT NULL DEFAULT false,
    "allow_half_days" BOOLEAN NOT NULL DEFAULT true,
    "country_code" CHAR(2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_balances" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "balance" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "balance_id" UUID NOT NULL,
    "entry_type" "LedgerEntryType" NOT NULL,
    "quantity" DECIMAL(7,2) NOT NULL,
    "effective_date" DATE NOT NULL,
    "leave_request_id" UUID,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "leave_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "balance_id" UUID,
    "start_date" DATE NOT NULL,
    "start_afternoon" BOOLEAN NOT NULL DEFAULT false,
    "end_date" DATE NOT NULL,
    "end_morning" BOOLEAN NOT NULL DEFAULT false,
    "start_slot" INTEGER NOT NULL,
    "end_slot" INTEGER NOT NULL,
    "quantity" DECIMAL(6,2) NOT NULL,
    "status" "LeaveRequestStatus" NOT NULL,
    "reason" TEXT,
    "direct_entry" BOOLEAN NOT NULL DEFAULT false,
    "workflow_instance_id" UUID,
    "requested_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request_days" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "quantity" DECIMAL(3,2) NOT NULL,

    CONSTRAINT "leave_request_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "work_schedules_tenant_id_id_key" ON "work_schedules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "work_schedules_tenant_id_code_key" ON "work_schedules"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ux_work_schedules_default" ON "work_schedules"("tenant_id") WHERE (is_default);

-- CreateIndex
CREATE UNIQUE INDEX "holiday_calendars_tenant_id_id_key" ON "holiday_calendars"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "holiday_calendars_tenant_id_code_key" ON "holiday_calendars"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ux_holiday_calendars_default" ON "holiday_calendars"("tenant_id", "country_code") WHERE (is_default);

-- CreateIndex
CREATE UNIQUE INDEX "holidays_tenant_id_calendar_id_date_key" ON "holidays"("tenant_id", "calendar_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_tenant_id_id_key" ON "leave_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_tenant_id_code_key" ON "leave_types"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balances_tenant_id_id_key" ON "leave_balances"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_balances_tenant_id_employment_id_leave_type_id_period_key" ON "leave_balances"("tenant_id", "employment_id", "leave_type_id", "period_start");

-- CreateIndex
CREATE INDEX "leave_ledger_entries_tenant_id_balance_id_idx" ON "leave_ledger_entries"("tenant_id", "balance_id");

-- CreateIndex
CREATE INDEX "leave_requests_tenant_id_employment_id_start_date_idx" ON "leave_requests"("tenant_id", "employment_id", "start_date");

-- CreateIndex
CREATE INDEX "leave_requests_tenant_id_start_date_end_date_idx" ON "leave_requests"("tenant_id", "start_date", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_requests_tenant_id_id_key" ON "leave_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "leave_request_days_tenant_id_date_idx" ON "leave_request_days"("tenant_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_days_tenant_id_request_id_date_key" ON "leave_request_days"("tenant_id", "request_id", "date");

-- AddForeignKey
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday_calendars" ADD CONSTRAINT "holiday_calendars_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "fk_holidays_calendar" FOREIGN KEY ("tenant_id", "calendar_id") REFERENCES "holiday_calendars"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "fk_leave_balances_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_balances" ADD CONSTRAINT "fk_leave_balances_type" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "leave_ledger_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "fk_leave_ledger_balance" FOREIGN KEY ("tenant_id", "balance_id") REFERENCES "leave_balances"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "fk_leave_ledger_request" FOREIGN KEY ("tenant_id", "leave_request_id") REFERENCES "leave_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "fk_leave_requests_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "fk_leave_requests_type" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "fk_leave_requests_balance" FOREIGN KEY ("tenant_id", "balance_id") REFERENCES "leave_balances"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_request_days" ADD CONSTRAINT "leave_request_days_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_days" ADD CONSTRAINT "fk_leave_request_days_request" FOREIGN KEY ("tenant_id", "request_id") REFERENCES "leave_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "establishments" ADD CONSTRAINT "fk_establishments_work_schedule" FOREIGN KEY ("tenant_id", "work_schedule_id") REFERENCES "work_schedules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "establishments" ADD CONSTRAINT "fk_establishments_holiday_calendar" FOREIGN KEY ("tenant_id", "holiday_calendar_id") REFERENCES "holiday_calendars"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- PARTIE MANUELLE (ADR-057)
-- Horaire : 7 jours (lundi -> dimanche), 0 a 2 demi-journees, au moins une travaillee
ALTER TABLE public.work_schedules ADD CONSTRAINT ck_work_schedules_days
  CHECK (array_length(day_halves, 1) = 7 AND 0 <= ALL (day_halves) AND 2 >= ALL (day_halves)
         AND day_halves <> ARRAY[0,0,0,0,0,0,0]::smallint[] AND jsonb_typeof(labels) = 'object');
ALTER TABLE public.holiday_calendars ADD CONSTRAINT ck_holiday_calendars_labels
  CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.leave_types ADD CONSTRAINT ck_leave_types_values
  CHECK (jsonb_typeof(labels) = 'object' AND (NOT allow_negative OR tracks_balance));

-- Soldes : periode valide ; ecritures non nulles, par demi-journees
ALTER TABLE public.leave_balances ADD CONSTRAINT ck_leave_balances_period
  CHECK (period_end > period_start);
ALTER TABLE public.leave_ledger_entries ADD CONSTRAINT ck_leave_ledger_quantity
  CHECK (quantity <> 0 AND quantity * 2 = trunc(quantity * 2));

-- Demandes : creneaux en demi-journees coherents avec les dates (base 2000-01-01)
ALTER TABLE public.leave_requests ADD CONSTRAINT ck_leave_requests_slots
  CHECK (start_slot = (start_date - DATE '2000-01-01') * 2 + CASE WHEN start_afternoon THEN 1 ELSE 0 END
     AND end_slot = (end_date - DATE '2000-01-01') * 2 + CASE WHEN end_morning THEN 1 ELSE 2 END
     AND end_slot > start_slot AND quantity >= 0);
-- Une demande en validation reference son circuit
ALTER TABLE public.leave_requests ADD CONSTRAINT ck_leave_requests_pending
  CHECK (status <> 'PENDING_APPROVAL' OR workflow_instance_id IS NOT NULL);
-- Pas deux absences actives sur une meme demi-journee d'un emploi
ALTER TABLE public.leave_requests ADD CONSTRAINT ex_leave_requests_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, employment_id WITH =, int4range(start_slot, end_slot) WITH &&)
  WHERE (status IN ('PENDING_APPROVAL', 'APPROVED'));
ALTER TABLE public.leave_request_days ADD CONSTRAINT ck_leave_request_days_quantity
  CHECK (quantity IN (0.5, 1));

-- Solde denormalise = somme des ecritures, tenu par la base (l'application ne l'ecrit pas)
CREATE OR REPLACE FUNCTION public.ghr_apply_leave_entry() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $f$
BEGIN
  UPDATE public.leave_balances
     SET balance = balance + NEW.quantity
   WHERE tenant_id = NEW.tenant_id AND id = NEW.balance_id;
  RETURN NEW;
END
$f$;
REVOKE ALL ON FUNCTION public.ghr_apply_leave_entry() FROM PUBLIC;
CREATE TRIGGER trg_leave_ledger_apply
  AFTER INSERT ON public.leave_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.ghr_apply_leave_entry();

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
