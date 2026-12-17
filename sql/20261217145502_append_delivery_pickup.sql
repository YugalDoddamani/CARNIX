-- Add a pickup directly to an assigned or in-progress route without creating a second run.
BEGIN;

CREATE OR REPLACE FUNCTION public.append_delivery_pickup(p_run_id uuid, p_doctor_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_run_status text;
  v_stop_id uuid;
  v_existing_pickup_status text;
  v_stop_order integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery management access is required';
  END IF;

  SELECT status INTO v_run_status
  FROM public.delivery_runs
  WHERE id=p_run_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery route not found'; END IF;
  IF v_run_status NOT IN ('assigned','in-progress') THEN
    RAISE EXCEPTION 'Pickups can only be added to an assigned or in-progress route';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.doctors WHERE id=p_doctor_id AND active) THEN
    RAISE EXCEPTION 'Choose an active clinic';
  END IF;

  SELECT id,pickup_status INTO v_stop_id,v_existing_pickup_status
  FROM public.delivery_stops
  WHERE run_id=p_run_id AND doctor_id=p_doctor_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_pickup_status IS NOT NULL THEN
      RAISE EXCEPTION 'A pickup is already assigned or completed for this clinic on this route';
    END IF;
    IF EXISTS (SELECT 1 FROM public.delivery_stops WHERE id=v_stop_id AND delivery_status='completed') THEN
      RAISE EXCEPTION 'This clinic stop is already completed; choose a different clinic for pickup';
    END IF;
    UPDATE public.delivery_stops SET pickup_status='assigned' WHERE id=v_stop_id;
  ELSE
    SELECT coalesce(max(stop_order),0)+1 INTO v_stop_order
    FROM public.delivery_stops WHERE run_id=p_run_id;
    INSERT INTO public.delivery_stops(run_id,doctor_id,stop_order,pickup_status)
    VALUES(p_run_id,p_doctor_id,v_stop_order,'assigned')
    RETURNING id INTO v_stop_id;
  END IF;

  RETURN v_stop_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.append_delivery_pickup(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.append_delivery_pickup(uuid,uuid) TO authenticated;

COMMIT;
