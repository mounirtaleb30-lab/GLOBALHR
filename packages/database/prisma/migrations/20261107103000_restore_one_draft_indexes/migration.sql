-- Rétablit l'unicité du brouillon de workflow (ADR-049), supprimée par erreur par la
-- migration 20261106202119_builder : l'index partiel, créé en SQL manuel, était inconnu du
-- schéma Prisma. Les deux index « un seul brouillon » sont désormais déclarés dans le schéma
-- (@@unique ... where), ce qui empêche toute migration générée de les supprimer à nouveau.

-- CreateIndex
CREATE UNIQUE INDEX "ux_workflow_versions_one_draft" ON "workflow_versions"("definition_id") WHERE (status = 'DRAFT');

SELECT public.ghr_apply_security();
