-- Group one or more tray dispatches under a parent batch and allow ready cases
-- with different requested delivery dates to be included in the same route.
BEGIN;

CREATE TABLE IF NOT EXISTS public.dispatch_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_ref text NOT NULL UNIQUE CHECK (batch_ref ~ '^BAT-[0-9]{8}-[A-F0-9]{6}$'),
  delivery_date date NOT NULL,
  destination text NOT NULL,
  method text NOT NULL,
  courier_name text NULL,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dispatches ADD COLUMN IF NOT EXISTS batch_id uuid NULL REFERENCES public.dispatch_batches(id) ON DELETE RESTRICT;
ALTER TABLE public.dispatch_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dispatch_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.dispatch_batches TO authenticated;
DROP POLICY IF EXISTS dispatch_batches_authenticated_read ON public.dispatch_batches;
CREATE POLICY dispatch_batches_authenticated_read ON public.dispatch_batches FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));

CREATE OR REPLACE FUNCTION public.create_dispatch_batch(
  p_delivery_date date, p_destination text, p_method text, p_courier_name text, p_trays jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE
  v_batch_id uuid;
  v_dispatch_id uuid;
  v_tray jsonb;
  v_case_ids uuid[];
  v_batch_ref text;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','reception','dispatcher') THEN RAISE EXCEPTION 'Dispatch permission is required'; END IF;
  IF p_delivery_date IS NULL OR nullif(btrim(p_destination),'') IS NULL OR nullif(btrim(p_method),'') IS NULL THEN
    RAISE EXCEPTION 'Dispatch date, destination, and method are required';
  END IF;
  IF jsonb_typeof(p_trays) IS DISTINCT FROM 'array' OR jsonb_array_length(p_trays)=0 THEN
    RAISE EXCEPTION 'Add at least one tray to the dispatch batch';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_trays) AS t(value)
    WHERE jsonb_typeof(t.value->'case_ids') IS DISTINCT FROM 'array'
       OR jsonb_array_length(t.value->'case_ids')=0
       OR jsonb_array_length(t.value->'case_ids')>30) THEN
    RAISE EXCEPTION 'Each tray must contain between 1 and 30 cases';
  END IF;
  IF EXISTS (SELECT 1 FROM (
       SELECT ids.value::text AS case_id, count(*) AS copies
       FROM jsonb_array_elements(p_trays) AS t(value)
       CROSS JOIN LATERAL jsonb_array_elements_text(t.value->'case_ids') AS ids(value)
       GROUP BY ids.value HAVING count(*)>1) duplicates) THEN
    RAISE EXCEPTION 'A case can appear only once in a dispatch batch';
  END IF;
  v_batch_ref := 'BAT-'||to_char(p_delivery_date,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  INSERT INTO public.dispatch_batches(batch_ref,delivery_date,destination,method,courier_name,created_by)
  VALUES(v_batch_ref,p_delivery_date,btrim(p_destination),btrim(p_method),nullif(btrim(p_courier_name),''),auth.uid())
  RETURNING id INTO v_batch_id;
  FOR v_tray IN SELECT value FROM jsonb_array_elements(p_trays) LOOP
    SELECT array_agg(ids.value::text::uuid) INTO v_case_ids
    FROM jsonb_array_elements_text(v_tray->'case_ids') AS ids(value);
    v_dispatch_id := public.create_tray_dispatch(
      v_tray->>'tray_code',p_delivery_date,p_destination,p_method,p_courier_name,v_case_ids);
    UPDATE public.dispatches SET batch_id=v_batch_id WHERE id=v_dispatch_id;
  END LOOP;
  RETURN v_batch_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_dispatch_batch(date,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_dispatch_batch(date,text,text,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_delivery_run(p_delivery_date date,p_agent_id uuid,p_stops jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE
  v_run_id uuid;
  v_item jsonb;
  v_doctor_id uuid;
  v_stop_id uuid;
  v_case_id uuid;
  v_case record;
  v_order integer:=0;
  v_delivery boolean;
  v_pickup boolean;
  v_case_ids jsonb;
BEGIN
  IF NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery management access is required'; END IF;
  IF p_delivery_date IS NULL THEN RAISE EXCEPTION 'Choose a delivery date'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_agent_id AND role='delivery_agent') THEN RAISE EXCEPTION 'Choose an active Delivery Agent'; END IF;
  IF jsonb_typeof(p_stops) IS DISTINCT FROM 'array' OR jsonb_array_length(p_stops)=0 THEN RAISE EXCEPTION 'Select at least one clinic stop'; END IF;

  INSERT INTO public.delivery_runs(delivery_date,agent_id,created_by)
  VALUES(p_delivery_date,p_agent_id,auth.uid()) RETURNING id INTO v_run_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_stops) LOOP
    v_doctor_id := nullif(v_item->>'doctor_id','')::uuid;
    v_delivery := coalesce((v_item->>'delivery')::boolean,false);
    v_pickup := coalesce((v_item->>'pickup')::boolean,false);
    v_case_ids := coalesce(v_item->'case_ids','[]'::jsonb);
    IF v_doctor_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.doctors d WHERE d.id=v_doctor_id AND d.active) THEN RAISE EXCEPTION 'A selected clinic is unavailable'; END IF;
    IF NOT v_delivery AND NOT v_pickup THEN RAISE EXCEPTION 'Each stop needs a delivery or pickup task'; END IF;
    IF jsonb_typeof(v_case_ids) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Delivery cases must be a list'; END IF;
    IF v_delivery AND jsonb_array_length(v_case_ids)=0 THEN RAISE EXCEPTION 'Select ready cases for every delivery stop'; END IF;
    IF NOT v_delivery AND jsonb_array_length(v_case_ids)>0 THEN RAISE EXCEPTION 'Cases can only be attached to delivery stops'; END IF;

    v_order:=v_order+1;
    INSERT INTO public.delivery_stops(run_id,doctor_id,stop_order,delivery_status,pickup_status,pickup_note)
    VALUES(v_run_id,v_doctor_id,v_order,CASE WHEN v_delivery THEN 'assigned' END,CASE WHEN v_pickup THEN 'assigned' END,nullif(btrim(v_item->>'pickup_note'),''))
    ON CONFLICT (run_id,doctor_id) DO UPDATE SET
      delivery_status=coalesce(public.delivery_stops.delivery_status,EXCLUDED.delivery_status),
      pickup_status=coalesce(public.delivery_stops.pickup_status,EXCLUDED.pickup_status),
      pickup_note=coalesce(EXCLUDED.pickup_note,public.delivery_stops.pickup_note)
    RETURNING id INTO v_stop_id;

    FOR v_case_id IN SELECT value::text::uuid FROM jsonb_array_elements_text(v_case_ids) LOOP
      SELECT c.id,c.status,c.delivery_date,c.doctor_id,c.doctor_name INTO v_case
      FROM public.cases c WHERE c.id=v_case_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected case no longer exists'; END IF;
      IF v_case.status<>'ready-for-dispatch' THEN RAISE EXCEPTION 'Only ready-for-dispatch cases can be assigned'; END IF;
      IF v_case.doctor_id IS DISTINCT FROM v_doctor_id AND NOT (v_case.doctor_id IS NULL AND lower(btrim(v_case.doctor_name))=(SELECT lower(btrim(name)) FROM public.doctors WHERE id=v_doctor_id)) THEN
        RAISE EXCEPTION 'A delivery stop can contain only cases for its selected clinic';
      END IF;
      IF EXISTS (SELECT 1 FROM public.delivery_stop_cases WHERE case_id=v_case_id) THEN RAISE EXCEPTION 'A ready case is already assigned to a delivery stop'; END IF;
      INSERT INTO public.delivery_stop_cases(stop_id,case_id) VALUES(v_stop_id,v_case_id);
    END LOOP;
  END LOOP;
  RETURN v_run_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_delivery_run(date,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_delivery_run(date,uuid,jsonb) TO authenticated;

COMMIT;
