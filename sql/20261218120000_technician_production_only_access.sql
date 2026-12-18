-- Keep technicians in their own production work queue and remove access to
-- billing state, QC activity, dispatch activity, and other teams' assignments.
BEGIN;

CREATE OR REPLACE FUNCTION public.is_production_technician()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,auth AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='tech');
$function$;
REVOKE ALL ON FUNCTION public.is_production_technician() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.is_production_technician() TO authenticated;

-- This RPC is the only case-context read available to a technician. It returns
-- production identifiers and work labels only: never payment, invoice, QC, or
-- dispatch metadata, and only for tasks currently assigned to auth.uid().
CREATE OR REPLACE FUNCTION public.get_my_production_work()
RETURNS TABLE(
  task_id uuid, case_id uuid, title text, instructions text, task_position integer,
  task_status text, assigned_to uuid, blocked_reason text, started_at timestamptz,
  completed_at timestamptz, created_at timestamptz, doctor_name text,
  patient_identifier text, delivery_date date, case_stages jsonb
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,auth AS $function$
BEGIN
  IF NOT public.is_production_technician() THEN
    RAISE EXCEPTION 'Technician production access is required';
  END IF;
  RETURN QUERY
    SELECT pt.id,pt.case_id,pt.title,pt.instructions,pt.position,pt.status,pt.assigned_to,
      pt.blocked_reason,pt.started_at,pt.completed_at,pt.created_at,c.doctor_name,
      c.patient_identifier,c.delivery_date,
      coalesce((SELECT jsonb_agg(jsonb_build_object('case_type',cs.case_type,'label',cs.label,'quantity',cs.quantity) ORDER BY cs.id)
        FROM public.case_stages cs WHERE cs.case_id=c.id),'[]'::jsonb)
    FROM public.production_tasks pt
    JOIN public.cases c ON c.id=pt.case_id
    WHERE pt.assigned_to=auth.uid() AND pt.status<>'completed'
    ORDER BY pt.position,pt.created_at;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_my_production_work() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_production_work() TO authenticated;

-- Direct table reads cannot expose payment_status even for a case assigned to a
-- technician. Technicians receive only the safe RPC projection above.
DROP POLICY IF EXISTS cases_read_non_delivery_agent ON public.cases;
DROP POLICY IF EXISTS cases_read_non_tech_non_delivery ON public.cases;
CREATE POLICY cases_read_non_tech_non_delivery ON public.cases FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS "cases update" ON public.cases;
DROP POLICY IF EXISTS cases_update_non_tech ON public.cases;
CREATE POLICY cases_update_non_tech ON public.cases FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));

DROP POLICY IF EXISTS case_stages_read_non_delivery_agent ON public.case_stages;
CREATE POLICY case_stages_read_non_tech_non_delivery ON public.case_stages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));

DROP POLICY IF EXISTS production_tasks_non_delivery_agent_read ON public.production_tasks;
CREATE POLICY production_tasks_scoped_read ON public.production_tasks FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role<>'delivery_agent')
    AND (NOT public.is_production_technician() OR assigned_to=auth.uid()));
DROP POLICY IF EXISTS production_tasks_authenticated_insert ON public.production_tasks;
CREATE POLICY production_tasks_management_insert ON public.production_tasks FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_operations());
DROP POLICY IF EXISTS production_tasks_authenticated_update ON public.production_tasks;
CREATE POLICY production_tasks_scoped_update ON public.production_tasks FOR UPDATE TO authenticated
  USING (public.can_manage_operations() OR (public.is_production_technician() AND assigned_to=auth.uid()))
  WITH CHECK (public.can_manage_operations() OR (public.is_production_technician() AND assigned_to=auth.uid()));

DROP POLICY IF EXISTS case_events_non_delivery_agent_read ON public.case_events;
CREATE POLICY case_events_non_tech_non_delivery_read ON public.case_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS qc_reviews_non_delivery_agent_read ON public.qc_reviews;
CREATE POLICY qc_reviews_non_tech_non_delivery_read ON public.qc_reviews FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));

DROP POLICY IF EXISTS dispatches_authenticated_read ON public.dispatches;
CREATE POLICY dispatches_non_tech_read ON public.dispatches FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS dispatch_items_authenticated_read ON public.dispatch_items;
CREATE POLICY dispatch_items_non_tech_read ON public.dispatch_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS dispatch_batches_authenticated_read ON public.dispatch_batches;
CREATE POLICY dispatch_batches_non_tech_read ON public.dispatch_batches FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS dispatch_trays_authenticated_read ON public.dispatch_trays;
CREATE POLICY dispatch_trays_non_tech_read ON public.dispatch_trays FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));

DROP POLICY IF EXISTS doctors_authenticated_read ON public.doctors;
CREATE POLICY doctors_non_tech_read ON public.doctors FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS "inventory read" ON public.inventory;
CREATE POLICY inventory_non_tech_read ON public.inventory FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));
DROP POLICY IF EXISTS "price_list read" ON public.price_list;
CREATE POLICY price_list_non_tech_read ON public.price_list FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role NOT IN ('tech','delivery_agent')));

COMMIT;
