-- Rappels et corrections de paie : rappels differentiels des mois clotures, bulletins
-- rectificatifs et annulations (double validation), reouverture encadree d'une periode,
-- profondeur des rappels parametrable (ADR-075).
-- CreateEnum
CREATE TYPE "PayrollRetroStatus" AS ENUM ('DETECTED', 'INCLUDED', 'EXCLUDED', 'POSTED');

-- CreateEnum
CREATE TYPE "PayrollCorrectionKind" AS ENUM ('RECTIFY', 'CANCEL');

-- CreateEnum
CREATE TYPE "PayrollCorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SETTLED');

-- CreateEnum
CREATE TYPE "PayrollReopeningStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "payroll_settings" (
    "tenant_id" UUID NOT NULL,
    "retro_months" SMALLINT NOT NULL DEFAULT 12,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "payroll_retros" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "origin_period_id" UUID NOT NULL,
    "status" "PayrollRetroStatus" NOT NULL DEFAULT 'DETECTED',
    "changes" TEXT[],
    "recomputed_enc" TEXT,
    "delta_enc" TEXT,
    "error_code" TEXT,
    "applied_run_id" UUID,
    "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" UUID,
    "comment" TEXT,
    "posted_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payroll_retros_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_corrections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "origin_period_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "kind" "PayrollCorrectionKind" NOT NULL,
    "status" "PayrollCorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "payload_enc" TEXT,
    "delta_enc" TEXT NOT NULL,
    "reference_at" TIMESTAMPTZ(6) NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_comment" TEXT,
    "settlement_period_id" UUID,
    "applied_run_id" UUID,
    "settled_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payroll_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_reopenings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "status" "PayrollReopeningStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_comment" TEXT,

    CONSTRAINT "payroll_reopenings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_retros_tenant_id_employment_id_origin_period_id_idx" ON "payroll_retros"("tenant_id", "employment_id", "origin_period_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_retros_tenant_id_id_key" ON "payroll_retros"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_retros_period_id_employment_id_origin_period_id_key" ON "payroll_retros"("period_id", "employment_id", "origin_period_id");

-- CreateIndex
CREATE INDEX "payroll_corrections_tenant_id_status_idx" ON "payroll_corrections"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "payroll_corrections_tenant_id_employment_id_origin_period_i_idx" ON "payroll_corrections"("tenant_id", "employment_id", "origin_period_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_corrections_tenant_id_id_key" ON "payroll_corrections"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_payroll_corrections_pending" ON "payroll_corrections"("origin_period_id", "employment_id") WHERE (status = 'PENDING');

-- CreateIndex
CREATE INDEX "payroll_reopenings_tenant_id_status_idx" ON "payroll_reopenings"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_reopenings_tenant_id_id_key" ON "payroll_reopenings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_payroll_reopenings_pending" ON "payroll_reopenings"("period_id") WHERE (status = 'PENDING');

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_retros" ADD CONSTRAINT "payroll_retros_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_retros" ADD CONSTRAINT "fk_payroll_retros_period" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_retros" ADD CONSTRAINT "fk_payroll_retros_origin" FOREIGN KEY ("tenant_id", "origin_period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_retros" ADD CONSTRAINT "fk_payroll_retros_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_corrections" ADD CONSTRAINT "payroll_corrections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_corrections" ADD CONSTRAINT "fk_payroll_corrections_origin" FOREIGN KEY ("tenant_id", "origin_period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_corrections" ADD CONSTRAINT "fk_payroll_corrections_settlement" FOREIGN KEY ("tenant_id", "settlement_period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_corrections" ADD CONSTRAINT "fk_payroll_corrections_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_reopenings" ADD CONSTRAINT "payroll_reopenings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_reopenings" ADD CONSTRAINT "fk_payroll_reopenings_period" FOREIGN KEY ("tenant_id", "period_id") REFERENCES "payroll_periods"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------
-- Integrite (ADR-075)
-- ---------------------------------------------------------------------------
ALTER TABLE public.payroll_settings
  ADD CONSTRAINT ck_payroll_settings_retro CHECK (retro_months BETWEEN 1 AND 36);

ALTER TABLE public.payroll_retros
  ADD CONSTRAINT ck_payroll_retros_origin CHECK (origin_period_id <> period_id),
  ADD CONSTRAINT ck_payroll_retros_changes CHECK (
    changes <@ ARRAY['RULES', 'PAY_PROFILE', 'PAY_ITEM', 'LEAVE', 'EMPLOYMENT']::text[]),
  -- Recalcul reussi (charges utiles) ou echec (code), jamais les deux
  ADD CONSTRAINT ck_payroll_retros_outcome CHECK (
    (error_code IS NULL) = (recomputed_enc IS NOT NULL AND delta_enc IS NOT NULL)),
  ADD CONSTRAINT ck_payroll_retros_decided CHECK (
    status = 'DETECTED' OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  ADD CONSTRAINT ck_payroll_retros_excluded CHECK (
    status <> 'EXCLUDED' OR length(btrim(coalesce(comment, ''))) > 0),
  ADD CONSTRAINT ck_payroll_retros_included CHECK (
    status NOT IN ('INCLUDED', 'POSTED') OR error_code IS NULL),
  ADD CONSTRAINT ck_payroll_retros_posted CHECK (
    (status = 'POSTED') = (posted_at IS NOT NULL) AND (status <> 'POSTED' OR applied_run_id IS NOT NULL));

ALTER TABLE public.payroll_corrections
  ADD CONSTRAINT ck_payroll_corrections_reason CHECK (length(btrim(reason)) >= 5),
  ADD CONSTRAINT ck_payroll_corrections_payload CHECK ((kind = 'RECTIFY') = (payload_enc IS NOT NULL)),
  ADD CONSTRAINT ck_payroll_corrections_decided CHECK (
    (status = 'PENDING') = (decided_at IS NULL AND decided_by IS NULL)),
  -- Separation des taches : la personne qui demande ne decide pas
  ADD CONSTRAINT ck_payroll_corrections_sod CHECK (decided_by IS NULL OR decided_by <> requested_by),
  ADD CONSTRAINT ck_payroll_corrections_rejected CHECK (
    status <> 'REJECTED' OR length(btrim(coalesce(decision_comment, ''))) > 0),
  ADD CONSTRAINT ck_payroll_corrections_settled CHECK (
    (status = 'SETTLED') = (settled_at IS NOT NULL)
    AND (status <> 'SETTLED' OR (settlement_period_id IS NOT NULL AND applied_run_id IS NOT NULL))
    AND (settlement_period_id IS NULL OR status IN ('APPROVED', 'SETTLED')));

ALTER TABLE public.payroll_reopenings
  ADD CONSTRAINT ck_payroll_reopenings_reason CHECK (length(btrim(reason)) >= 5),
  ADD CONSTRAINT ck_payroll_reopenings_decided CHECK (
    (status = 'PENDING') = (decided_at IS NULL AND decided_by IS NULL)),
  ADD CONSTRAINT ck_payroll_reopenings_sod CHECK (decided_by IS NULL OR decided_by <> requested_by),
  ADD CONSTRAINT ck_payroll_reopenings_rejected CHECK (
    status <> 'REJECTED' OR length(btrim(coalesce(decision_comment, ''))) > 0);

-- Rappel paye : definitif (ni modifie, ni supprime) ; seule une reouverture de la periode qui
-- l'a paye le ramene a « inclus »
CREATE OR REPLACE FUNCTION public.ghr_payroll_retro_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'POSTED' THEN
      RAISE EXCEPTION 'GHR_RETRO_POSTED: a paid back pay cannot be deleted'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.period_id <> OLD.period_id OR NEW.employment_id <> OLD.employment_id
     OR NEW.origin_period_id <> OLD.origin_period_id THEN
    RAISE EXCEPTION 'GHR_RETRO_IMMUTABLE: period, person and origin are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'POSTED' AND NOT (
       NEW.status = 'INCLUDED' AND NEW.posted_at IS NULL
       AND EXISTS (SELECT 1 FROM public.payroll_periods p WHERE p.id = OLD.period_id AND p.status = 'OPEN')
       AND NEW.recomputed_enc IS NOT DISTINCT FROM OLD.recomputed_enc
       AND NEW.delta_enc IS NOT DISTINCT FROM OLD.delta_enc) THEN
    RAISE EXCEPTION 'GHR_RETRO_POSTED: a paid back pay cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_payroll_retros_guard
  BEFORE UPDATE OR DELETE ON public.payroll_retros
  FOR EACH ROW EXECUTE FUNCTION public.ghr_payroll_retro_guard();

-- Correction : contenu fige des la demande ; decision definitive ; seule la regularisation
-- (periode, calcul, solde) evolue ensuite
CREATE OR REPLACE FUNCTION public.ghr_payroll_correction_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.kind <> OLD.kind OR NEW.origin_period_id <> OLD.origin_period_id
     OR NEW.employment_id <> OLD.employment_id OR NEW.reason <> OLD.reason
     OR NEW.payload_enc IS DISTINCT FROM OLD.payload_enc OR NEW.delta_enc <> OLD.delta_enc
     OR NEW.reference_at <> OLD.reference_at OR NEW.requested_by <> OLD.requested_by
     OR NEW.requested_at <> OLD.requested_at THEN
    RAISE EXCEPTION 'GHR_CORRECTION_IMMUTABLE: the requested correction cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'PENDING' AND (
       NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
       OR NEW.decision_comment IS DISTINCT FROM OLD.decision_comment
       OR (OLD.status = 'REJECTED' AND NEW.status <> 'REJECTED')
       OR (OLD.status IN ('APPROVED', 'SETTLED') AND NEW.status NOT IN ('APPROVED', 'SETTLED'))) THEN
    RAISE EXCEPTION 'GHR_CORRECTION_DECIDED: the decision is final'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_payroll_corrections_guard
  BEFORE UPDATE ON public.payroll_corrections
  FOR EACH ROW EXECUTE FUNCTION public.ghr_payroll_correction_guard();

CREATE OR REPLACE FUNCTION public.ghr_payroll_reopening_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.period_id <> OLD.period_id OR NEW.reason <> OLD.reason
     OR NEW.requested_by <> OLD.requested_by OR OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'GHR_REOPENING_IMMUTABLE: a reopening request is decided once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_payroll_reopenings_guard
  BEFORE UPDATE ON public.payroll_reopenings
  FOR EACH ROW EXECUTE FUNCTION public.ghr_payroll_reopening_guard();

-- Periode cloturee : immuable, SAUF reouverture approuvee (par une autre personne que le
-- demandeur) apres la derniere cloture
CREATE OR REPLACE FUNCTION public.payroll_periods_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  run record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'CLOSED' THEN
      RAISE EXCEPTION 'closed payroll periods cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.period IS DISTINCT FROM OLD.period
     OR NEW.rule_set_id IS DISTINCT FROM OLD.rule_set_id THEN
    RAISE EXCEPTION 'payroll period identity cannot change';
  END IF;
  IF OLD.status = 'CLOSED' THEN
    IF NEW.status = 'OPEN' AND EXISTS (
         SELECT 1 FROM public.payroll_reopenings o
          WHERE o.period_id = OLD.id AND o.status = 'APPROVED' AND o.decided_at >= OLD.closed_at) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'closed payroll periods are immutable';
  END IF;
  IF NEW.status = 'CLOSED' THEN
    SELECT r.period_id, r.status, r.created_by INTO run
      FROM public.payroll_runs r WHERE r.id = NEW.closed_run_id;
    IF NOT FOUND OR run.period_id <> NEW.id OR run.status <> 'COMPLETED' THEN
      RAISE EXCEPTION 'a payroll period is closed on a completed run of the period';
    END IF;
    IF run.created_by = NEW.closed_by THEN
      RAISE EXCEPTION 'the payroll period cannot be closed by the person who ran the calculation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;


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

  -- Rappels et corrections de paie (6.20) : geres par l'API ; le worker n'en a pas l'usage.
  -- Seul un rappel non paye peut etre supprime (trigger) ; parametres, corrections et
  -- demandes de reouverture jamais supprimes.
  IF to_regclass('public.payroll_retros') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_settings, public.payroll_retros, public.payroll_corrections,
                  public.payroll_reopenings FROM ghr_worker;
    REVOKE DELETE ON public.payroll_settings, public.payroll_corrections, public.payroll_reopenings
      FROM ghr_app;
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
