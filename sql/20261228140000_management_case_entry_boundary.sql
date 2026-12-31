-- Keep Management out of Price List data, including price-backed case intake.
-- Management can continue managing existing cases and invoices; new case intake
-- is limited to Admin and Reception, which can read the price catalog.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_case_intake_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
BEGIN
  IF coalesce(auth.role(),'') = 'service_role' THEN RETURN NEW; END IF;
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF auth.uid() IS NULL OR coalesce(v_role,'') NOT IN ('admin','reception') THEN
    RAISE EXCEPTION 'Only Admin or Reception can create a case intake record'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_case_intake_role() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cases_guard_case_intake_role ON public.cases;
CREATE TRIGGER cases_guard_case_intake_role
  BEFORE INSERT ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.guard_case_intake_role();

-- Restrict the transactional intake RPC, which remains the standard case+stages
-- path, to the same roles as the database trigger.
DO $case_rpc$
DECLARE
  v_definition text;
  v_old text := 'IF v_role NOT IN (''admin'', ''management'', ''reception'') THEN';
  v_new text := 'IF v_role NOT IN (''admin'', ''reception'') THEN';
BEGIN
  v_definition := pg_get_functiondef('public.create_case_with_stages(jsonb,jsonb)'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find create-case role guard';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);

  v_definition := pg_get_functiondef('public.create_related_case_with_stages(jsonb,jsonb,uuid,text,text)'::regprocedure);
  v_old := 'v_role NOT IN (''admin'',''management'',''reception'')';
  v_new := 'v_role NOT IN (''admin'',''reception'')';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find related-case role guard';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$case_rpc$;

COMMIT;
