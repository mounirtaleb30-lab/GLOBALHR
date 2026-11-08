-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('EMPLOYEE_DOCUMENT', 'EMPLOYEE_PHOTO');

-- CreateEnum
CREATE TYPE "FileScanStatus" AS ENUM ('CLEAN', 'NOT_SCANNED');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "photo_file_id" UUID;

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purpose" "FilePurpose" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" BYTEA NOT NULL,
    "scan_status" "FileScanStatus" NOT NULL,
    "key_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "default_confidentiality" "platform"."DataSensitivity" NOT NULL,
    "requires_expiry" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "document_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "document_type_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "confidentiality" "platform"."DataSensitivity" NOT NULL,
    "expires_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,

    CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "files_tenant_id_id_key" ON "files"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "files_tenant_id_storage_key_key" ON "files"("tenant_id", "storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "document_types_tenant_id_id_key" ON "document_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_types_tenant_id_code_key" ON "document_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "employee_documents_tenant_id_employee_id_idx" ON "employee_documents"("tenant_id", "employee_id");

-- CreateIndex
CREATE INDEX "employee_documents_tenant_id_expires_on_idx" ON "employee_documents"("tenant_id", "expires_on");

-- CreateIndex
CREATE UNIQUE INDEX "employee_documents_tenant_id_id_key" ON "employee_documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_documents_tenant_id_file_id_key" ON "employee_documents"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "fk_employee_documents_employee" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "fk_employee_documents_type" FOREIGN KEY ("tenant_id", "document_type_id") REFERENCES "document_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "fk_employee_documents_file" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "fk_employees_photo" FOREIGN KEY ("tenant_id", "photo_file_id") REFERENCES "files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- PARTIE MANUELLE (ADR-055)
-- Fichiers : types autorises (signature verifiee par l'application), cle de stockage
-- cloisonnee par tenant et deduite de l'identifiant, empreinte SHA-256, taille bornee
ALTER TABLE public.files ADD CONSTRAINT ck_files_mime
  CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png'));
ALTER TABLE public.files ADD CONSTRAINT ck_files_storage_key
  CHECK (storage_key = 'tenants/' || tenant_id::text || '/files/' || id::text);
ALTER TABLE public.files ADD CONSTRAINT ck_files_integrity
  CHECK (size > 0 AND size <= 52428800 AND octet_length(sha256) = 32 AND key_version >= 1
         AND char_length(original_name) BETWEEN 1 AND 255);
-- Une photo est toujours un JPEG re-encode par le serveur
ALTER TABLE public.files ADD CONSTRAINT ck_files_photo_jpeg
  CHECK (purpose <> 'EMPLOYEE_PHOTO' OR mime_type = 'image/jpeg');

-- Documents : confidentialite C1 a C3 (C0 reserve aux donnees publiques internes), titre
ALTER TABLE public.employee_documents ADD CONSTRAINT ck_employee_documents_values
  CHECK (confidentiality IN ('C1', 'C2', 'C3') AND char_length(title) BETWEEN 1 AND 200);
ALTER TABLE public.document_types ADD CONSTRAINT ck_document_types_values
  CHECK (default_confidentiality IN ('C1', 'C2', 'C3') AND jsonb_typeof(labels) = 'object');

-- Un fichier ne sert qu'a l'usage pour lequel il a ete depose
CREATE OR REPLACE FUNCTION public.ghr_check_file_purpose() RETURNS trigger
  LANGUAGE plpgsql
AS $f$
DECLARE
  expected "FilePurpose";
  file_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'employee_documents' THEN
    expected := 'EMPLOYEE_DOCUMENT';
    file_id := NEW.file_id;
  ELSE
    expected := 'EMPLOYEE_PHOTO';
    file_id := NEW.photo_file_id;
  END IF;
  IF file_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.files f
     WHERE f.tenant_id = NEW.tenant_id AND f.id = file_id AND f.purpose = expected
  ) THEN
    RAISE EXCEPTION 'File % cannot be used as %', file_id, expected USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$f$;

CREATE TRIGGER trg_employee_documents_file_purpose
  BEFORE INSERT OR UPDATE OF file_id ON public.employee_documents
  FOR EACH ROW EXECUTE FUNCTION public.ghr_check_file_purpose();
CREATE TRIGGER trg_employees_photo_purpose
  BEFORE INSERT OR UPDATE OF photo_file_id ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.ghr_check_file_purpose();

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

  -- ---- Schema public (donnees tenant, RLS) ----------------------------------
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;

  -- SuperAdmin : uniquement l'identite necessaire au provisioning. AUCUNE donnee RH.
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ghr_platform;
  GRANT SELECT (id, tenant_id, email, display_name, status, locale, timezone, mfa_enabled,
                last_login_at, created_at, updated_at, created_by, updated_by, version)
    ON public.users TO ghr_platform;
  GRANT INSERT (id, tenant_id, email, display_name, status, locale, timezone, mfa_enabled,
                failed_login_count, version, created_at, updated_at, created_by)
    ON public.users TO ghr_platform;
  GRANT UPDATE (display_name, status, updated_at, updated_by, version) ON public.users TO ghr_platform;
  GRANT SELECT, INSERT ON public.roles, public.role_permissions, public.user_role_assignments,
                          public.assignment_scopes TO ghr_platform;
  GRANT SELECT, INSERT, UPDATE ON public.security_policies, public.user_invitations TO ghr_platform;
  GRANT INSERT ON public.audit_logs, public.outbox_events TO ghr_platform;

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
