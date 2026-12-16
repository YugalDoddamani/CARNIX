-- Reject malformed/anonymous task updates before evaluating assignment ownership.
CREATE OR REPLACE FUNCTION public.update_delivery_stop_task(p_stop_id uuid,p_task_type text,p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE
  v_stop public.delivery_stops%ROWTYPE;
  v_run public.delivery_runs%ROWTYPE;
  v_role text;
  v_current text;
  v_all_done boolean;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  SELECT s.* INTO v_stop FROM public.delivery_stops s WHERE s.id=p_stop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery stop not found'; END IF;
  SELECT r.* INTO v_run FROM public.delivery_runs r WHERE r.id=v_stop.run_id FOR UPDATE;
  IF v_role='delivery_agent' AND v_run.agent_id<>auth.uid() THEN RAISE EXCEPTION 'This stop is not assigned to you'; END IF;
  IF v_role<>'delivery_agent' AND NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery route access is required'; END IF;
  IF v_run.status='cancelled' THEN RAISE EXCEPTION 'This route has been cancelled'; END IF;
  IF p_task_type='delivery' THEN v_current:=v_stop.delivery_status;
  ELSIF p_task_type='pickup' THEN v_current:=v_stop.pickup_status;
  ELSE RAISE EXCEPTION 'Unknown delivery task'; END IF;
  IF v_current IS NULL THEN RAISE EXCEPTION 'This task is not assigned to this stop'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('in-progress','completed') THEN RAISE EXCEPTION 'Choose a valid stop status'; END IF;
  IF v_current='completed' THEN RETURN; END IF;
  IF p_status='completed' AND p_task_type='delivery' THEN
    UPDATE public.delivery_stops SET delivery_status='completed',completed_at=now() WHERE id=p_stop_id;
    UPDATE public.cases c SET status='delivered',delivered_at=current_date
    WHERE c.status='ready-for-dispatch' AND EXISTS (SELECT 1 FROM public.delivery_stop_cases sc WHERE sc.stop_id=p_stop_id AND sc.case_id=c.id);
  ELSIF p_task_type='delivery' THEN
    UPDATE public.delivery_stops SET delivery_status=p_status WHERE id=p_stop_id;
  ELSIF p_task_type='pickup' THEN
    UPDATE public.delivery_stops SET pickup_status=p_status,completed_at=CASE WHEN p_status='completed' THEN now() ELSE completed_at END WHERE id=p_stop_id;
  END IF;
  IF p_status='in-progress' THEN UPDATE public.delivery_runs SET status='in-progress',updated_at=now() WHERE id=v_run.id AND status='assigned'; END IF;
  SELECT NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s WHERE s.run_id=v_run.id
      AND ((s.delivery_status IS NOT NULL AND s.delivery_status<>'completed')
        OR (s.pickup_status IS NOT NULL AND s.pickup_status<>'completed'))
  ) INTO v_all_done;
  UPDATE public.delivery_runs SET status=CASE WHEN v_all_done THEN 'completed' ELSE 'in-progress' END,updated_at=now() WHERE id=v_run.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_delivery_stop_task(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_stop_task(uuid,text,text) TO authenticated;
