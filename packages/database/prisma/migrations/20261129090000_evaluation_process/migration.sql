-- Processus d'evaluation (ADR-086) : objectifs saisis par le collaborateur puis valides par le
-- manager, ouverture datee de l'auto-evaluation, entretien d'evaluation (planification et
-- compte rendu).
-- AlterEnum
ALTER TYPE "ReviewStatus" ADD VALUE 'OBJECTIVES_SETTING' BEFORE 'SELF_ASSESSMENT';
ALTER TYPE "ReviewStatus" ADD VALUE 'OBJECTIVES_VALIDATION' BEFORE 'SELF_ASSESSMENT';
ALTER TYPE "ReviewStatus" ADD VALUE 'OBJECTIVES_VALIDATED' BEFORE 'SELF_ASSESSMENT';

-- AlterTable
ALTER TABLE "review_campaigns" ADD COLUMN "objectives_by_employee" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "self_assessment_opens_on" DATE;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN "interview_location" TEXT,
ADD COLUMN "interview_mode" TEXT,
ADD COLUMN "interview_report" JSONB,
ADD COLUMN "interview_scheduled_at" TIMESTAMPTZ(6),
ADD COLUMN "objectives_return_comment" TEXT,
ADD COLUMN "objectives_submitted_at" TIMESTAMPTZ(6),
ADD COLUMN "objectives_validated_at" TIMESTAMPTZ(6),
ADD COLUMN "objectives_validated_by" UUID;

-- Coherence : date d'ouverture exigee avec l'option, au plus tard a l'echeance
ALTER TABLE public.review_campaigns
  ADD CONSTRAINT ck_review_campaigns_opening CHECK (
    NOT objectives_by_employee OR self_assessment_opens_on IS NOT NULL),
  ADD CONSTRAINT ck_review_campaigns_opening_due CHECK (
    self_assessment_opens_on IS NULL OR self_assessment_opens_on <= due_date);

-- Entretien : modalite connue, compte rendu objet JSON ; validation datee et signee ensemble
ALTER TABLE public.reviews
  ADD CONSTRAINT ck_reviews_interview_mode CHECK (
    interview_mode IS NULL OR interview_mode IN ('ON_SITE', 'VIDEO', 'PHONE')),
  ADD CONSTRAINT ck_reviews_interview_report CHECK (
    interview_report IS NULL OR jsonb_typeof(interview_report) = 'object'),
  ADD CONSTRAINT ck_reviews_interview_planned CHECK (
    (interview_scheduled_at IS NULL) = (interview_mode IS NULL)),
  ADD CONSTRAINT ck_reviews_objectives_validated CHECK (
    (objectives_validated_at IS NULL) = (objectives_validated_by IS NULL)),
  ADD CONSTRAINT ck_reviews_return_comment CHECK (
    objectives_return_comment IS NULL OR length(btrim(objectives_return_comment)) BETWEEN 1 AND 2000);
