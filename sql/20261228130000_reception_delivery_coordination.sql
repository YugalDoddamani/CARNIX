-- Reception is a delivery coordinator: it may assign delivery agents and manage
-- route handoffs, while delivery agents remain restricted to assigned stops.
BEGIN;

CREATE OR REPLACE FUNCTION public.can_manage_delivery()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND role IN ('admin','management','reception','dispatcher')
  );
$function$;
REVOKE ALL ON FUNCTION public.can_manage_delivery() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_delivery() TO authenticated;

COMMIT;
