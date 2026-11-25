-- Heures supplementaires : parametres, demandes prealables, semaines detectees (seuil
-- hebdomadaire, nuit, repos et feries), validation, compensation en paie ou en repos,
-- alertes de contingent annuel (ADR-074).
-- CreateEnum
CREATE TYPE "OvertimeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OvertimeWeekStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OvertimeCompensation" AS ENUM ('PAY', 'REST');

-- CreateEnum
CREATE TYPE "OvertimeCapLevel" AS ENUM ('WARNING', 'EXCEEDED');

-- AlterTable
ALTER TABLE "time_schedules" ADD COLUMN     "overtime_threshold_minutes" INTEGER;

-- CreateTable
CREATE TABLE "overtime_settings" (
    "tenant_id" UUID NOT NULL,
    "weekly_threshold_minutes" INTEGER NOT NULL DEFAULT 2640,
    "night_start" INTEGER NOT NULL DEFAULT 1260,
    "night_end" INTEGER NOT NULL DEFAULT 360,
    "categories" JSONB NOT NULL,
    "auto_approve_authorized" BOOLEAN NOT NULL DEFAULT true,
    "default_compensation" "OvertimeCompensation" NOT NULL DEFAULT 'PAY',
    "rest_leave_type_id" UUID,
    "rest_minutes_per_day" INTEGER NOT NULL DEFAULT 480,
    "rest_with_premium" BOOLEAN NOT NULL DEFAULT false,
    "annual_cap_minutes" INTEGER DEFAULT 4800,
    "cap_alert_percent" INTEGER NOT NULL DEFAULT 80,
    "max_daily_minutes" INTEGER DEFAULT 600,
    "max_weekly_minutes" INTEGER,
    "min_rest_minutes" INTEGER DEFAULT 660,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "overtime_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "overtime_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "OvertimeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "overtime_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_weeks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "period" CHAR(7) NOT NULL,
    "days" JSONB NOT NULL,
    "worked_minutes" INTEGER NOT NULL,
    "day_minutes" INTEGER NOT NULL,
    "night_minutes" INTEGER NOT NULL,
    "rest_day_minutes" INTEGER NOT NULL,
    "rest_night_minutes" INTEGER NOT NULL,
    "total_minutes" INTEGER NOT NULL,
    "authorized_minutes" INTEGER NOT NULL DEFAULT 0,
    "alerts" JSONB NOT NULL,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "status" "OvertimeWeekStatus" NOT NULL DEFAULT 'PENDING',
    "auto_approved" BOOLEAN NOT NULL DEFAULT false,
    "approved_day" INTEGER,
    "approved_night" INTEGER,
    "approved_rest_day" INTEGER,
    "approved_rest_night" INTEGER,
    "compensation" "OvertimeCompensation",
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "decision_comment" TEXT,
    "payroll_period_id" UUID,
    "transferred_at" TIMESTAMPTZ(6),
    "leave_ledger_entry_id" UUID,
    "rest_days" DECIMAL(6,2),
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "overtime_weeks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_cap_alerts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "year" SMALLINT NOT NULL,
    "level" "OvertimeCapLevel" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "overtime_cap_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "overtime_requests_tenant_id_status_idx" ON "overtime_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "overtime_requests_employment_id_date_idx" ON "overtime_requests"("employment_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_requests_tenant_id_id_key" ON "overtime_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "overtime_weeks_tenant_id_status_idx" ON "overtime_weeks"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "overtime_weeks_tenant_id_period_idx" ON "overtime_weeks"("tenant_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_weeks_tenant_id_id_key" ON "overtime_weeks"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_weeks_employment_id_week_start_key" ON "overtime_weeks"("employment_id", "week_start");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_cap_alerts_employment_id_year_level_key" ON "overtime_cap_alerts"("employment_id", "year", "level");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_entries_tenant_id_id_key" ON "leave_ledger_entries"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "overtime_settings" ADD CONSTRAINT "overtime_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_settings" ADD CONSTRAINT "fk_overtime_settings_rest_leave_type" FOREIGN KEY ("tenant_id", "rest_leave_type_id") REFERENCES "leave_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_requests" ADD CONSTRAINT "fk_overtime_requests_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "overtime_weeks" ADD CONSTRAINT "overtime_weeks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_weeks" ADD CONSTRAINT "fk_overtime_weeks_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "overtime_weeks" ADD CONSTRAINT "fk_overtime_weeks_payroll_period" FOREIGN KEY ("tenant_id", "payroll_period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "overtime_weeks" ADD CONSTRAINT "fk_overtime_weeks_ledger_entry" FOREIGN KEY ("tenant_id", "leave_ledger_entry_id") REFERENCES "leave_ledger_entries"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "overtime_cap_alerts" ADD CONSTRAINT "overtime_cap_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_cap_alerts" ADD CONSTRAINT "fk_overtime_cap_alerts_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------
-- Integrite (ADR-074)
-- ---------------------------------------------------------------------------
ALTER TABLE public.time_schedules
  ADD CONSTRAINT ck_time_schedules_overtime_threshold CHECK (
    overtime_threshold_minutes IS NULL OR overtime_threshold_minutes BETWEEN 60 AND 4800);
ALTER TABLE public.overtime_settings
  ADD CONSTRAINT ck_overtime_settings_threshold CHECK (weekly_threshold_minutes BETWEEN 60 AND 4800),
  ADD CONSTRAINT ck_overtime_settings_night CHECK (
    night_start BETWEEN 0 AND 1439 AND night_end BETWEEN 0 AND 1439 AND night_start <> night_end),
  ADD CONSTRAINT ck_overtime_settings_categories CHECK (
    jsonb_typeof(categories) = 'object' AND categories ?& ARRAY['DAY', 'NIGHT', 'REST_DAY', 'REST_NIGHT']),
  ADD CONSTRAINT ck_overtime_settings_rest CHECK (rest_minutes_per_day BETWEEN 60 AND 1440),
  ADD CONSTRAINT ck_overtime_settings_cap CHECK (
    (annual_cap_minutes IS NULL OR annual_cap_minutes > 0) AND cap_alert_percent BETWEEN 10 AND 100),
  ADD CONSTRAINT ck_overtime_settings_controls CHECK (
    (max_daily_minutes IS NULL OR max_daily_minutes BETWEEN 60 AND 1440)
    AND (max_weekly_minutes IS NULL OR max_weekly_minutes BETWEEN 60 AND 10080)
    AND (min_rest_minutes IS NULL OR min_rest_minutes BETWEEN 60 AND 1440));
ALTER TABLE public.overtime_requests
  ADD CONSTRAINT ck_overtime_requests_minutes CHECK (minutes BETWEEN 15 AND 720),
  ADD CONSTRAINT ck_overtime_requests_reason CHECK (length(btrim(reason)) >= 3),
  ADD CONSTRAINT ck_overtime_requests_decided CHECK (
    (status IN ('APPROVED', 'REJECTED')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  ADD CONSTRAINT ck_overtime_requests_rejected CHECK (
    status <> 'REJECTED' OR length(btrim(coalesce(decision_comment, ''))) > 0);
ALTER TABLE public.overtime_weeks
  ADD CONSTRAINT ck_overtime_weeks_monday CHECK (extract(isodow FROM week_start) = 1),
  ADD CONSTRAINT ck_overtime_weeks_period CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT ck_overtime_weeks_json CHECK (jsonb_typeof(days) = 'array' AND jsonb_typeof(alerts) = 'array'),
  ADD CONSTRAINT ck_overtime_weeks_minutes CHECK (
    worked_minutes >= 0 AND day_minutes >= 0 AND night_minutes >= 0 AND rest_day_minutes >= 0
    AND rest_night_minutes >= 0 AND authorized_minutes >= 0
    AND total_minutes = day_minutes + night_minutes + rest_day_minutes + rest_night_minutes),
  -- Minutes retenues : renseignees pour une semaine validee, au plus les minutes detectees
  ADD CONSTRAINT ck_overtime_weeks_approved CHECK (
    (status = 'APPROVED') = (approved_day IS NOT NULL AND approved_night IS NOT NULL
                             AND approved_rest_day IS NOT NULL AND approved_rest_night IS NOT NULL
                             AND compensation IS NOT NULL)
    AND (approved_day IS NULL OR approved_day BETWEEN 0 AND day_minutes)
    AND (approved_night IS NULL OR approved_night BETWEEN 0 AND night_minutes)
    AND (approved_rest_day IS NULL OR approved_rest_day BETWEEN 0 AND rest_day_minutes)
    AND (approved_rest_night IS NULL OR approved_rest_night BETWEEN 0 AND rest_night_minutes)),
  ADD CONSTRAINT ck_overtime_weeks_decided CHECK (
    status = 'PENDING' OR (decided_at IS NOT NULL AND (auto_approved OR decided_by IS NOT NULL))),
  ADD CONSTRAINT ck_overtime_weeks_rejected CHECK (
    status <> 'REJECTED' OR length(btrim(coalesce(decision_comment, ''))) > 0),
  -- Paie : semaine validee et payee ; repos : semaine validee en repos, jours credites
  ADD CONSTRAINT ck_overtime_weeks_payroll CHECK (
    payroll_period_id IS NULL OR (status = 'APPROVED' AND compensation = 'PAY' AND transferred_at IS NOT NULL)),
  ADD CONSTRAINT ck_overtime_weeks_rest CHECK (
    leave_ledger_entry_id IS NULL OR (status = 'APPROVED' AND compensation = 'REST' AND rest_days IS NOT NULL));

-- Semaine envoyee en paie ou creditee en repos : decision et compensation definitives
CREATE OR REPLACE FUNCTION public.ghr_overtime_week_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.employment_id <> OLD.employment_id OR NEW.week_start <> OLD.week_start THEN
    RAISE EXCEPTION 'GHR_OVERTIME_IMMUTABLE: person and week are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.payroll_period_id IS NOT NULL OR OLD.leave_ledger_entry_id IS NOT NULL)
     AND (NEW.status IS DISTINCT FROM OLD.status
          OR NEW.compensation IS DISTINCT FROM OLD.compensation
          OR NEW.approved_day IS DISTINCT FROM OLD.approved_day
          OR NEW.approved_night IS DISTINCT FROM OLD.approved_night
          OR NEW.approved_rest_day IS DISTINCT FROM OLD.approved_rest_day
          OR NEW.approved_rest_night IS DISTINCT FROM OLD.approved_rest_night
          OR NEW.payroll_period_id IS DISTINCT FROM OLD.payroll_period_id
          OR NEW.leave_ledger_entry_id IS DISTINCT FROM OLD.leave_ledger_entry_id
          OR NEW.rest_days IS DISTINCT FROM OLD.rest_days) THEN
    RAISE EXCEPTION 'GHR_OVERTIME_LOCKED: overtime sent to payroll or credited as time off cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_overtime_weeks_guard
  BEFORE UPDATE ON public.overtime_weeks
  FOR EACH ROW EXECUTE FUNCTION public.ghr_overtime_week_guard();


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

  -- Recrutement (6.18) : gere par l'API ; le worker n'en a pas l'usage. Rien n'est supprime
  -- (anonymisation a echeance) ; historique des candidatures et evaluations en ajout seul.
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    REVOKE ALL ON public.recruitment_settings, public.job_requisitions, public.job_openings,
                  public.candidates, public.job_applications, public.application_events,
                  public.interviews, public.interview_evaluations, public.job_offers FROM ghr_worker;
    REVOKE DELETE ON public.recruitment_settings, public.job_requisitions, public.job_openings,
                     public.candidates, public.job_applications, public.interviews,
                     public.job_offers FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.application_events, public.interview_evaluations FROM ghr_app;
  END IF;

  -- Heures supplementaires (6.19) : gerees par l'API ; le worker n'en a pas l'usage. Rien
  -- n'est supprime (annulation, refus) ; alertes de contingent en ajout seul.
  IF to_regclass('public.overtime_weeks') IS NOT NULL THEN
    REVOKE ALL ON public.overtime_settings, public.overtime_requests, public.overtime_weeks,
                  public.overtime_cap_alerts FROM ghr_worker;
    REVOKE DELETE ON public.overtime_settings, public.overtime_requests, public.overtime_weeks
      FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.overtime_cap_alerts FROM ghr_app;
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
