-- CreateTable
CREATE TABLE "org_unit_closure" (
    "tenant_id" UUID NOT NULL,
    "ancestor_id" UUID NOT NULL,
    "descendant_id" UUID NOT NULL,
    "depth" INTEGER NOT NULL,

    CONSTRAINT "org_unit_closure_pkey" PRIMARY KEY ("tenant_id","ancestor_id","descendant_id")
);

-- CreateTable
CREATE TABLE "org_closure_states" (
    "tenant_id" UUID NOT NULL,
    "as_of" DATE NOT NULL,
    "refreshed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_closure_states_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE INDEX "org_unit_closure_tenant_id_descendant_id_idx" ON "org_unit_closure"("tenant_id", "descendant_id");

-- AddForeignKey
ALTER TABLE "org_unit_closure" ADD CONSTRAINT "org_unit_closure_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_closure_states" ADD CONSTRAINT "org_closure_states_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PARTIE MANUELLE (ADR-052)
ALTER TABLE public.org_unit_closure ADD CONSTRAINT fk_org_unit_closure_ancestor
  FOREIGN KEY (tenant_id, ancestor_id) REFERENCES public.organizational_units (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE public.org_unit_closure ADD CONSTRAINT fk_org_unit_closure_descendant
  FOREIGN KEY (tenant_id, descendant_id) REFERENCES public.organizational_units (tenant_id, id) ON DELETE CASCADE;
ALTER TABLE public.org_unit_closure ADD CONSTRAINT ck_org_unit_closure_depth
  CHECK (depth >= 0 AND (depth = 0) = (ancestor_id = descendant_id));

-- Une unite ne depend que d'une unite de la MEME societe (garanti par la base)
CREATE OR REPLACE FUNCTION public.org_unit_versions_parent_company() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND (
    SELECT company_id FROM public.organizational_units WHERE tenant_id = NEW.tenant_id AND id = NEW.parent_id
  ) IS DISTINCT FROM (
    SELECT company_id FROM public.organizational_units WHERE tenant_id = NEW.tenant_id AND id = NEW.org_unit_id
  ) THEN
    RAISE EXCEPTION 'the parent unit belongs to another company';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER trg_org_unit_versions_parent_company
  BEFORE INSERT OR UPDATE OF parent_id, org_unit_id ON public.org_unit_versions
  FOR EACH ROW EXECUTE FUNCTION public.org_unit_versions_parent_company();

-- Recalcul de la table de fermeture du tenant courant (RLS) pour la structure en vigueur a
-- p_as_of. Verrou consultatif par tenant : serialise avec les changements de structure.
CREATE OR REPLACE FUNCTION public.org_refresh_closure(p_as_of date) RETURNS integer
  LANGUAGE plpgsql
AS $$
DECLARE
  t uuid := public.app_current_tenant();
  n integer;
BEGIN
  IF t IS NULL THEN
    RAISE EXCEPTION 'org_refresh_closure requires a tenant context';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ghr:org-structure:' || t::text, 0));
  DELETE FROM public.org_unit_closure WHERE tenant_id = t;
  WITH RECURSIVE active AS (
    SELECT org_unit_id AS id, parent_id
      FROM public.org_unit_versions
     WHERE tenant_id = t AND valid_from <= p_as_of AND (valid_to IS NULL OR valid_to > p_as_of)
  ), walk (ancestor_id, descendant_id, depth) AS (
    SELECT id, id, 0 FROM active
    UNION ALL
    SELECT a.parent_id, w.descendant_id, w.depth + 1
      FROM walk w JOIN active a ON a.id = w.ancestor_id
     WHERE a.parent_id IS NOT NULL AND w.depth < 100
  )
  INSERT INTO public.org_unit_closure (tenant_id, ancestor_id, descendant_id, depth)
  SELECT t, ancestor_id, descendant_id, min(depth) FROM walk GROUP BY ancestor_id, descendant_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.org_closure_states (tenant_id, as_of, refreshed_at)
  VALUES (t, p_as_of, now())
  ON CONFLICT (tenant_id) DO UPDATE SET as_of = EXCLUDED.as_of, refreshed_at = EXCLUDED.refreshed_at;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION public.org_refresh_closure(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.org_refresh_closure(date) TO ghr_app, ghr_worker;

-- Etat initial : fermeture des structures existantes (seed, donnees de demonstration)
DO $$
DECLARE
  r record;
BEGIN
  -- RLS forcee meme pour le proprietaire : contexte positionne tenant par tenant
  FOR r IN SELECT id FROM platform.tenants LOOP
    PERFORM set_config('app.tenant_id', r.id::text, true);
    PERFORM public.org_refresh_closure(current_date);
  END LOOP;
END
$$;

SELECT public.ghr_apply_security();
