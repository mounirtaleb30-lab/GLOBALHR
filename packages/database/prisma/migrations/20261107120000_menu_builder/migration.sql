-- CreateEnum
CREATE TYPE "MenuTargetType" AS ENUM ('SYSTEM_PAGE', 'EXTERNAL_LINK');

-- CreateTable
CREATE TABLE "custom_menus" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "parent_id" UUID,
    "labels" JSONB,
    "target_type" "MenuTargetType",
    "target_ref" TEXT,
    "required_permission" TEXT,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "custom_menus_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_menus_tenant_id_parent_id_position_idx" ON "custom_menus"("tenant_id", "parent_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "custom_menus_tenant_id_id_key" ON "custom_menus"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "custom_menus" ADD CONSTRAINT "custom_menus_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_menus" ADD CONSTRAINT "fk_custom_menus_parent" FOREIGN KEY ("tenant_id", "parent_id") REFERENCES "custom_menus"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PARTIE MANUELLE (ADR-051) : la base refuse toute entree incoherente, meme hors API
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_position CHECK (position >= 0);
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_labels
  CHECK (labels IS NULL OR jsonb_typeof(labels) = 'object');
-- Groupe : ni cible ni permission, libelle obligatoire ; entree : cible obligatoire
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_target
  CHECK ((target_type IS NULL) = (target_ref IS NULL));
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_group
  CHECK (target_type IS NOT NULL OR (labels IS NOT NULL AND required_permission IS NULL));
-- Page systeme : code du catalogue ; lien externe : HTTPS uniquement, libelle obligatoire
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_page
  CHECK (target_type IS DISTINCT FROM 'SYSTEM_PAGE' OR target_ref ~ '^[a-z]{1,50}$');
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_link
  CHECK (target_type IS DISTINCT FROM 'EXTERNAL_LINK'
         OR (target_ref ~ '^https://' AND length(target_ref) <= 2000 AND labels IS NOT NULL));
ALTER TABLE public.custom_menus ADD CONSTRAINT ck_custom_menus_permission
  CHECK (required_permission IS NULL OR required_permission ~ '^[a-z-]+\.[a-z-]+:[a-z_]+$');

-- Deux niveaux au plus : un parent est un groupe de premier niveau ; un groupe n'a pas de parent
CREATE OR REPLACE FUNCTION public.custom_menus_depth() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  parent_type public."MenuTargetType";
  parent_parent uuid;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.target_type IS NULL THEN
    RAISE EXCEPTION 'a menu group cannot be nested';
  END IF;
  SELECT target_type, parent_id INTO parent_type, parent_parent
    FROM public.custom_menus WHERE tenant_id = NEW.tenant_id AND id = NEW.parent_id;
  IF NOT FOUND OR parent_type IS NOT NULL OR parent_parent IS NOT NULL THEN
    RAISE EXCEPTION 'the parent of a menu entry must be a top-level group';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_custom_menus_depth
  BEFORE INSERT OR UPDATE ON public.custom_menus
  FOR EACH ROW EXECUTE FUNCTION public.custom_menus_depth();

SELECT public.ghr_apply_security();
