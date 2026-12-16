-- Delivery Agents consume a filtered route RPC rather than case-level, QC, or
-- production datasets. Keep the assigned case IDs management-only as well.
BEGIN;
DROP POLICY IF EXISTS delivery_stop_cases_read ON public.delivery_stop_cases;
CREATE POLICY delivery_stop_cases_read ON public.delivery_stop_cases FOR SELECT TO authenticated
  USING (public.can_manage_delivery());

DROP POLICY IF EXISTS case_events_authenticated_read ON public.case_events;
CREATE POLICY case_events_non_delivery_agent_read ON public.case_events FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS production_tasks_authenticated_read ON public.production_tasks;
CREATE POLICY production_tasks_non_delivery_agent_read ON public.production_tasks FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS qc_reviews_authenticated_read ON public.qc_reviews;
CREATE POLICY qc_reviews_non_delivery_agent_read ON public.qc_reviews FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
COMMIT;
