-- Delivery agents can record a failed delivery stop, and a failed stop is a
-- terminal outcome instead of a state that "Complete all" silently overwrites.
--
-- Why:
--   * The agent's screen only offered "Mark delivered" / "Mark picked up".
--     When a clinic was closed the agent had to either mark a delivery that did
--     not happen, or leave the route permanently open.
--   * "Complete all tasks" set every remaining task to completed, which would
--     have erased a failure if one had existed.
BEGIN;

-- A stop can now end as 'failed'. A short reason is stored with it.
-- The status rule may have been created inline (and therefore named by Postgres),
-- so every check that mentions only delivery_status is replaced, not just the
-- conventional name. The "must have a task" check mentions pickup_status too and
-- is left untouched.
DO $status_check$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.delivery_stops'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%delivery_status%'
      AND pg_get_constraintdef(oid) NOT LIKE '%pickup_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.delivery_stops DROP CONSTRAINT %I', r.conname);
  END LOOP;
END;
$status_check$;
ALTER TABLE public.delivery_stops ADD CONSTRAINT delivery_stops_delivery_status_check
  CHECK (delivery_status IS NULL OR delivery_status IN ('assigned', 'in-progress', 'completed', 'failed'));
ALTER TABLE public.delivery_stops ADD COLUMN IF NOT EXISTS delivery_note text NULL;
DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.delivery_stops'::regclass AND conname = 'delivery_stops_delivery_note_length'
  ) THEN
    ALTER TABLE public.delivery_stops ADD CONSTRAINT delivery_stops_delivery_note_length
      CHECK (delivery_note IS NULL OR length(delivery_note) <= 300);
  END IF;
END;
$constraint$;

