-- Let an unassigned ready case move to a free physical tray when its preassigned
-- tray is still on another open dispatch. The case and tray update stays atomic
-- with dispatch creation, and all existing role, status, date, and capacity guards
-- remain in force.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_tray_dispatch(
  p_tray_code text,
  p_delivery_date date,
  p_destination text,
  p_method text,
  p_courier_name text,
  p_case_ids uuid[]
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tray_id uuid;
  v_dispatch_id uuid;
  v_case_id uuid;
  v_case record;
  v_slot integer;
  v_ref text;
  v_role text;
  v_capacity integer;
  v_active_count integer;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','reception','dispatcher') THEN
    RAISE EXCEPTION 'Dispatch permission is required';
  END IF;
  IF p_delivery_date IS NULL OR nullif(btrim(p_destination),'') IS NULL OR nullif(btrim(p_method),'') IS NULL THEN
    RAISE EXCEPTION 'Dispatch date, destination, and method are required';
  END IF;
  IF coalesce(array_length(p_case_ids,1),0)=0 OR array_length(p_case_ids,1)>30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 cases for this tray';
  END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_case_ids) AS selected(id))<>array_length(p_case_ids,1) THEN
    RAISE EXCEPTION 'A case can appear only once in a tray';
  END IF;

  SELECT id INTO v_tray_id
  FROM public.dispatch_trays
  WHERE tray_code=p_tray_code AND active
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active tray barcode not found'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.dispatches
    WHERE tray_id=v_tray_id AND status IN ('preparing','dispatched','in-transit','delivery-failed')
  ) THEN
    RAISE EXCEPTION 'This tray is still assigned to an open dispatch cycle';
  END IF;

  SELECT daily_dispatch_capacity INTO v_capacity FROM public.settings WHERE id=1;
  IF v_capacity IS NOT NULL AND v_role<>'admin' THEN
    PERFORM pg_advisory_xact_lock(hashtext('dispatch:'||p_delivery_date::text));
    SELECT count(DISTINCT di.case_id) INTO v_active_count
    FROM public.dispatch_items di
    JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE d.delivery_date=p_delivery_date
      AND d.status IN ('preparing','dispatched','in-transit','delivered','delivery-failed','returned');
    IF v_active_count+array_length(p_case_ids,1)>v_capacity THEN
      RAISE EXCEPTION 'Daily dispatch cap is % cases; an admin can approve an exception',v_capacity;
    END IF;
  END IF;

  -- Move only ready cases that are not already attached to an open dispatch.
  -- The case tray guard enforces active trays and the 30-case physical capacity.
  FOREACH v_case_id IN ARRAY p_case_ids LOOP
    SELECT id,status,delivery_date,tray_id INTO v_case
    FROM public.cases WHERE id=v_case_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
    IF v_case.status<>'ready-for-dispatch' THEN RAISE EXCEPTION 'Only completed cases can be packed for dispatch'; END IF;
    IF v_case.delivery_date IS DISTINCT FROM p_delivery_date THEN
      RAISE EXCEPTION 'The case estimate date must match the tray dispatch date';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.dispatch_items di
      JOIN public.dispatches d ON d.id=di.dispatch_id
      WHERE di.case_id=v_case_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
    ) THEN
      RAISE EXCEPTION 'Case already belongs to an active dispatch';
    END IF;
    IF v_case.tray_id IS DISTINCT FROM v_tray_id THEN
      UPDATE public.cases SET tray_id=v_tray_id WHERE id=v_case_id;
    END IF;
  END LOOP;

  v_ref:='DSP-'||to_char(p_delivery_date,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  INSERT INTO public.dispatches(dispatch_ref,destination,method,courier_name,status,created_by,tray_id,delivery_date)
  VALUES(v_ref,btrim(p_destination),btrim(p_method),nullif(btrim(p_courier_name),''),'preparing',auth.uid(),v_tray_id,p_delivery_date)
  RETURNING id INTO v_dispatch_id;

  v_slot:=0;
  FOREACH v_case_id IN ARRAY p_case_ids LOOP
    v_slot:=v_slot+1;
    INSERT INTO public.dispatch_items(dispatch_id,case_id,tray_slot)
    VALUES(v_dispatch_id,v_case_id,v_slot);
  END LOOP;
  RETURN v_dispatch_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_tray_dispatch(text,date,text,text,text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_tray_dispatch(text,date,text,text,text,uuid[]) TO authenticated;

COMMIT;
