-- Mise a niveau (ADR-079) : import du dossier complet et des elements de formation ; sessions
-- passees reprises par import (creees cloturees, participants ajoutes seulement).
-- AlterEnum
ALTER TYPE "ImportKind" ADD VALUE 'EMPLOYEE_RECORDS';
ALTER TYPE "ImportKind" ADD VALUE 'TRAINING_DOMAINS';
ALTER TYPE "ImportKind" ADD VALUE 'TRAINING_PROVIDERS';
ALTER TYPE "ImportKind" ADD VALUE 'TRAINING_REASONS';
ALTER TYPE "ImportKind" ADD VALUE 'SKILL_CATEGORIES';
ALTER TYPE "ImportKind" ADD VALUE 'SKILLS';
ALTER TYPE "ImportKind" ADD VALUE 'TRAINING_COURSES';
ALTER TYPE "ImportKind" ADD VALUE 'TRAINING_HISTORY';

-- AlterTable
ALTER TABLE "training_sessions" ADD COLUMN "imported" BOOLEAN NOT NULL DEFAULT false;

-- Une session importee est une session passee, cloturee des sa creation
ALTER TABLE public.training_sessions
  ADD CONSTRAINT ck_training_sessions_imported CHECK (NOT imported OR status = 'COMPLETED');

-- Participants d'une session cloturee : figes, sauf l'AJOUT d'un participant a une session
-- importee (historique regroupe ligne par ligne). Une fois ajoute, il ne change plus.
CREATE OR REPLACE FUNCTION public.ghr_training_participant_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
DECLARE
  s public."TrainingSessionStatus";
  was_imported boolean;
BEGIN
  SELECT status, imported INTO s, was_imported FROM public.training_sessions WHERE id = NEW.session_id;
  IF s IN ('COMPLETED', 'CANCELLED') AND NOT (TG_OP = 'INSERT' AND was_imported) THEN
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
