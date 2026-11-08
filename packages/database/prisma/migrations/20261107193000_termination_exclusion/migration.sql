-- Un seul depart non annule par emploi (ADR-054) : contrainte d'EXCLUSION (egalite), qui
-- remplace l'index unique partiel. Prisma ignore les exclusions : il ne la supprimera pas,
-- et ne deduit pas une relation 1-1 (un emploi peut avoir plusieurs departs annules).

-- DropIndex
DROP INDEX "ux_employee_terminations_one_active";

-- CreateIndex
CREATE INDEX "employee_terminations_tenant_id_employment_id_idx" ON "employee_terminations"("tenant_id", "employment_id");

ALTER TABLE public.employee_terminations ADD CONSTRAINT ex_employee_terminations_one_active
  EXCLUDE USING btree (tenant_id WITH =, employment_id WITH =) WHERE (status = 'PLANNED');

SELECT public.ghr_apply_security();