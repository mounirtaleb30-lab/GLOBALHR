-- Conges, suite (T5-10, ADR-059) : acquisition automatique des droits, cloture annuelle
-- (report plafonne, expiration), justificatifs (document C3 du dossier), demande
-- d'annulation d'une absence validee (circuit LEAVE_CANCELLATION).

-- CreateEnum
CREATE TYPE "LeaveAccrualMethod" AS ENUM ('NONE', 'MONTHLY', 'ANNUAL');

-- AlterTable
ALTER TABLE "leave_ledger_entries" ADD COLUMN     "accrual_period" DATE;

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "cancellation_instance_id" UUID,
ADD COLUMN     "cancellation_reason" TEXT,
ADD COLUMN     "cancellation_requested_at" TIMESTAMPTZ(6),
ADD COLUMN     "document_id" UUID;

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "accrual_from" DATE,
ADD COLUMN     "accrual_method" "LeaveAccrualMethod" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "annual_entitlement" DECIMAL(5,2),
ADD COLUMN     "carry_over_expiry_months" SMALLINT,
ADD COLUMN     "carry_over_max_days" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "document_type_id" UUID,
ADD COLUMN     "requires_document" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "seniority_max_days" DECIMAL(5,2),
ADD COLUMN     "seniority_step_days" DECIMAL(4,2),
ADD COLUMN     "seniority_step_years" SMALLINT;

-- CreateIndex
CREATE UNIQUE INDEX "ux_leave_ledger_accrual" ON "leave_ledger_entries"("tenant_id", "balance_id", "accrual_period") WHERE (entry_type = 'ACCRUAL' AND accrual_period IS NOT NULL);

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "fk_leave_types_document_type" FOREIGN KEY ("tenant_id", "document_type_id") REFERENCES "document_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "fk_leave_requests_document" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "employee_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Coherence des regles d'acquisition (jours par demi-journees)
ALTER TABLE public.leave_types
  ADD CONSTRAINT ck_leave_types_accrual CHECK (
    accrual_method = 'NONE'
    OR (tracks_balance
        AND annual_entitlement > 0 AND annual_entitlement <= 366
        AND annual_entitlement * 2 = trunc(annual_entitlement * 2)
        AND accrual_from IS NOT NULL)),
  ADD CONSTRAINT ck_leave_types_entitlement_unused CHECK (
    accrual_method <> 'NONE' OR (annual_entitlement IS NULL AND accrual_from IS NULL)),
  ADD CONSTRAINT ck_leave_types_seniority CHECK (
    (seniority_step_years IS NULL AND seniority_step_days IS NULL AND seniority_max_days IS NULL)
    OR (accrual_method <> 'NONE'
        AND seniority_step_years BETWEEN 1 AND 50
        AND seniority_step_days > 0 AND seniority_step_days * 2 = trunc(seniority_step_days * 2)
        AND seniority_max_days >= seniority_step_days AND seniority_max_days <= 366
        AND seniority_max_days * 2 = trunc(seniority_max_days * 2))),
  ADD CONSTRAINT ck_leave_types_carry_over CHECK (
    carry_over_max_days >= 0 AND carry_over_max_days <= 366
    AND carry_over_max_days * 2 = trunc(carry_over_max_days * 2)
    AND (carry_over_max_days = 0 OR tracks_balance)
    AND (carry_over_expiry_months IS NULL
         OR (carry_over_expiry_months BETWEEN 1 AND 12 AND carry_over_max_days > 0))),
  ADD CONSTRAINT ck_leave_types_document CHECK (NOT requires_document OR document_type_id IS NOT NULL);

-- Ecritures automatiques seulement : acquisition, report, expiration
ALTER TABLE public.leave_ledger_entries
  ADD CONSTRAINT ck_leave_ledger_accrual_period CHECK (
    accrual_period IS NULL OR entry_type IN ('ACCRUAL', 'CARRY_OVER', 'EXPIRY'));

-- Demande d'annulation : circuit et date ensemble
ALTER TABLE public.leave_requests
  ADD CONSTRAINT ck_leave_requests_cancellation CHECK (
    (cancellation_instance_id IS NULL) = (cancellation_requested_at IS NULL));

SELECT public.ghr_apply_security();
