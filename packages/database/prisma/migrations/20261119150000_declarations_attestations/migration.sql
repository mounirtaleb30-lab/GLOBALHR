-- Declarations sociales et fiscales (CNSS mensuelle, IR mensuel, etat 9421) avec cycle de
-- depot, et attestations RH parametrables avec registre des documents delivres (ADR-076).
-- CreateEnum
CREATE TYPE "PayrollDeclarationType" AS ENUM ('CNSS_MONTHLY', 'IR_MONTHLY', 'IR_ANNUAL');

-- CreateEnum
CREATE TYPE "PayrollDeclarationStatus" AS ENUM ('DRAFT', 'CHECKED', 'FILED', 'PAID');

-- CreateEnum
CREATE TYPE "AttestationCategory" AS ENUM ('WORK', 'SALARY', 'DOMICILIATION', 'EMPLOYMENT_END', 'ANNUAL_INCOME', 'OTHER');

-- CreateEnum
CREATE TYPE "AttestationRequestStatus" AS ENUM ('PENDING', 'ISSUED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "payroll_declaration_settings" (
    "tenant_id" UUID NOT NULL,
    "due_rules" JSONB NOT NULL,
    "reminder_days" SMALLINT NOT NULL DEFAULT 5,
    "templates" JSONB NOT NULL,
    "preestablished_layout" JSONB NOT NULL,
    "social_components" TEXT[],
    "tax_components" TEXT[],
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "payroll_declaration_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "payroll_declarations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type" "PayrollDeclarationType" NOT NULL,
    "period" TEXT NOT NULL,
    "version" SMALLINT NOT NULL DEFAULT 1,
    "amends_id" UUID,
    "status" "PayrollDeclarationStatus" NOT NULL DEFAULT 'DRAFT',
    "due_date" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "summary_enc" TEXT NOT NULL,
    "issues" JSONB NOT NULL,
    "preestablished_enc" TEXT,
    "source_at" TIMESTAMPTZ(6) NOT NULL,
    "template_id" UUID,
    "definition" JSONB,
    "file_name" TEXT,
    "sha256" CHAR(64),
    "byte_size" INTEGER,
    "row_count" INTEGER,
    "prepared_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prepared_by" UUID NOT NULL,
    "filed_on" DATE,
    "filed_by" UUID,
    "filing_reference" TEXT,
    "filing_comment" TEXT,
    "paid_on" DATE,
    "paid_by" UUID,
    "payment_reference" TEXT,
    "paid_amount" DECIMAL(14,2),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payroll_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "category" "AttestationCategory" NOT NULL,
    "bodies" JSONB NOT NULL,
    "self_service" BOOLEAN NOT NULL DEFAULT false,
    "needs_year" BOOLEAN NOT NULL DEFAULT false,
    "signatory_name" TEXT,
    "signatory_title" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "attestation_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestation_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "language" CHAR(2) NOT NULL,
    "year" SMALLINT,
    "comment" TEXT,
    "status" "AttestationRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_comment" TEXT,
    "document_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "attestation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attestations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "template_version" INTEGER NOT NULL,
    "employment_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "verification_hash" CHAR(64) NOT NULL,
    "language" CHAR(2) NOT NULL,
    "year" SMALLINT,
    "content_enc" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "self_service" BOOLEAN NOT NULL DEFAULT false,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issued_by" UUID NOT NULL,

    CONSTRAINT "attestations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_declarations_tenant_id_type_period_idx" ON "payroll_declarations"("tenant_id", "type", "period");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_declarations_tenant_id_id_key" ON "payroll_declarations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_declarations_company_id_type_period_version_key" ON "payroll_declarations"("company_id", "type", "period", "version");

-- CreateIndex
CREATE UNIQUE INDEX "attestation_templates_tenant_id_id_key" ON "attestation_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attestation_templates_tenant_id_code_key" ON "attestation_templates"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "attestation_requests_tenant_id_status_idx" ON "attestation_requests"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "attestation_requests_tenant_id_id_key" ON "attestation_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "attestations_tenant_id_employment_id_idx" ON "attestations"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "attestations_tenant_id_id_key" ON "attestations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attestations_tenant_id_reference_key" ON "attestations"("tenant_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "attestations_verification_hash_key" ON "attestations"("verification_hash");

-- AddForeignKey
ALTER TABLE "payroll_declaration_settings" ADD CONSTRAINT "payroll_declaration_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_declarations" ADD CONSTRAINT "payroll_declarations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_declarations" ADD CONSTRAINT "fk_payroll_declarations_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payroll_declarations" ADD CONSTRAINT "fk_payroll_declarations_amends" FOREIGN KEY ("tenant_id", "amends_id") REFERENCES "payroll_declarations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attestation_templates" ADD CONSTRAINT "attestation_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_requests" ADD CONSTRAINT "attestation_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestation_requests" ADD CONSTRAINT "fk_attestation_requests_template" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "attestation_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attestation_requests" ADD CONSTRAINT "fk_attestation_requests_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attestation_requests" ADD CONSTRAINT "fk_attestation_requests_document" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "attestations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attestations" ADD CONSTRAINT "fk_attestations_template" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "attestation_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attestations" ADD CONSTRAINT "fk_attestations_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------
-- Integrite (ADR-076)
-- ---------------------------------------------------------------------------
ALTER TABLE public.payroll_declaration_settings
  ADD CONSTRAINT ck_payroll_declaration_settings_json CHECK (
    jsonb_typeof(due_rules) = 'object' AND jsonb_typeof(templates) = 'object'
    AND jsonb_typeof(preestablished_layout) = 'object'),
  ADD CONSTRAINT ck_payroll_declaration_settings_reminder CHECK (reminder_days BETWEEN 0 AND 60);

ALTER TABLE public.payroll_declarations
  ADD CONSTRAINT ck_payroll_declarations_period CHECK (
    (type = 'IR_ANNUAL' AND period ~ '^[0-9]{4}$')
    OR (type <> 'IR_ANNUAL' AND period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')),
  ADD CONSTRAINT ck_payroll_declarations_version CHECK (
    version >= 1 AND (version = 1) = (amends_id IS NULL)),
  ADD CONSTRAINT ck_payroll_declarations_issues CHECK (jsonb_typeof(issues) = 'array'),
  ADD CONSTRAINT ck_payroll_declarations_file CHECK (
    (file_name IS NULL) = (sha256 IS NULL) AND (file_name IS NULL) = (template_id IS NULL)),
  -- Deposee : reference et date ; payee : deposee, reference, date et montant
  ADD CONSTRAINT ck_payroll_declarations_filed CHECK (
    (status IN ('FILED', 'PAID')) = (filed_on IS NOT NULL AND filed_by IS NOT NULL
                                     AND length(btrim(coalesce(filing_reference, ''))) > 0)),
  ADD CONSTRAINT ck_payroll_declarations_paid CHECK (
    (status = 'PAID') = (paid_on IS NOT NULL AND paid_by IS NOT NULL AND paid_amount IS NOT NULL
                         AND length(btrim(coalesce(payment_reference, ''))) > 0)),
  ADD CONSTRAINT ck_payroll_declarations_amount CHECK (paid_amount IS NULL OR paid_amount >= 0);

ALTER TABLE public.attestation_templates
  ADD CONSTRAINT ck_attestation_templates_bodies CHECK (
    jsonb_typeof(bodies) = 'object' AND bodies ? 'fr'),
  ADD CONSTRAINT ck_attestation_templates_version CHECK (version >= 1);

ALTER TABLE public.attestation_requests
  ADD CONSTRAINT ck_attestation_requests_language CHECK (language IN ('fr', 'en')),
  ADD CONSTRAINT ck_attestation_requests_decided CHECK (
    (status IN ('ISSUED', 'REJECTED')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  ADD CONSTRAINT ck_attestation_requests_issued CHECK ((status = 'ISSUED') = (document_id IS NOT NULL)),
  ADD CONSTRAINT ck_attestation_requests_rejected CHECK (
    status <> 'REJECTED' OR length(btrim(coalesce(decision_comment, ''))) > 0);

ALTER TABLE public.attestations
  ADD CONSTRAINT ck_attestations_language CHECK (language IN ('fr', 'en')),
  ADD CONSTRAINT ck_attestations_reference CHECK (length(btrim(reference)) >= 5);

-- Declaration deposee : contenu, montants et fichier definitifs ; seul le paiement s'ajoute
CREATE OR REPLACE FUNCTION public.ghr_payroll_declaration_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.type <> OLD.type OR NEW.period <> OLD.period
     OR NEW.version <> OLD.version OR NEW.amends_id IS DISTINCT FROM OLD.amends_id THEN
    RAISE EXCEPTION 'GHR_DECLARATION_IMMUTABLE: company, type, period and version are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('FILED', 'PAID') AND (
       NEW.summary_enc <> OLD.summary_enc OR NEW.issues <> OLD.issues
       OR NEW.preestablished_enc IS DISTINCT FROM OLD.preestablished_enc
       OR NEW.source_at <> OLD.source_at OR NEW.sha256 IS DISTINCT FROM OLD.sha256
       OR NEW.definition IS DISTINCT FROM OLD.definition
       OR NEW.filed_on IS DISTINCT FROM OLD.filed_on
       OR NEW.filing_reference IS DISTINCT FROM OLD.filing_reference
       OR (OLD.status = 'PAID' AND NEW.status <> 'PAID')
       OR (OLD.status = 'FILED' AND NEW.status NOT IN ('FILED', 'PAID'))) THEN
    RAISE EXCEPTION 'GHR_DECLARATION_FILED: a filed declaration cannot change (file an amending one)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'PAID' AND (NEW.paid_on IS DISTINCT FROM OLD.paid_on
       OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
       OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference) THEN
    RAISE EXCEPTION 'GHR_DECLARATION_PAID: the payment is recorded once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_payroll_declarations_guard
  BEFORE UPDATE ON public.payroll_declarations
  FOR EACH ROW EXECUTE FUNCTION public.ghr_payroll_declaration_guard();

CREATE OR REPLACE FUNCTION public.ghr_attestation_request_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.template_id <> OLD.template_id OR NEW.employment_id <> OLD.employment_id
     OR NEW.requested_by <> OLD.requested_by OR OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'GHR_ATTESTATION_REQUEST_DECIDED: a request is decided once'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_attestation_requests_guard
  BEFORE UPDATE ON public.attestation_requests
  FOR EACH ROW EXECUTE FUNCTION public.ghr_attestation_request_guard();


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

  -- Declarations et attestations (6.21) : gerees par l'API ; le worker n'en a pas l'usage.
  -- Rien n'est supprime ; registre des attestations en ajout seul.
  IF to_regclass('public.payroll_declarations') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_declaration_settings, public.payroll_declarations,
                  public.attestation_templates, public.attestation_requests, public.attestations
      FROM ghr_worker;
    REVOKE DELETE ON public.payroll_declaration_settings, public.payroll_declarations,
                     public.attestation_templates, public.attestation_requests FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.attestations FROM ghr_app;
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
