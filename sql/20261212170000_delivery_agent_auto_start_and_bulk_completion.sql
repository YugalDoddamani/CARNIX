-- Start a delivery route when it is assigned and support atomic all-task completion.
BEGIN;

CREATE OR REPLACE FUNCTION public.start_delivery_run_on_assignment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $function$
BEGIN
  IF NEW.status='assigned' THEN
    NEW.status:='in-progress';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.start_delivery_run_on_assignment() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS delivery_runs_start_on_assignment ON public.delivery_runs;
CREATE TRIGGER delivery_runs_start_on_assignment
  BEFORE INSERT ON public.delivery_runs
  FOR EACH ROW EXECUTE FUNCTION public.start_delivery_run_on_assignment();

CREATE OR REPLACE FUNCTION public.start_delivery_tasks_on_assignment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $function$
BEGIN
  IF NEW.delivery_status='assigned' THEN NEW.delivery_status:='in-progress'; END IF;
  IF NEW.pickup_status='assigned' THEN NEW.pickup_status:='in-progress'; END IF;
  UPDATE public.delivery_runs
  SET status='in-progress',updated_at=now()
  WHERE id=NEW.run_id AND status='assigned';
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.start_delivery_tasks_on_assignment() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS delivery_stops_start_on_assignment ON public.delivery_stops;
CREATE TRIGGER delivery_stops_start_on_assignment
  BEFORE INSERT OR UPDATE ON public.delivery_stops
  FOR EACH ROW EXECUTE FUNCTION public.start_delivery_tasks_on_assignment();

-- Existing assigned work is now considered active, so agents can complete it directly.
UPDATE public.delivery_stops
SET delivery_status=CASE WHEN delivery_status='assigned' THEN 'in-progress' ELSE delivery_status END,
    pickup_status=CASE WHEN pickup_status='assigned' THEN 'in-progress' ELSE pickup_status END
WHERE delivery_status='assigned' OR pickup_status='assigned';
UPDATE public.delivery_runs r
SET status='in-progress',updated_at=now()
WHERE r.status='assigned'
  AND EXISTS (SELECT 1 FROM public.delivery_stops s WHERE s.run_id=r.id AND
    (s.delivery_status='in-progress' OR s.pickup_status='in-progress'));

-- Keep a consistent lock order (route first, then stop) across individual and bulk completion.
CREATE OR REPLACE FUNCTION public.update_delivery_stop_task(p_stop_id uuid,p_task_type text,p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE
  v_stop public.delivery_stops%ROWTYPE;
  v_run public.delivery_runs%ROWTYPE;
  v_run_id uuid;
  v_role text;
  v_current text;
  v_all_done boolean;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  SELECT run_id INTO v_run_id FROM public.delivery_stops WHERE id=p_stop_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery stop not found'; END IF;
  SELECT * INTO v_run FROM public.delivery_runs WHERE id=v_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery route not found'; END IF;
  IF v_role='delivery_agent' AND v_run.agent_id<>auth.uid() THEN RAISE EXCEPTION 'This stop is not assigned to you'; END IF;
  IF v_role<>'delivery_agent' AND NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery route access is required'; END IF;
  SELECT * INTO v_stop FROM public.delivery_stops WHERE id=p_stop_id AND run_id=v_run.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery stop not found'; END IF;
  IF v_run.status='cancelled' THEN RAISE EXCEPTION 'This route has been cancelled'; END IF;
  IF p_task_type='delivery' THEN v_current:=v_stop.delivery_status;
  ELSIF p_task_type='pickup' THEN v_current:=v_stop.pickup_status;
  ELSE RAISE EXCEPTION 'Unknown delivery task'; END IF;
  IF v_current IS NULL THEN RAISE EXCEPTION 'This task is not assigned to this stop'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('in-progress','completed') THEN RAISE EXCEPTION 'Choose a valid stop status'; END IF;
  IF v_current='completed' THEN RETURN; END IF;
  IF p_status='completed' AND p_task_type='delivery' THEN
    UPDATE public.delivery_stops SET delivery_status='completed',completed_at=coalesce(completed_at,now()) WHERE id=p_stop_id;
    UPDATE public.cases c SET status='delivered',delivered_at=current_date
    WHERE c.status='ready-for-dispatch' AND EXISTS (SELECT 1 FROM public.delivery_stop_cases sc WHERE sc.stop_id=p_stop_id AND sc.case_id=c.id);
  ELSIF p_task_type='delivery' THEN
    UPDATE public.delivery_stops SET delivery_status=p_status WHERE id=p_stop_id;
  ELSIF p_task_type='pickup' THEN
    UPDATE public.delivery_stops SET pickup_status=p_status,completed_at=CASE WHEN p_status='completed' THEN coalesce(completed_at,now()) ELSE completed_at END WHERE id=p_stop_id;
  END IF;
  IF p_status='in-progress' THEN UPDATE public.delivery_runs SET status='in-progress',updated_at=now() WHERE id=v_run.id AND status='assigned'; END IF;
  SELECT NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s WHERE s.run_id=v_run.id
      AND (s.delivery_status IS NOT NULL AND s.delivery_status<>'completed'
        OR s.pickup_status IS NOT NULL AND s.pickup_status<>'completed')
  ) INTO v_all_done;
  UPDATE public.delivery_runs SET status=CASE WHEN v_all_done THEN 'completed' ELSE 'in-progress' END,updated_at=now() WHERE id=v_run.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_delivery_stop_task(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_stop_task(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_delivery_run(p_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,auth
AS $function$
DECLARE
  v_run public.delivery_runs%ROWTYPE;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  SELECT * INTO v_run FROM public.delivery_runs WHERE id=p_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery route not found'; END IF;
  IF v_role='delivery_agent' AND v_run.agent_id<>auth.uid() THEN RAISE EXCEPTION 'This route is not assigned to you'; END IF;
  IF v_role<>'delivery_agent' AND NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery route access is required'; END IF;
  IF v_run.status='cancelled' THEN RAISE EXCEPTION 'This route has been cancelled'; END IF;
  IF v_run.status='completed' THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s WHERE s.run_id=p_run_id
      AND (s.delivery_status IS NOT NULL OR s.pickup_status IS NOT NULL)
  ) THEN RAISE EXCEPTION 'This route has no assigned tasks'; END IF;

  UPDATE public.delivery_stops
  SET delivery_status=CASE WHEN delivery_status IS NOT NULL THEN 'completed' ELSE NULL END,
      pickup_status=CASE WHEN pickup_status IS NOT NULL THEN 'completed' ELSE NULL END,
      completed_at=coalesce(completed_at,now())
  WHERE run_id=p_run_id
    AND ((delivery_status IS NOT NULL AND delivery_status<>'completed')
      OR (pickup_status IS NOT NULL AND pickup_status<>'completed'));

  UPDATE public.cases c
  SET status='delivered',delivered_at=current_date
  WHERE c.status='ready-for-dispatch'
    AND EXISTS (
      SELECT 1 FROM public.delivery_stop_cases sc
      JOIN public.delivery_stops s ON s.id=sc.stop_id
      WHERE s.run_id=p_run_id AND s.delivery_status='completed' AND sc.case_id=c.id
    );

  UPDATE public.delivery_runs SET status='completed',updated_at=now() WHERE id=p_run_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.complete_delivery_run(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_delivery_run(uuid) TO authenticated;

COMMIT;
