-- CreateEnum
CREATE TYPE "InvitationPurpose" AS ENUM ('ACTIVATION', 'PASSWORD_RESET');

-- AlterTable
ALTER TABLE "user_invitations" ADD COLUMN     "purpose" "InvitationPurpose" NOT NULL DEFAULT 'ACTIVATION';

-- PARTIE MANUELLE
-- Liens existants : tous des activations (valeur par defaut). Privileges inchanges
-- (ghr_platform a deja SELECT/INSERT/UPDATE sur la table) ; RLS reappliquee par convention.
SELECT public.ghr_apply_security();