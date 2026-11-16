-- Entretiens et performance : grilles par population, campagnes, entretiens par etapes,
-- objectifs ponderes, plan de developpement individuel (ADR-068).
-- CreateEnum
CREATE TYPE "ReviewKind" AS ENUM ('ANNUAL', 'MID_YEAR', 'PROBATION', 'OTHER');

-- CreateEnum
CREATE TYPE "ReviewCampaignStatus" AS ENUM ('DRAFT', 'LAUNCHED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('SELF_ASSESSMENT', 'MANAGER_REVIEW', 'HR_REVIEW', 'SIGNATURE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DevelopmentActionType" AS ENUM ('TRAINING', 'COACHING', 'MENTORING', 'MOBILITY', 'PROJECT', 'OTHER');

-- CreateEnum
CREATE TYPE "DevelopmentActionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DevelopmentTrainingLink" AS ENUM ('NONE', 'CREATED', 'NO_WORKFLOW', 'MODULE_DISABLED');

-- CreateTable
CREATE TABLE "review_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "sections" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "review_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_campaigns" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "kind" "ReviewKind" NOT NULL,
    "year" INTEGER NOT NULL,
    "company_ids" UUID[],
    "hired_before" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "self_assessment" BOOLEAN NOT NULL DEFAULT true,
    "hr_review" BOOLEAN NOT NULL DEFAULT false,
    "signature" BOOLEAN NOT NULL DEFAULT true,
    "default_template_id" UUID NOT NULL,
    "populations" JSONB NOT NULL,
    "status" "ReviewCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "launched_at" TIMESTAMPTZ(6),
    "launched_by" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "review_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "sections" JSONB NOT NULL,
    "evaluator_user_id" UUID,
    "status" "ReviewStatus" NOT NULL,
    "self_answers" JSONB,
    "manager_answers" JSONB,
    "hr_comment" TEXT,
    "employee_comment" TEXT,
    "overall_rating" INTEGER,
    "objectives_score" DECIMAL(5,1),
    "self_submitted_at" TIMESTAMPTZ(6),
    "manager_submitted_at" TIMESTAMPTZ(6),
    "hr_reviewed_at" TIMESTAMPTZ(6),
    "hr_reviewed_by" UUID,
    "signed_by_employee_at" TIMESTAMPTZ(6),
    "signed_by_manager_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "objectives" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "indicator" TEXT,
    "target" TEXT,
    "weight" INTEGER NOT NULL,
    "achievement" DECIMAL(5,1),
    "review_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "objectives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "development_actions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "type" "DevelopmentActionType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "due_date" DATE,
    "course_id" UUID,
    "reason_id" UUID,
    "status" "DevelopmentActionStatus" NOT NULL DEFAULT 'PLANNED',
    "training_link" "DevelopmentTrainingLink" NOT NULL DEFAULT 'NONE',
    "training_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "development_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "review_templates_tenant_id_id_key" ON "review_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "review_templates_tenant_id_code_key" ON "review_templates"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "review_campaigns_tenant_id_id_key" ON "review_campaigns"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "review_campaigns_tenant_id_code_key" ON "review_campaigns"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "reviews_tenant_id_evaluator_user_id_status_idx" ON "reviews"("tenant_id", "evaluator_user_id", "status");

-- CreateIndex
CREATE INDEX "reviews_tenant_id_employment_id_idx" ON "reviews"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_tenant_id_id_key" ON "reviews"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_campaign_id_employment_id_key" ON "reviews"("campaign_id", "employment_id");

-- CreateIndex
CREATE INDEX "objectives_tenant_id_employment_id_year_idx" ON "objectives"("tenant_id", "employment_id", "year");

-- CreateIndex
CREATE INDEX "development_actions_tenant_id_review_id_idx" ON "development_actions"("tenant_id", "review_id");

-- CreateIndex
CREATE INDEX "development_actions_tenant_id_employment_id_idx" ON "development_actions"("tenant_id", "employment_id");

-- AddForeignKey
ALTER TABLE "review_templates" ADD CONSTRAINT "review_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_campaigns" ADD CONSTRAINT "review_campaigns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_campaigns" ADD CONSTRAINT "fk_review_campaigns_template" FOREIGN KEY ("tenant_id", "default_template_id") REFERENCES "review_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "fk_reviews_campaign" FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "review_campaigns"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "fk_reviews_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "fk_reviews_template" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "review_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "fk_reviews_evaluator" FOREIGN KEY ("tenant_id", "evaluator_user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "objectives" ADD CONSTRAINT "objectives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "objectives" ADD CONSTRAINT "fk_objectives_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "objectives" ADD CONSTRAINT "fk_objectives_review" FOREIGN KEY ("tenant_id", "review_id") REFERENCES "reviews"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "development_actions" ADD CONSTRAINT "development_actions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "development_actions" ADD CONSTRAINT "fk_development_actions_review" FOREIGN KEY ("tenant_id", "review_id") REFERENCES "reviews"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Grilles et campagnes
ALTER TABLE public.review_templates
  ADD CONSTRAINT ck_review_templates_sections CHECK (
    jsonb_typeof(sections) = 'array' AND jsonb_array_length(sections) BETWEEN 1 AND 20);
ALTER TABLE public.review_campaigns
  ADD CONSTRAINT ck_review_campaigns_year CHECK (year BETWEEN 2000 AND 2100),
  ADD CONSTRAINT ck_review_campaigns_companies CHECK (cardinality(company_ids) BETWEEN 1 AND 100),
  ADD CONSTRAINT ck_review_campaigns_populations CHECK (jsonb_typeof(populations) = 'array'),
  ADD CONSTRAINT ck_review_campaigns_launched CHECK ((status = 'DRAFT') = (launched_at IS NULL)),
  ADD CONSTRAINT ck_review_campaigns_closed CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));

-- Entretiens : appréciation 1 à 5, note des objectifs 0 à 200, fin datée
ALTER TABLE public.reviews
  ADD CONSTRAINT ck_reviews_rating CHECK (overall_rating IS NULL OR overall_rating BETWEEN 1 AND 5),
  ADD CONSTRAINT ck_reviews_score CHECK (objectives_score IS NULL OR objectives_score BETWEEN 0 AND 200),
  ADD CONSTRAINT ck_reviews_completed CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  ADD CONSTRAINT ck_reviews_cancelled CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL));
ALTER TABLE public.objectives
  ADD CONSTRAINT ck_objectives_weight CHECK (weight BETWEEN 1 AND 100),
  ADD CONSTRAINT ck_objectives_achievement CHECK (achievement IS NULL OR achievement BETWEEN 0 AND 200),
  ADD CONSTRAINT ck_objectives_title CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT ck_objectives_year CHECK (year BETWEEN 2000 AND 2101);
ALTER TABLE public.development_actions
  ADD CONSTRAINT ck_development_actions_title CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT ck_development_actions_request CHECK (
    (training_link = 'CREATED') = (training_request_id IS NOT NULL));

-- Un entretien terminé ou annulé est définitif ; ses sections ne changent jamais
CREATE OR REPLACE FUNCTION public.ghr_review_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status IN ('COMPLETED', 'CANCELLED') THEN
    RAISE EXCEPTION 'GHR_REVIEW_FROZEN: a % review cannot be modified', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sections IS DISTINCT FROM OLD.sections OR NEW.employment_id <> OLD.employment_id
     OR NEW.campaign_id <> OLD.campaign_id OR NEW.template_id <> OLD.template_id THEN
    RAISE EXCEPTION 'GHR_REVIEW_IMMUTABLE: the review template is frozen'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_reviews_guard
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.ghr_review_guard();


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
