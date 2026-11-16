-- Carriere et talents : revues des talents par comite (matrice 9 cases), postes nominatifs et
-- successions, viviers, souhaits de mobilite, feedback 360 anonymise (ADR-070).
-- CreateEnum
CREATE TYPE "TalentSessionStatus" AS ENUM ('DRAFT', 'PROPOSALS', 'CALIBRATION', 'CLOSED');

-- CreateEnum
CREATE TYPE "TalentAssessmentStatus" AS ENUM ('PENDING', 'PROPOSED', 'CALIBRATED');

-- CreateEnum
CREATE TYPE "TalentRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "SuccessionReadiness" AS ENUM ('NOW', 'ONE_TWO_YEARS', 'THREE_FIVE_YEARS');

-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "MobilityType" AS ENUM ('FUNCTIONAL', 'GEOGRAPHIC', 'BOTH');

-- CreateEnum
CREATE TYPE "MobilityHorizon" AS ENUM ('NOW', 'ONE_YEAR', 'TWO_YEARS', 'LATER');

-- CreateEnum
CREATE TYPE "MobilityWishStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "FeedbackRelationship" AS ENUM ('SELF', 'MANAGER', 'PEER', 'DIRECT_REPORT', 'INTERNAL_CLIENT');

-- CreateEnum
CREATE TYPE "FeedbackRequestStatus" AS ENUM ('OPEN', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FeedbackRespondentStatus" AS ENUM ('PENDING', 'SUBMITTED', 'DECLINED');

-- CreateTable
CREATE TABLE "talent_settings" (
    "tenant_id" UUID NOT NULL,
    "criteria" JSONB NOT NULL,
    "anonymity_threshold" INTEGER NOT NULL DEFAULT 3,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "talent_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "talent_review_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "company_ids" UUID[],
    "org_unit_id" UUID,
    "due_date" DATE,
    "status" "TalentSessionStatus" NOT NULL DEFAULT 'DRAFT',
    "criteria" JSONB,
    "committee_user_ids" UUID[],
    "launched_at" TIMESTAMPTZ(6),
    "launched_by" UUID,
    "calibration_started_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "talent_review_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_assessments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "proposer_user_id" UUID,
    "status" "TalentAssessmentStatus" NOT NULL DEFAULT 'PENDING',
    "review_id" UUID,
    "review_rating" INTEGER,
    "suggested_performance" INTEGER,
    "performance_override" INTEGER,
    "override_reason" TEXT,
    "criteria_scores" JSONB,
    "proposed_performance" INTEGER,
    "proposed_potential" INTEGER,
    "flight_risk" "TalentRiskLevel",
    "departure_impact" "TalentRiskLevel",
    "comment" TEXT,
    "proposed_at" TIMESTAMPTZ(6),
    "proposed_by" UUID,
    "final_performance" INTEGER,
    "final_potential" INTEGER,
    "calibration_comment" TEXT,
    "calibrated_at" TIMESTAMPTZ(6),
    "calibrated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "talent_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "positions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "company_id" UUID NOT NULL,
    "job_id" UUID,
    "org_unit_id" UUID,
    "incumbent_employment_id" UUID,
    "is_key" BOOLEAN NOT NULL DEFAULT false,
    "key_reason" TEXT,
    "status" "PositionStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "succession_candidates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "readiness" "SuccessionReadiness" NOT NULL,
    "rank" INTEGER NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "succession_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_pools" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "talent_pools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "talent_pool_members" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "pool_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "reason" TEXT,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "added_by" UUID,
    "removed_at" TIMESTAMPTZ(6),
    "removed_by" UUID,

    CONSTRAINT "talent_pool_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobility_wishes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "type" "MobilityType" NOT NULL,
    "job_id" UUID,
    "target_text" TEXT,
    "location" TEXT,
    "horizon" "MobilityHorizon" NOT NULL,
    "comment" TEXT,
    "status" "MobilityWishStatus" NOT NULL DEFAULT 'ACTIVE',
    "manager_comment" TEXT,
    "manager_comment_by" UUID,
    "withdrawn_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mobility_wishes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "questions" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "feedback_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "subject_employment_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "questions" JSONB NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "FeedbackRequestStatus" NOT NULL DEFAULT 'OPEN',
    "anonymity_threshold" INTEGER NOT NULL,
    "requested_by" UUID NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "feedback_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback_respondents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "relationship" "FeedbackRelationship" NOT NULL,
    "status" "FeedbackRespondentStatus" NOT NULL DEFAULT 'PENDING',
    "answers" JSONB,
    "submitted_at" TIMESTAMPTZ(6),
    "declined_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "feedback_respondents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "talent_review_sessions_tenant_id_status_idx" ON "talent_review_sessions"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "talent_review_sessions_tenant_id_id_key" ON "talent_review_sessions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "talent_assessments_tenant_id_employment_id_idx" ON "talent_assessments"("tenant_id", "employment_id");

-- CreateIndex
CREATE INDEX "talent_assessments_tenant_id_proposer_user_id_idx" ON "talent_assessments"("tenant_id", "proposer_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "talent_assessments_session_id_employment_id_key" ON "talent_assessments"("session_id", "employment_id");

-- CreateIndex
CREATE INDEX "positions_tenant_id_company_id_idx" ON "positions"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "positions_tenant_id_id_key" ON "positions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "positions_tenant_id_code_key" ON "positions"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ux_positions_one_active_incumbent" ON "positions"("tenant_id", "incumbent_employment_id") WHERE (status = 'ACTIVE' AND incumbent_employment_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "succession_candidates_tenant_id_employment_id_idx" ON "succession_candidates"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "succession_candidates_position_id_employment_id_key" ON "succession_candidates"("position_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "talent_pools_tenant_id_id_key" ON "talent_pools"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "talent_pools_tenant_id_code_key" ON "talent_pools"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "talent_pool_members_tenant_id_employment_id_idx" ON "talent_pool_members"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_talent_pool_members_active" ON "talent_pool_members"("pool_id", "employment_id") WHERE (removed_at IS NULL);

-- CreateIndex
CREATE INDEX "mobility_wishes_tenant_id_employment_id_idx" ON "mobility_wishes"("tenant_id", "employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "feedback_templates_tenant_id_id_key" ON "feedback_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "feedback_templates_tenant_id_code_key" ON "feedback_templates"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "feedback_requests_tenant_id_subject_employment_id_idx" ON "feedback_requests"("tenant_id", "subject_employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "feedback_requests_tenant_id_id_key" ON "feedback_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "feedback_respondents_tenant_id_user_id_status_idx" ON "feedback_respondents"("tenant_id", "user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "feedback_respondents_request_id_user_id_key" ON "feedback_respondents"("request_id", "user_id");

-- AddForeignKey
ALTER TABLE "talent_settings" ADD CONSTRAINT "talent_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_review_sessions" ADD CONSTRAINT "talent_review_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_review_sessions" ADD CONSTRAINT "fk_talent_review_sessions_org_unit" FOREIGN KEY ("tenant_id", "org_unit_id") REFERENCES "organizational_units"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "talent_assessments" ADD CONSTRAINT "talent_assessments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_assessments" ADD CONSTRAINT "fk_talent_assessments_session" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "talent_review_sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "talent_assessments" ADD CONSTRAINT "fk_talent_assessments_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "talent_assessments" ADD CONSTRAINT "fk_talent_assessments_review" FOREIGN KEY ("tenant_id", "review_id") REFERENCES "reviews"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "positions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "fk_positions_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "fk_positions_job" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "fk_positions_org_unit" FOREIGN KEY ("tenant_id", "org_unit_id") REFERENCES "organizational_units"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "positions" ADD CONSTRAINT "fk_positions_incumbent" FOREIGN KEY ("tenant_id", "incumbent_employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "succession_candidates" ADD CONSTRAINT "succession_candidates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "succession_candidates" ADD CONSTRAINT "fk_succession_candidates_position" FOREIGN KEY ("tenant_id", "position_id") REFERENCES "positions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "succession_candidates" ADD CONSTRAINT "fk_succession_candidates_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "talent_pools" ADD CONSTRAINT "talent_pools_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_pool_members" ADD CONSTRAINT "talent_pool_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "talent_pool_members" ADD CONSTRAINT "fk_talent_pool_members_pool" FOREIGN KEY ("tenant_id", "pool_id") REFERENCES "talent_pools"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "talent_pool_members" ADD CONSTRAINT "fk_talent_pool_members_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "mobility_wishes" ADD CONSTRAINT "mobility_wishes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobility_wishes" ADD CONSTRAINT "fk_mobility_wishes_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "mobility_wishes" ADD CONSTRAINT "fk_mobility_wishes_job" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "jobs"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feedback_templates" ADD CONSTRAINT "feedback_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_requests" ADD CONSTRAINT "feedback_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_requests" ADD CONSTRAINT "fk_feedback_requests_subject" FOREIGN KEY ("tenant_id", "subject_employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feedback_requests" ADD CONSTRAINT "fk_feedback_requests_template" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "feedback_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feedback_respondents" ADD CONSTRAINT "feedback_respondents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_respondents" ADD CONSTRAINT "fk_feedback_respondents_request" FOREIGN KEY ("tenant_id", "request_id") REFERENCES "feedback_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "feedback_respondents" ADD CONSTRAINT "fk_feedback_respondents_user" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ---------------------------------------------------------------------------
-- Controles (ADR-070)
-- ---------------------------------------------------------------------------
ALTER TABLE public.talent_settings
  ADD CONSTRAINT ck_talent_settings_threshold CHECK (anonymity_threshold BETWEEN 2 AND 10),
  ADD CONSTRAINT ck_talent_settings_criteria CHECK (jsonb_typeof(criteria) = 'array');

-- Sessions : preparation -> propositions -> calibrage -> cloture (etapes datees)
ALTER TABLE public.talent_review_sessions
  ADD CONSTRAINT ck_talent_sessions_year CHECK (year BETWEEN 2000 AND 2100),
  ADD CONSTRAINT ck_talent_sessions_companies CHECK (cardinality(company_ids) BETWEEN 1 AND 50),
  ADD CONSTRAINT ck_talent_sessions_committee CHECK (cardinality(committee_user_ids) <= 20),
  ADD CONSTRAINT ck_talent_sessions_launched CHECK ((status = 'DRAFT') = (launched_at IS NULL)),
  ADD CONSTRAINT ck_talent_sessions_criteria CHECK ((status = 'DRAFT') = (criteria IS NULL)),
  ADD CONSTRAINT ck_talent_sessions_calibration CHECK (
    (status IN ('DRAFT', 'PROPOSALS')) = (calibration_started_at IS NULL)),
  ADD CONSTRAINT ck_talent_sessions_closed CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));

-- Positionnement : niveaux 1 a 3, justification d'un ajustement, calibrage complet
ALTER TABLE public.talent_assessments
  ADD CONSTRAINT ck_talent_assessments_levels CHECK (
    coalesce(suggested_performance, 1) BETWEEN 1 AND 3 AND coalesce(performance_override, 1) BETWEEN 1 AND 3
    AND coalesce(proposed_performance, 1) BETWEEN 1 AND 3 AND coalesce(proposed_potential, 1) BETWEEN 1 AND 3
    AND coalesce(final_performance, 1) BETWEEN 1 AND 3 AND coalesce(final_potential, 1) BETWEEN 1 AND 3),
  ADD CONSTRAINT ck_talent_assessments_rating CHECK (review_rating IS NULL OR review_rating BETWEEN 1 AND 5),
  ADD CONSTRAINT ck_talent_assessments_override CHECK (
    performance_override IS NULL OR length(btrim(coalesce(override_reason, ''))) > 0),
  ADD CONSTRAINT ck_talent_assessments_proposed CHECK (
    status = 'PENDING' OR (proposed_performance IS NOT NULL AND proposed_potential IS NOT NULL
                           AND proposed_at IS NOT NULL)),
  ADD CONSTRAINT ck_talent_assessments_calibrated CHECK (
    (status = 'CALIBRATED') = (final_performance IS NOT NULL AND final_potential IS NOT NULL
                               AND calibrated_at IS NOT NULL));

ALTER TABLE public.positions
  ADD CONSTRAINT ck_positions_labels CHECK (jsonb_typeof(labels) = 'object');
ALTER TABLE public.succession_candidates
  ADD CONSTRAINT ck_succession_candidates_rank CHECK (rank BETWEEN 1 AND 50);
ALTER TABLE public.talent_pool_members
  ADD CONSTRAINT ck_talent_pool_members_removed CHECK ((removed_at IS NULL) = (removed_by IS NULL));
ALTER TABLE public.mobility_wishes
  ADD CONSTRAINT ck_mobility_wishes_withdrawn CHECK ((status = 'WITHDRAWN') = (withdrawn_at IS NOT NULL));
ALTER TABLE public.feedback_templates
  ADD CONSTRAINT ck_feedback_templates_questions CHECK (jsonb_typeof(questions) = 'array');
ALTER TABLE public.feedback_requests
  ADD CONSTRAINT ck_feedback_requests_threshold CHECK (anonymity_threshold BETWEEN 2 AND 10),
  ADD CONSTRAINT ck_feedback_requests_questions CHECK (jsonb_typeof(questions) = 'array'),
  ADD CONSTRAINT ck_feedback_requests_closed CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));
ALTER TABLE public.feedback_respondents
  ADD CONSTRAINT ck_feedback_respondents_submitted CHECK (
    (status = 'SUBMITTED') = (submitted_at IS NOT NULL) AND (status <> 'SUBMITTED' OR answers IS NOT NULL)),
  ADD CONSTRAINT ck_feedback_respondents_declined CHECK ((status = 'DECLINED') = (declined_at IS NOT NULL));

-- Une revue close est definitive (session et positionnements)
CREATE OR REPLACE FUNCTION public.ghr_talent_session_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'GHR_TALENT_FROZEN: a closed talent review cannot be modified'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_talent_review_sessions_guard
  BEFORE UPDATE ON public.talent_review_sessions
  FOR EACH ROW EXECUTE FUNCTION public.ghr_talent_session_guard();

CREATE OR REPLACE FUNCTION public.ghr_talent_assessment_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF (SELECT s.status FROM public.talent_review_sessions s
       WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.session_id) = 'CLOSED' THEN
    RAISE EXCEPTION 'GHR_TALENT_FROZEN: the talent review is closed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.session_id <> OLD.session_id OR NEW.employment_id <> OLD.employment_id THEN
    RAISE EXCEPTION 'GHR_TALENT_IMMUTABLE: an assessment cannot change person or session'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_talent_assessments_guard
  BEFORE UPDATE ON public.talent_assessments
  FOR EACH ROW EXECUTE FUNCTION public.ghr_talent_assessment_guard();

-- Feedback 360 : une reponse envoyee ne change plus ; rien ne bouge apres la cloture
CREATE OR REPLACE FUNCTION public.ghr_feedback_respondent_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF (SELECT r.status FROM public.feedback_requests r
       WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.request_id) <> 'OPEN' THEN
    RAISE EXCEPTION 'GHR_FEEDBACK_FROZEN: the 360 feedback is no longer open'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'GHR_FEEDBACK_FROZEN: this answer was already sent or declined'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.request_id <> OLD.request_id
     OR NEW.relationship <> OLD.relationship THEN
    RAISE EXCEPTION 'GHR_FEEDBACK_IMMUTABLE: a respondent cannot be reassigned'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_feedback_respondents_guard
  BEFORE UPDATE ON public.feedback_respondents
  FOR EACH ROW EXECUTE FUNCTION public.ghr_feedback_respondent_guard();

CREATE OR REPLACE FUNCTION public.ghr_feedback_request_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'GHR_FEEDBACK_FROZEN: a closed 360 feedback cannot be modified'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.questions IS DISTINCT FROM OLD.questions OR NEW.subject_employment_id <> OLD.subject_employment_id
     OR NEW.anonymity_threshold <> OLD.anonymity_threshold THEN
    RAISE EXCEPTION 'GHR_FEEDBACK_IMMUTABLE: questions, subject and threshold are frozen'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_feedback_requests_guard
  BEFORE UPDATE ON public.feedback_requests
  FOR EACH ROW EXECUTE FUNCTION public.ghr_feedback_request_guard();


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
