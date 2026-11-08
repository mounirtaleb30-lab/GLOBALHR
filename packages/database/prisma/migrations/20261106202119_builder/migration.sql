-- CreateEnum
CREATE TYPE "CustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT', 'MULTI_SELECT', 'COMPUTED');

-- CreateEnum
CREATE TYPE "CustomFormVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- DropIndex
DROP INDEX "ux_workflow_versions_one_draft";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "custom_attributes" JSONB;

-- CreateTable
CREATE TABLE "custom_fields" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "field_type" "CustomFieldType" NOT NULL,
    "options" JSONB NOT NULL,
    "sensitivity" "platform"."DataSensitivity" NOT NULL DEFAULT 'C1',
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "custom_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_forms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,

    CONSTRAINT "custom_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_form_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "CustomFormVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "layout" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "custom_form_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_fields_tenant_id_entity_type_is_active_position_idx" ON "custom_fields"("tenant_id", "entity_type", "is_active", "position");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_tenant_id_id_key" ON "custom_fields"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_fields_tenant_id_entity_type_key_key" ON "custom_fields"("tenant_id", "entity_type", "key");

-- CreateIndex
CREATE UNIQUE INDEX "custom_forms_tenant_id_id_key" ON "custom_forms"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_forms_tenant_id_entity_type_key" ON "custom_forms"("tenant_id", "entity_type");

-- CreateIndex
CREATE UNIQUE INDEX "custom_form_versions_tenant_id_id_key" ON "custom_form_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_form_versions_form_id_version_number_key" ON "custom_form_versions"("form_id", "version_number");

-- AddForeignKey
ALTER TABLE "custom_fields" ADD CONSTRAINT "custom_fields_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_forms" ADD CONSTRAINT "custom_forms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_form_versions" ADD CONSTRAINT "custom_form_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_form_versions" ADD CONSTRAINT "fk_custom_form_versions_form" FOREIGN KEY ("tenant_id", "form_id") REFERENCES "custom_forms"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PARTIE MANUELLE (ADR-050)
ALTER TABLE public.custom_fields ADD CONSTRAINT ck_custom_fields_key CHECK (key ~ '^[a-z][a-z0-9_]{1,49}$');
ALTER TABLE public.custom_fields ADD CONSTRAINT ck_custom_fields_position CHECK (position >= 0);
-- Sensibilité C2/C3 : réservée au filtrage des champs par niveau (Phase 6)
ALTER TABLE public.custom_fields ADD CONSTRAINT ck_custom_fields_sensitivity CHECK (sensitivity IN ('C0', 'C1'));
ALTER TABLE public.users ADD CONSTRAINT ck_users_custom_attributes CHECK (custom_attributes IS NULL OR jsonb_typeof(custom_attributes) = 'object');
ALTER TABLE public.custom_form_versions ADD CONSTRAINT ck_custom_form_versions_number CHECK (version_number >= 1);
ALTER TABLE public.custom_form_versions ADD CONSTRAINT ck_custom_form_versions_published
  CHECK ((status = 'DRAFT') = (published_at IS NULL));
CREATE UNIQUE INDEX ux_custom_form_versions_one_draft
  ON public.custom_form_versions (form_id) WHERE status = 'DRAFT';

-- Mise en page publiee IMMUABLE (seule la mise hors service est permise)
CREATE OR REPLACE FUNCTION public.custom_form_versions_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'published form versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.layout IS DISTINCT FROM OLD.layout
    OR NEW.form_id IS DISTINCT FROM OLD.form_id
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED'))
  ) THEN
    RAISE EXCEPTION 'published form versions are immutable';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_custom_form_versions_immutable
  BEFORE UPDATE OR DELETE ON public.custom_form_versions
  FOR EACH ROW EXECUTE FUNCTION public.custom_form_versions_immutable();

SELECT public.ghr_apply_security();