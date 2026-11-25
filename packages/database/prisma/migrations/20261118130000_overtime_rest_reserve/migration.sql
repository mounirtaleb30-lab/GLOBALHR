-- Heures supplementaires : repos compensateur en reserve (ADR-074). Le grand livre des conges
-- n'accepte que des demi-journees : le repos du par semaine (minutes) s'accumule et seules les
-- demi-journees entieres sont creditees ; une semaine validee en repos devient definitive.
-- AlterTable
ALTER TABLE "overtime_weeks" ADD COLUMN     "rest_minutes" INTEGER;

ALTER TABLE public.overtime_weeks DROP CONSTRAINT ck_overtime_weeks_rest;
ALTER TABLE public.overtime_weeks
  ADD CONSTRAINT ck_overtime_weeks_rest CHECK (
    ((status = 'APPROVED' AND compensation = 'REST') = (rest_minutes IS NOT NULL AND rest_days IS NOT NULL))
    AND (rest_minutes IS NULL OR rest_minutes >= 0)
    AND (rest_days IS NULL OR (rest_days >= 0 AND rest_days * 2 = trunc(rest_days * 2)))
    AND ((leave_ledger_entry_id IS NOT NULL) = (coalesce(rest_days, 0) > 0)));

-- Semaine envoyee en paie, ou validee en repos (reserve et compteur) : definitive
CREATE OR REPLACE FUNCTION public.ghr_overtime_week_guard() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
BEGIN
  IF NEW.employment_id <> OLD.employment_id OR NEW.week_start <> OLD.week_start THEN
    RAISE EXCEPTION 'GHR_OVERTIME_IMMUTABLE: person and week are fixed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.payroll_period_id IS NOT NULL OR (OLD.status = 'APPROVED' AND OLD.compensation = 'REST'))
     AND (NEW.status IS DISTINCT FROM OLD.status
          OR NEW.compensation IS DISTINCT FROM OLD.compensation
          OR NEW.approved_day IS DISTINCT FROM OLD.approved_day
          OR NEW.approved_night IS DISTINCT FROM OLD.approved_night
          OR NEW.approved_rest_day IS DISTINCT FROM OLD.approved_rest_day
          OR NEW.approved_rest_night IS DISTINCT FROM OLD.approved_rest_night
          OR NEW.payroll_period_id IS DISTINCT FROM OLD.payroll_period_id
          OR NEW.leave_ledger_entry_id IS DISTINCT FROM OLD.leave_ledger_entry_id
          OR NEW.rest_minutes IS DISTINCT FROM OLD.rest_minutes
          OR NEW.rest_days IS DISTINCT FROM OLD.rest_days) THEN
    RAISE EXCEPTION 'GHR_OVERTIME_LOCKED: overtime sent to payroll or credited as time off cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$f$;

SELECT public.ghr_apply_security();
