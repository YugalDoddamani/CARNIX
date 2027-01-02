-- list_production_technicians returns an `id` output column. In PL/pgSQL that
-- output name is a variable, so every users.id reference in the function must
-- be qualified to avoid `column reference "id" is ambiguous` on page load.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_production_technicians()
RETURNS TABLE(id uuid, name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
BEGIN
  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = auth.uid();

  IF auth.uid() IS NULL OR coalesce(v_role, '') NOT IN ('admin', 'management', 'reception') THEN
    RAISE EXCEPTION 'Production assignment access is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT u.id, u.name
    FROM public.users AS u
    WHERE u.role = 'tech'
    ORDER BY lower(u.name), u.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.list_production_technicians() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_production_technicians() TO authenticated;

COMMIT;