-- ---------------------------------------------------------------------------
-- Mark a delivery stop as failed. Allowed for the assigned delivery agent or for
-- dispatch management. Cases on the stop are NOT forced to a new status: a case
-- that is still 'ready-for-dispatch' stays available for the next route, and a
-- case already handed over keeps its dispatch record for management to resolve.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fail_delivery_stop(p_stop_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_stop public.delivery_stops%ROWTYPE;
  v_run public.delivery_runs%ROWTYPE;
  v_role text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_case record;
  v_all_done boolean;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'A signed-in lab user is required' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL OR length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Add a short reason (at least 3 characters) for the failed delivery';
  END IF;
  IF length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Keep the reason under 300 characters';
  END IF;

  SELECT * INTO v_stop FROM public.delivery_stops WHERE id = p_stop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery stop not found';
  END IF;
  SELECT * INTO v_run FROM public.delivery_runs WHERE id = v_stop.run_id FOR UPDATE;
  IF v_role = 'delivery_agent' AND v_run.agent_id <> auth.uid() THEN
    RAISE EXCEPTION 'This stop is not assigned to you' USING ERRCODE = '42501';
  END IF;
  IF v_role <> 'delivery_agent' AND NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery route access is required' USING ERRCODE = '42501';
  END IF;
  IF v_run.status = 'cancelled' THEN
    RAISE EXCEPTION 'This route has been cancelled';
  END IF;
  IF v_stop.delivery_status IS NULL THEN
    RAISE EXCEPTION 'This stop has no delivery task to report';
  END IF;
  IF v_stop.delivery_status = 'completed' THEN
    RAISE EXCEPTION 'This delivery is already marked as completed';
  END IF;

  UPDATE public.delivery_stops
    SET delivery_status = 'failed', delivery_note = v_reason, completed_at = coalesce(completed_at, now())
    WHERE id = p_stop_id;

  FOR v_case IN
    SELECT sc.case_id FROM public.delivery_stop_cases sc WHERE sc.stop_id = p_stop_id
  LOOP
    PERFORM public.record_case_event(
      v_case.case_id,
      'delivery.stop_failed',
      jsonb_build_object('stop_id', p_stop_id, 'reason', v_reason)
    );
  END LOOP;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s
    WHERE s.run_id = v_run.id
      AND ((s.delivery_status IS NOT NULL AND s.delivery_status NOT IN ('completed', 'failed'))
        OR (s.pickup_status IS NOT NULL AND s.pickup_status <> 'completed'))
  ) INTO v_all_done;

  UPDATE public.delivery_runs
    SET status = CASE WHEN v_all_done THEN 'completed' ELSE 'in-progress' END,
        updated_at = now()
    WHERE id = v_run.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.fail_delivery_stop(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_delivery_stop(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Completing a single stop must not resurrect a failed one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_delivery_stop_task(p_stop_id uuid, p_task_type text, p_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_stop public.delivery_stops%ROWTYPE;
  v_run public.delivery_runs%ROWTYPE;
  v_role text;
  v_current text;
  v_all_done boolean;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  SELECT s.* INTO v_stop FROM public.delivery_stops s WHERE s.id = p_stop_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery stop not found'; END IF;
  SELECT r.* INTO v_run FROM public.delivery_runs r WHERE r.id = v_stop.run_id FOR UPDATE;
  IF v_role = 'delivery_agent' AND v_run.agent_id <> auth.uid() THEN RAISE EXCEPTION 'This stop is not assigned to you'; END IF;
  IF v_role <> 'delivery_agent' AND NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery route access is required'; END IF;
  IF v_run.status = 'cancelled' THEN RAISE EXCEPTION 'This route has been cancelled'; END IF;
  IF p_task_type = 'delivery' THEN v_current := v_stop.delivery_status;
  ELSIF p_task_type = 'pickup' THEN v_current := v_stop.pickup_status;
  ELSE RAISE EXCEPTION 'Unknown delivery task'; END IF;
  IF v_current IS NULL THEN RAISE EXCEPTION 'This task is not assigned to this stop'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('in-progress', 'completed') THEN RAISE EXCEPTION 'Choose a valid stop status'; END IF;
  IF v_current = 'completed' THEN RETURN; END IF;
  IF v_current = 'failed' THEN
    RAISE EXCEPTION 'This delivery is recorded as failed. Add the case to a new route instead of completing it here.';
  END IF;

  IF p_status = 'completed' AND p_task_type = 'delivery' THEN
    UPDATE public.delivery_stops SET delivery_status = 'completed', completed_at = now() WHERE id = p_stop_id;
    UPDATE public.cases c SET status = 'delivered', delivered_at = current_date
    WHERE c.status = 'ready-for-dispatch'
      AND EXISTS (SELECT 1 FROM public.delivery_stop_cases sc WHERE sc.stop_id = p_stop_id AND sc.case_id = c.id);
  ELSIF p_task_type = 'delivery' THEN
    UPDATE public.delivery_stops SET delivery_status = p_status WHERE id = p_stop_id;
  ELSIF p_task_type = 'pickup' THEN
    UPDATE public.delivery_stops SET pickup_status = p_status,
      completed_at = CASE WHEN p_status = 'completed' THEN now() ELSE completed_at END
    WHERE id = p_stop_id;
  END IF;
  IF p_status = 'in-progress' THEN
    UPDATE public.delivery_runs SET status = 'in-progress', updated_at = now() WHERE id = v_run.id AND status = 'assigned';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s
    WHERE s.run_id = v_run.id
      AND ((s.delivery_status IS NOT NULL AND s.delivery_status NOT IN ('completed', 'failed'))
        OR (s.pickup_status IS NOT NULL AND s.pickup_status <> 'completed'))
  ) INTO v_all_done;
  UPDATE public.delivery_runs
    SET status = CASE WHEN v_all_done THEN 'completed' ELSE 'in-progress' END, updated_at = now()
    WHERE id = v_run.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_delivery_stop_task(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_stop_task(uuid, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- "Complete all" finishes the remaining tasks and must leave failures alone.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_delivery_run(p_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_run public.delivery_runs%ROWTYPE;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;

  SELECT * INTO v_run FROM public.delivery_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery route not found'; END IF;
  IF v_role = 'delivery_agent' AND v_run.agent_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'This route is not assigned to you';
  END IF;
  IF v_role <> 'delivery_agent' AND NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery route access is required';
  END IF;
  IF v_run.status = 'cancelled' THEN RAISE EXCEPTION 'This route has been cancelled'; END IF;
  IF v_run.status = 'completed' THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.delivery_stops s WHERE s.run_id = p_run_id
      AND (s.delivery_status IS NOT NULL OR s.pickup_status IS NOT NULL)
  ) THEN RAISE EXCEPTION 'This route has no assigned tasks'; END IF;

  UPDATE public.delivery_stops
  SET delivery_status = CASE WHEN delivery_status IN ('assigned', 'in-progress') THEN 'completed' ELSE delivery_status END,
      pickup_status = CASE WHEN pickup_status IN ('assigned', 'in-progress') THEN 'completed' ELSE pickup_status END,
      completed_at = coalesce(completed_at, now())
  WHERE run_id = p_run_id
    AND (delivery_status IN ('assigned', 'in-progress') OR pickup_status IN ('assigned', 'in-progress'));

  UPDATE public.cases c
  SET status = 'delivered', delivered_at = current_date
  WHERE c.status = 'ready-for-dispatch'
    AND EXISTS (
      SELECT 1 FROM public.delivery_stop_cases sc
      JOIN public.delivery_stops s ON s.id = sc.stop_id
      WHERE s.run_id = p_run_id AND s.delivery_status = 'completed' AND sc.case_id = c.id
    );

  UPDATE public.delivery_runs SET status = 'completed', updated_at = now() WHERE id = p_run_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.complete_delivery_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_delivery_run(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- The agent's route feed now reports the failed state and its reason.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_my_delivery_stops(date);
CREATE FUNCTION public.get_my_delivery_stops(p_delivery_date date DEFAULT current_date)
RETURNS TABLE(
  run_id uuid, delivery_date date, run_status text, agent_id uuid,
  stop_id uuid, stop_order integer, doctor_id uuid, doctor_name text,
  clinic_name text, clinic_address text, latitude double precision, longitude double precision,
  delivery_status text, pickup_status text, pickup_note text, delivery_note text,
  delivery_case_count bigint
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'delivery_agent') AND NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery route access is required';
  END IF;
  RETURN QUERY
  SELECT r.id, r.delivery_date, r.status, r.agent_id, s.id, s.stop_order, d.id, d.name, d.clinic_name,
         d.address, d.latitude, d.longitude, s.delivery_status, s.pickup_status, s.pickup_note, s.delivery_note,
         count(sc.case_id)
  FROM public.delivery_runs r
  JOIN public.delivery_stops s ON s.run_id = r.id
  JOIN public.doctors d ON d.id = s.doctor_id
  LEFT JOIN public.delivery_stop_cases sc ON sc.stop_id = s.id
  WHERE r.delivery_date = p_delivery_date
    AND (public.can_manage_delivery() OR r.agent_id = auth.uid())
  GROUP BY r.id, s.id, d.id
  ORDER BY r.agent_id, r.id, s.stop_order;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_my_delivery_stops(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_delivery_stops(date) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
