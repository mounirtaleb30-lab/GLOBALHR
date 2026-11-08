-- ADR-052 : le controle « parent de la meme societe » ne s'applique qu'a un parent VISIBLE
-- (meme tenant). Un parent d'un autre tenant est invisible sous RLS : la cle etrangere
-- composite (tenant_id, parent_id) le refuse avec son propre code (23503), qui reste le
-- signal attendu d'une tentative de liaison inter-tenant (test d'integrite ISO).
CREATE OR REPLACE FUNCTION public.org_unit_versions_parent_company() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  parent_company uuid;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT company_id INTO parent_company
    FROM public.organizational_units WHERE tenant_id = NEW.tenant_id AND id = NEW.parent_id;
  IF FOUND AND parent_company IS DISTINCT FROM (
    SELECT company_id FROM public.organizational_units WHERE tenant_id = NEW.tenant_id AND id = NEW.org_unit_id
  ) THEN
    RAISE EXCEPTION 'the parent unit belongs to another company';
  END IF;
  RETURN NEW;
END
$$;

SELECT public.ghr_apply_security();
