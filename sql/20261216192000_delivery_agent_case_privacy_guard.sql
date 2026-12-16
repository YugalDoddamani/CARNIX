-- The original schema names the broad case SELECT policy with a space; remove it
-- so Delivery Agents cannot bypass their assignment-scoped route RPC.
BEGIN;
DROP POLICY IF EXISTS "cases read" ON public.cases;
DROP POLICY IF EXISTS cases_read_non_delivery_agent ON public.cases;
CREATE POLICY cases_read_non_delivery_agent ON public.cases FOR SELECT TO authenticated
  USING (auth.role()='authenticated' AND NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'
  ));
COMMIT;
