-- Formation et competences : referentiels, catalogue, sessions, inscriptions, demandes,
-- plan et budget, evaluations a chaud / a froid, competences des collaborateurs (ADR-067).
-- CreateEnum
CREATE TYPE "TrainingProviderType" AS ENUM ('INTERNAL', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "TrainingModality" AS ENUM ('IN_PERSON', 'REMOTE', 'BLENDED', 'E_LEARNING');

-- CreateEnum
CREATE TYPE "TrainingSessionStatus" AS ENUM ('PLANNED', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TrainingParticipantStatus" AS ENUM ('REGISTERED', 'ATTENDED', 'ABSENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TrainingResult" AS ENUM ('PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "TrainingRequestStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'ENROLLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TrainingRequestOrigin" AS ENUM ('EMPLOYEE', 'MANAGER', 'HR');

-- CreateEnum
CREATE TYPE "EvaluationKind" AS ENUM ('HOT', 'COLD');

-- CreateEnum
CREATE TYPE "EvaluationRespondent" AS ENUM ('PARTICIPANT', 'MANAGER');

-- CreateEnum
CREATE TYPE "TrainingEvaluationStatus" AS ENUM ('PENDING', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "SkillKind" AS ENUM ('TECHNICAL', 'BEHAVIORAL');

-- CreateEnum
CREATE TYPE "SkillSource" AS ENUM ('SELF', 'ASSESSED', 'TRAINING');

-- CreateTable
CREATE TABLE "training_domains" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_providers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TrainingProviderType" NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "registration_number" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_reasons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "requires_details" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_questionnaires" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "kind" "EvaluationKind" NOT NULL,
    "respondent" "EvaluationRespondent" NOT NULL,
    "questions" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_questionnaires_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "kind" "SkillKind" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "skill_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skills" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "category_id" UUID NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_courses" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "objectives" TEXT,
    "domain_id" UUID,
    "provider_id" UUID,
    "modality" "TrainingModality" NOT NULL,
    "duration_hours" DECIMAL(7,2) NOT NULL,
    "indicative_cost" DECIMAL(14,2),
    "currency_code" CHAR(3),
    "hot_questionnaire_id" UUID,
    "cold_questionnaire_id" UUID,
    "cold_delay_days" INTEGER NOT NULL DEFAULT 90,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "training_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_course_skills" (
    "tenant_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,

    CONSTRAINT "training_course_skills_pkey" PRIMARY KEY ("course_id","skill_id")
);

-- CreateTable
CREATE TABLE "training_sessions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "course_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "hours" DECIMAL(7,2) NOT NULL,
    "location" TEXT,
    "trainer_name" TEXT,
    "capacity" INTEGER,
    "cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency_code" CHAR(3) NOT NULL,
    "notes" TEXT,
    "status" "TrainingSessionStatus" NOT NULL DEFAULT 'PLANNED',
    "cancellation_reason" TEXT,
    "completed_at" TIMESTAMPTZ(6),
    "completed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "training_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_participants" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "request_id" UUID,
    "status" "TrainingParticipantStatus" NOT NULL DEFAULT 'REGISTERED',
    "hours_attended" DECIMAL(7,2),
    "result" "TrainingResult",
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enrolled_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "course_id" UUID,
    "title" TEXT NOT NULL,
    "reason_id" UUID NOT NULL,
    "reason_details" TEXT,
    "desired_period" TEXT,
    "estimated_cost" DECIMAL(14,2),
    "currency_code" CHAR(3) NOT NULL,
    "origin" "TrainingRequestOrigin" NOT NULL,
    "status" "TrainingRequestStatus" NOT NULL,
    "direct_entry" BOOLEAN NOT NULL DEFAULT false,
    "workflow_instance_id" UUID,
    "plan_year" INTEGER,
    "requested_by" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "training_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_plans" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "budget" DECIMAL(14,2) NOT NULL,
    "currency_code" CHAR(3) NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "training_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_evaluations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "kind" "EvaluationKind" NOT NULL,
    "questionnaire_id" UUID NOT NULL,
    "questions" JSONB NOT NULL,
    "respondent_user_id" UUID,
    "available_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "TrainingEvaluationStatus" NOT NULL DEFAULT 'PENDING',
    "answers" JSONB,
    "submitted_at" TIMESTAMPTZ(6),
    "notified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_skills" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "source" "SkillSource" NOT NULL,
    "level" INTEGER NOT NULL,
    "assessed_on" DATE NOT NULL,
    "assessed_by" UUID,
    "comment" TEXT,
    "participant_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "training_settings" (
    "tenant_id" UUID NOT NULL,
    "attestation" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "training_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "training_domains_tenant_id_id_key" ON "training_domains"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_domains_tenant_id_code_key" ON "training_domains"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "training_providers_tenant_id_id_key" ON "training_providers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_reasons_tenant_id_id_key" ON "training_reasons"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_reasons_tenant_id_code_key" ON "training_reasons"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "training_questionnaires_tenant_id_id_key" ON "training_questionnaires"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_questionnaires_tenant_id_code_key" ON "training_questionnaires"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "skill_categories_tenant_id_id_key" ON "skill_categories"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "skill_categories_tenant_id_code_key" ON "skill_categories"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "skills_tenant_id_id_key" ON "skills"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "skills_tenant_id_code_key" ON "skills"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "training_courses_tenant_id_id_key" ON "training_courses"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_courses_tenant_id_code_key" ON "training_courses"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "training_course_skills_tenant_id_skill_id_idx" ON "training_course_skills"("tenant_id", "skill_id");

-- CreateIndex
CREATE INDEX "training_sessions_tenant_id_company_id_start_date_idx" ON "training_sessions"("tenant_id", "company_id", "start_date");

-- CreateIndex
CREATE INDEX "training_sessions_tenant_id_course_id_idx" ON "training_sessions"("tenant_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "training_sessions_tenant_id_id_key" ON "training_sessions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_sessions_tenant_id_reference_key" ON "training_sessions"("tenant_id", "reference");

-- CreateIndex
CREATE INDEX "training_participants_tenant_id_employment_id_idx" ON "training_participants"("tenant_id", "employment_id");

-- CreateIndex
CREATE INDEX "training_participants_tenant_id_request_id_idx" ON "training_participants"("tenant_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "training_participants_tenant_id_id_key" ON "training_participants"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ux_training_participants_active" ON "training_participants"("session_id", "employment_id") WHERE (status = 'REGISTERED' OR status = 'ATTENDED' OR status = 'ABSENT');

-- CreateIndex
CREATE INDEX "training_requests_tenant_id_employment_id_requested_at_idx" ON "training_requests"("tenant_id", "employment_id", "requested_at" DESC);

-- CreateIndex
CREATE INDEX "training_requests_tenant_id_status_requested_at_idx" ON "training_requests"("tenant_id", "status", "requested_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "training_requests_tenant_id_id_key" ON "training_requests"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "training_plans_tenant_id_company_id_year_key" ON "training_plans"("tenant_id", "company_id", "year");

-- CreateIndex
CREATE INDEX "training_evaluations_tenant_id_respondent_user_id_status_idx" ON "training_evaluations"("tenant_id", "respondent_user_id", "status");

-- CreateIndex
CREATE INDEX "training_evaluations_tenant_id_status_available_at_idx" ON "training_evaluations"("tenant_id", "status", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "training_evaluations_participant_id_kind_key" ON "training_evaluations"("participant_id", "kind");

-- CreateIndex
CREATE INDEX "employee_skills_tenant_id_skill_id_idx" ON "employee_skills"("tenant_id", "skill_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_skills_employee_id_skill_id_source_key" ON "employee_skills"("employee_id", "skill_id", "source");

-- AddForeignKey
ALTER TABLE "training_domains" ADD CONSTRAINT "training_domains_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_providers" ADD CONSTRAINT "training_providers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_reasons" ADD CONSTRAINT "training_reasons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_questionnaires" ADD CONSTRAINT "training_questionnaires_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_categories" ADD CONSTRAINT "skill_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skills" ADD CONSTRAINT "skills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skills" ADD CONSTRAINT "fk_skills_category" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "skill_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "fk_training_courses_domain" FOREIGN KEY ("tenant_id", "domain_id") REFERENCES "training_domains"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "fk_training_courses_provider" FOREIGN KEY ("tenant_id", "provider_id") REFERENCES "training_providers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "fk_training_courses_hot" FOREIGN KEY ("tenant_id", "hot_questionnaire_id") REFERENCES "training_questionnaires"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_courses" ADD CONSTRAINT "fk_training_courses_cold" FOREIGN KEY ("tenant_id", "cold_questionnaire_id") REFERENCES "training_questionnaires"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_course_skills" ADD CONSTRAINT "training_course_skills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_course_skills" ADD CONSTRAINT "fk_training_course_skills_course" FOREIGN KEY ("tenant_id", "course_id") REFERENCES "training_courses"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_course_skills" ADD CONSTRAINT "fk_training_course_skills_skill" FOREIGN KEY ("tenant_id", "skill_id") REFERENCES "skills"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "fk_training_sessions_course" FOREIGN KEY ("tenant_id", "course_id") REFERENCES "training_courses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_sessions" ADD CONSTRAINT "fk_training_sessions_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "training_participants_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "fk_training_participants_session" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "training_sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "fk_training_participants_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_participants" ADD CONSTRAINT "fk_training_participants_request" FOREIGN KEY ("tenant_id", "request_id") REFERENCES "training_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_requests" ADD CONSTRAINT "training_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_requests" ADD CONSTRAINT "fk_training_requests_employment" FOREIGN KEY ("tenant_id", "employment_id") REFERENCES "employments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_requests" ADD CONSTRAINT "fk_training_requests_course" FOREIGN KEY ("tenant_id", "course_id") REFERENCES "training_courses"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_requests" ADD CONSTRAINT "fk_training_requests_reason" FOREIGN KEY ("tenant_id", "reason_id") REFERENCES "training_reasons"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_plans" ADD CONSTRAINT "training_plans_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_plans" ADD CONSTRAINT "fk_training_plans_company" FOREIGN KEY ("tenant_id", "company_id") REFERENCES "companies"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_evaluations" ADD CONSTRAINT "training_evaluations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "training_evaluations" ADD CONSTRAINT "fk_training_evaluations_participant" FOREIGN KEY ("tenant_id", "participant_id") REFERENCES "training_participants"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_evaluations" ADD CONSTRAINT "fk_training_evaluations_questionnaire" FOREIGN KEY ("tenant_id", "questionnaire_id") REFERENCES "training_questionnaires"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "employee_skills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "fk_employee_skills_employee" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "fk_employee_skills_skill" FOREIGN KEY ("tenant_id", "skill_id") REFERENCES "skills"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_skills" ADD CONSTRAINT "fk_employee_skills_participant" FOREIGN KEY ("tenant_id", "participant_id") REFERENCES "training_participants"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "training_settings" ADD CONSTRAINT "training_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Référentiels et catalogue
ALTER TABLE public.training_course_skills
  ADD CONSTRAINT ck_training_course_skills_level CHECK (level BETWEEN 1 AND 4);
ALTER TABLE public.training_courses
  ADD CONSTRAINT ck_training_courses_title CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT ck_training_courses_duration CHECK (duration_hours > 0),
  ADD CONSTRAINT ck_training_courses_cost CHECK (
    (indicative_cost IS NULL) = (currency_code IS NULL) AND (indicative_cost IS NULL OR indicative_cost >= 0)),
  ADD CONSTRAINT ck_training_courses_cold_delay CHECK (cold_delay_days BETWEEN 7 AND 365);
ALTER TABLE public.training_questionnaires
  ADD CONSTRAINT ck_training_questionnaires_questions CHECK (
    jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) BETWEEN 1 AND 30);

-- Sessions : dates, coûts ; annulation motivée ; clôture datée
ALTER TABLE public.training_sessions
  ADD CONSTRAINT ck_training_sessions_dates CHECK (end_date >= start_date),
  ADD CONSTRAINT ck_training_sessions_hours CHECK (hours > 0),
  ADD CONSTRAINT ck_training_sessions_cost CHECK (cost >= 0),
  ADD CONSTRAINT ck_training_sessions_capacity CHECK (capacity IS NULL OR capacity >= 1),
  ADD CONSTRAINT ck_training_sessions_cancelled CHECK ((status = 'CANCELLED') = (cancellation_reason IS NOT NULL)),
  ADD CONSTRAINT ck_training_sessions_completed CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL));
ALTER TABLE public.training_participants
  ADD CONSTRAINT ck_training_participants_hours CHECK (hours_attended IS NULL OR hours_attended >= 0),
  ADD CONSTRAINT ck_training_participants_result CHECK (result IS NULL OR status = 'ATTENDED');
ALTER TABLE public.training_requests
  ADD CONSTRAINT ck_training_requests_title CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT ck_training_requests_cost CHECK (estimated_cost IS NULL OR estimated_cost >= 0);
ALTER TABLE public.training_plans
  ADD CONSTRAINT ck_training_plans_budget CHECK (budget >= 0),
  ADD CONSTRAINT ck_training_plans_year CHECK (year BETWEEN 2000 AND 2100);
ALTER TABLE public.training_evaluations
  ADD CONSTRAINT ck_training_evaluations_submitted CHECK (
    (status = 'SUBMITTED') = (answers IS NOT NULL AND submitted_at IS NOT NULL));
ALTER TABLE public.employee_skills
  ADD CONSTRAINT ck_employee_skills_level CHECK (level BETWEEN 1 AND 4),
  ADD CONSTRAINT ck_employee_skills_training CHECK ((source = 'TRAINING') = (participant_id IS NOT NULL));

-- Une session clôturée ou annulée ne change plus, ni ses participants (présences, résultats)
CREATE OR REPLACE FUNCTION public.ghr_training_session_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status IN ('COMPLETED', 'CANCELLED') THEN
    RAISE EXCEPTION 'GHR_TRAINING_SESSION_CLOSED: a % session cannot be modified', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_training_sessions_guard
  BEFORE UPDATE ON public.training_sessions
  FOR EACH ROW EXECUTE FUNCTION public.ghr_training_session_guard();

CREATE OR REPLACE FUNCTION public.ghr_training_participant_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
DECLARE
  s public."TrainingSessionStatus";
BEGIN
  SELECT status INTO s FROM public.training_sessions WHERE id = NEW.session_id;
  IF s IN ('COMPLETED', 'CANCELLED') THEN
    RAISE EXCEPTION 'GHR_TRAINING_SESSION_CLOSED: participants of a % session cannot change', s
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.session_id <> OLD.session_id OR NEW.employment_id <> OLD.employment_id) THEN
    RAISE EXCEPTION 'GHR_TRAINING_PARTICIPANT_IMMUTABLE: session and person are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_training_participants_guard
  BEFORE INSERT OR UPDATE ON public.training_participants
  FOR EACH ROW EXECUTE FUNCTION public.ghr_training_participant_guard();

-- Une évaluation remise est définitive
CREATE OR REPLACE FUNCTION public.ghr_training_evaluation_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF OLD.status = 'SUBMITTED' THEN
    RAISE EXCEPTION 'GHR_TRAINING_EVALUATION_SUBMITTED: a submitted evaluation is final'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.questions IS DISTINCT FROM OLD.questions OR NEW.participant_id <> OLD.participant_id THEN
    RAISE EXCEPTION 'GHR_TRAINING_EVALUATION_IMMUTABLE: questions are frozen'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;
CREATE TRIGGER trg_training_evaluations_guard
  BEFORE UPDATE ON public.training_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.ghr_training_evaluation_guard();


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
