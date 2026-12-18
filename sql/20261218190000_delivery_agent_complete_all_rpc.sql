-- Expose the atomic route-completion RPC used by the agent's "Complete all" action.
-- Kept as a forward-only deployment fix so it can repair environments where the
-- original bulk-completion migration was skipped.
BEGIN;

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
  IF v_role='delivery_agent' AND v_run.agent_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'This route is not assigned to you';
  END IF;
  IF v_role<>'delivery_agent' AND NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery route access is required';
  END IF;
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
NOTIFY pgrst, 'reload schema';
