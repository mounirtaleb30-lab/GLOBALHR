-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('ACTIVE', 'PENDING_APPROVAL', 'REJECTED');

-- CreateEnum
CREATE TYPE "WorkflowVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "WorkflowInstanceStatus" AS ENUM ('RUNNING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ERROR');

-- CreateEnum
CREATE TYPE "WorkflowTaskStatus" AS ENUM ('OPEN', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "user_role_assignments" ADD COLUMN     "status" "AssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "workflow_instance_id" UUID;

-- CreateTable
CREATE TABLE "workflow_definitions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "subject_type" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "workflow_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "WorkflowVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "graph" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_instances" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "initiator_user_id" UUID,
    "status" "WorkflowInstanceStatus" NOT NULL DEFAULT 'RUNNING',
    "state" JSONB NOT NULL,
    "context" JSONB NOT NULL,
    "excluded_user_ids" UUID[],
    "error" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "workflow_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "instance_id" UUID NOT NULL,
    "node_key" TEXT NOT NULL,
    "assignee_user_id" UUID NOT NULL,
    "status" "WorkflowTaskStatus" NOT NULL DEFAULT 'OPEN',
    "due_at" TIMESTAMPTZ(6),
    "decided_at" TIMESTAMPTZ(6),
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "instance_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "node_key" TEXT,
    "actor_user_id" UUID,
    "payload" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_definitions_tenant_id_subject_type_idx" ON "workflow_definitions"("tenant_id", "subject_type");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definitions_tenant_id_id_key" ON "workflow_definitions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definitions_tenant_id_code_key" ON "workflow_definitions"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "workflow_versions_tenant_id_definition_id_status_idx" ON "workflow_versions"("tenant_id", "definition_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_versions_tenant_id_id_key" ON "workflow_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_versions_definition_id_version_number_key" ON "workflow_versions"("definition_id", "version_number");

-- CreateIndex
CREATE INDEX "workflow_instances_tenant_id_subject_type_subject_id_idx" ON "workflow_instances"("tenant_id", "subject_type", "subject_id");

-- CreateIndex
CREATE INDEX "workflow_instances_tenant_id_status_started_at_idx" ON "workflow_instances"("tenant_id", "status", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "workflow_instances_tenant_id_id_key" ON "workflow_instances"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "workflow_tasks_tenant_id_assignee_user_id_status_due_at_idx" ON "workflow_tasks"("tenant_id", "assignee_user_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "workflow_tasks_tenant_id_instance_id_idx" ON "workflow_tasks"("tenant_id", "instance_id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_tasks_tenant_id_id_key" ON "workflow_tasks"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "workflow_events_tenant_id_instance_id_occurred_at_idx" ON "workflow_events"("tenant_id", "instance_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "workflow_definitions" ADD CONSTRAINT "workflow_definitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "fk_workflow_versions_definition" FOREIGN KEY ("tenant_id", "definition_id") REFERENCES "workflow_definitions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_instances" ADD CONSTRAINT "workflow_instances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_instances" ADD CONSTRAINT "fk_workflow_instances_version" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "workflow_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_tasks" ADD CONSTRAINT "workflow_tasks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_tasks" ADD CONSTRAINT "fk_workflow_tasks_instance" FOREIGN KEY ("tenant_id", "instance_id") REFERENCES "workflow_instances"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_events" ADD CONSTRAINT "workflow_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_events" ADD CONSTRAINT "fk_workflow_events_instance" FOREIGN KEY ("tenant_id", "instance_id") REFERENCES "workflow_instances"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PARTIE MANUELLE (ADR-049)
ALTER TABLE public.workflow_versions ADD CONSTRAINT ck_workflow_versions_number CHECK (version_number >= 1);
ALTER TABLE public.workflow_versions ADD CONSTRAINT ck_workflow_versions_published
  CHECK ((status = 'DRAFT') = (published_at IS NULL));
-- Un seul brouillon par définition
CREATE UNIQUE INDEX ux_workflow_versions_one_draft
  ON public.workflow_versions (definition_id) WHERE status = 'DRAFT';
ALTER TABLE public.user_role_assignments ADD CONSTRAINT ck_user_role_assignments_pending
  CHECK (status <> 'PENDING_APPROVAL' OR workflow_instance_id IS NOT NULL);

-- Version publiee IMMUABLE : seule la mise hors service (PUBLISHED -> RETIRED) est permise,
-- jamais la suppression (des instances s'y referent)
CREATE OR REPLACE FUNCTION public.workflow_versions_immutable() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'published workflow versions cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
       NEW.graph IS DISTINCT FROM OLD.graph
    OR NEW.definition_id IS DISTINCT FROM OLD.definition_id
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.published_at IS DISTINCT FROM OLD.published_at
    OR NOT (NEW.status = OLD.status OR (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED'))
  ) THEN
    RAISE EXCEPTION 'published workflow versions are immutable';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_workflow_versions_immutable
  BEFORE UPDATE OR DELETE ON public.workflow_versions
  FOR EACH ROW EXECUTE FUNCTION public.workflow_versions_immutable();

-- Historique des instances : ajout seul
CREATE TRIGGER trg_workflow_events_immutable
  BEFORE UPDATE OR DELETE ON public.workflow_events
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_immutable();

SELECT public.ghr_apply_security();