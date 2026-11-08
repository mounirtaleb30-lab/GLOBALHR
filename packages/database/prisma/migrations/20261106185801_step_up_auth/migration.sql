-- AlterTable
ALTER TABLE "platform"."platform_sessions" ADD COLUMN     "reauthenticated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "user_sessions" ADD COLUMN     "reauthenticated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- PARTIE MANUELLE
-- Ré-authentification pour les actions critiques (ADR-047). Privilèges inchangés.
SELECT public.ghr_apply_security();
