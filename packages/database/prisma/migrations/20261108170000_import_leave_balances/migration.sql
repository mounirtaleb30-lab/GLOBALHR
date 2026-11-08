-- Imports de masse : soldes de conges (ecritures du grand livre, ADR-059)

-- AlterEnum
ALTER TYPE "ImportKind" ADD VALUE 'LEAVE_BALANCES';

SELECT public.ghr_apply_security();
