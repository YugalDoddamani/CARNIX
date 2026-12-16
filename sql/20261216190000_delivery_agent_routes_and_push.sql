-- Agent-owned delivery/collection routes, clinic location fields, and push subscriptions.
BEGIN;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin','management','tech','reception','dispatcher','delivery_agent'));

ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS address text NULL,
  ADD COLUMN IF NOT EXISTS latitude double precision NULL,
  ADD COLUMN IF NOT EXISTS longitude double precision NULL;
DO $doctor_location$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.doctors'::regclass AND conname='doctors_latitude_range') THEN
    ALTER TABLE public.doctors ADD CONSTRAINT doctors_latitude_range CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.doctors'::regclass AND conname='doctors_longitude_range') THEN
    ALTER TABLE public.doctors ADD CONSTRAINT doctors_longitude_range CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);
  END IF;
END;
$doctor_location$;

CREATE OR REPLACE FUNCTION public.can_manage_delivery()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND role IN ('admin','management','dispatcher'));
$function$;
REVOKE ALL ON FUNCTION public.can_manage_delivery() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_delivery() TO authenticated;

CREATE TABLE public.delivery_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_date date NOT NULL,
  agent_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','in-progress','completed','cancelled')),
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_runs_agent_date_idx ON public.delivery_runs(agent_id,delivery_date,status);
CREATE INDEX delivery_runs_date_idx ON public.delivery_runs(delivery_date,status);

CREATE TABLE public.delivery_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.delivery_runs(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  stop_order integer NOT NULL CHECK (stop_order > 0),
  delivery_status text NULL CHECK (delivery_status IS NULL OR delivery_status IN ('assigned','in-progress','completed')),
  pickup_status text NULL CHECK (pickup_status IS NULL OR pickup_status IN ('assigned','in-progress','completed')),
  pickup_note text NULL CHECK (pickup_note IS NULL OR length(pickup_note) <= 500),
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id,doctor_id),
  CHECK (delivery_status IS NOT NULL OR pickup_status IS NOT NULL)
);
CREATE INDEX delivery_stops_run_order_idx ON public.delivery_stops(run_id,stop_order);

CREATE TABLE public.delivery_stop_cases (
  stop_id uuid NOT NULL REFERENCES public.delivery_stops(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(stop_id,case_id),
  UNIQUE(case_id)
);
CREATE INDEX delivery_stop_cases_case_idx ON public.delivery_stop_cases(case_id);

ALTER TABLE public.delivery_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_stop_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_runs,public.delivery_stops,public.delivery_stop_cases FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.delivery_runs,public.delivery_stops,public.delivery_stop_cases TO authenticated;
CREATE POLICY delivery_runs_read ON public.delivery_runs FOR SELECT TO authenticated
  USING (public.can_manage_delivery() OR agent_id=auth.uid());
CREATE POLICY delivery_stops_read ON public.delivery_stops FOR SELECT TO authenticated
  USING (public.can_manage_delivery() OR EXISTS (SELECT 1 FROM public.delivery_runs r WHERE r.id=run_id AND r.agent_id=auth.uid()));
CREATE POLICY delivery_stop_cases_read ON public.delivery_stop_cases FOR SELECT TO authenticated
  USING (public.can_manage_delivery() OR EXISTS (SELECT 1 FROM public.delivery_stops s JOIN public.delivery_runs r ON r.id=s.run_id WHERE s.id=stop_id AND r.agent_id=auth.uid()));

-- Delivery agents get their own route through a safe RPC, never case/patient fields.
DROP POLICY IF EXISTS cases_read ON public.cases;
CREATE POLICY cases_read_non_delivery_agent ON public.cases FOR SELECT TO authenticated
  USING (auth.role()='authenticated' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS "case_stages read" ON public.case_stages;
CREATE POLICY case_stages_read_non_delivery_agent ON public.case_stages FOR SELECT TO authenticated
  USING (auth.role()='authenticated' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS doctors_authenticated_read ON public.doctors;
CREATE POLICY doctors_authenticated_read ON public.doctors FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS dispatches_authenticated_read ON public.dispatches;
CREATE POLICY dispatches_authenticated_read ON public.dispatches FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));
DROP POLICY IF EXISTS dispatch_items_authenticated_read ON public.dispatch_items;
CREATE POLICY dispatch_items_authenticated_read ON public.dispatch_items FOR SELECT TO authenticated
  USING (NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));

CREATE OR REPLACE FUNCTION public.list_delivery_agents()
RETURNS TABLE(id uuid,name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
BEGIN
  IF NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery management access is required'; END IF;
  RETURN QUERY SELECT u.id,u.name FROM public.users u WHERE u.role='delivery_agent' ORDER BY lower(u.name);
END;
$function$;
REVOKE ALL ON FUNCTION public.list_delivery_agents() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_delivery_agents() TO authenticated;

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
      IF v_case.delivery_date IS DISTINCT FROM p_delivery_date THEN RAISE EXCEPTION 'Every assigned case must be scheduled for the run date'; END IF;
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

CREATE OR REPLACE FUNCTION public.reorder_delivery_stops(p_run_id uuid,p_ordered_stop_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE v_total integer; v_distinct integer;
BEGIN
  IF NOT public.can_manage_delivery() THEN RAISE EXCEPTION 'Delivery management access is required'; END IF;
  SELECT count(*) INTO v_total FROM public.delivery_stops WHERE run_id=p_run_id;
  SELECT count(DISTINCT id) INTO v_distinct FROM unnest(p_ordered_stop_ids) AS ids(id);
  IF coalesce(array_length(p_ordered_stop_ids,1),0)<>v_total OR v_distinct<>v_total THEN RAISE EXCEPTION 'The new route order must include every stop exactly once'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_ordered_stop_ids) AS supplied(id) LEFT JOIN public.delivery_stops s ON s.id=supplied.id AND s.run_id=p_run_id WHERE s.id IS NULL) THEN RAISE EXCEPTION 'Every selected stop must belong to this route'; END IF;
  UPDATE public.delivery_stops s SET stop_order=ordered.position
  FROM unnest(p_ordered_stop_ids) WITH ORDINALITY AS ordered(id,position)
  WHERE s.id=ordered.id AND s.run_id=p_run_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reorder_delivery_stops(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_delivery_stops(uuid,uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_delivery_stops(p_delivery_date date DEFAULT current_date)
RETURNS TABLE(run_id uuid,delivery_date date,run_status text,agent_id uuid,stop_id uuid,stop_order integer,doctor_id uuid,doctor_name text,clinic_name text,clinic_address text,latitude double precision,longitude double precision,delivery_status text,pickup_status text,pickup_note text,delivery_case_count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND role='delivery_agent') AND NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery route access is required';
  END IF;
  RETURN QUERY
  SELECT r.id,r.delivery_date,r.status,r.agent_id,s.id,s.stop_order,d.id,d.name,d.clinic_name,d.address,d.latitude,d.longitude,
         s.delivery_status,s.pickup_status,s.pickup_note,count(sc.case_id)
  FROM public.delivery_runs r
  JOIN public.delivery_stops s ON s.run_id=r.id
  JOIN public.doctors d ON d.id=s.doctor_id
  LEFT JOIN public.delivery_stop_cases sc ON sc.stop_id=s.id
  WHERE r.delivery_date=p_delivery_date
    AND (public.can_manage_delivery() OR r.agent_id=auth.uid())
  GROUP BY r.id,s.id,d.id
  ORDER BY r.agent_id,r.id,s.stop_order;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_my_delivery_stops(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_delivery_stops(date) TO authenticated;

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
      AND (s.delivery_status IS NOT NULL AND s.delivery_status<>'completed'
        OR s.pickup_status IS NOT NULL AND s.pickup_status<>'completed')
  ) INTO v_all_done;
  UPDATE public.delivery_runs SET status=CASE WHEN v_all_done THEN 'completed' ELSE 'in-progress' END,updated_at=now() WHERE id=v_run.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_delivery_stop_task(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_delivery_stop_task(uuid,text,text) TO authenticated;

-- Delivery Agent may finalize only cases attached to their completed delivery stop.
DO $case_guards$
DECLARE v_def text; v_old text; v_new text;
BEGIN
  v_def:=pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old:='  IF v_role IN (''admin'',''management'') THEN';
  v_new:=$patch$  IF v_role='delivery_agent' AND TG_TABLE_NAME='cases' AND TG_OP='UPDATE'
     AND OLD.status='ready-for-dispatch' AND NEW.status='delivered'
     AND (to_jsonb(NEW)-'status'-'delivered_at'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'delivered_at'-'updated_at')
     AND EXISTS (SELECT 1 FROM public.delivery_stop_cases sc JOIN public.delivery_stops ds ON ds.id=sc.stop_id JOIN public.delivery_runs dr ON dr.id=ds.run_id
                 WHERE sc.case_id=OLD.id AND dr.agent_id=auth.uid() AND ds.delivery_status='completed') THEN RETURN NEW; END IF;
$patch$||v_old;
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'Could not extend case workflow role guard'; END IF;
  EXECUTE replace(v_def,v_old,v_new);

  v_def:=pg_get_functiondef('public.validate_case_workflow_transition()'::regprocedure);
  v_old:='    (OLD.status=''ready-for-dispatch'' AND NEW.status=''dispatched'') OR';
  v_new:=v_old||E'\n    (OLD.status=''ready-for-dispatch'' AND NEW.status=''delivered'') OR';
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'Could not extend allowed delivery status transitions'; END IF;
  v_def:=replace(v_def,v_old,v_new);
  v_old:='  ) THEN RAISE EXCEPTION ''Delivery status must match a recorded dispatch outcome''; END IF;';
  v_new:=$patch$  ) AND NOT (NEW.status='delivered' AND EXISTS (
    SELECT 1 FROM public.delivery_stop_cases sc JOIN public.delivery_stops ds ON ds.id=sc.stop_id
    WHERE sc.case_id=NEW.id AND ds.delivery_status='completed'
  )) THEN RAISE EXCEPTION 'Delivery status must match a recorded dispatch outcome or completed delivery stop'; END IF;$patch$;
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'Could not extend delivered-case guard'; END IF;
  EXECUTE replace(v_def,v_old,v_new);
END;
$case_guards$;

CREATE OR REPLACE FUNCTION public.save_doctor_profile(p_doctor_id uuid,p_clinic_name text,p_address text,p_latitude double precision,p_longitude double precision)
RETURNS TABLE(id uuid,name text,clinic_name text,address text,latitude double precision,longitude double precision)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE v_clinic text; v_address text;
BEGIN
  IF NOT public.can_manage_operations() THEN RAISE EXCEPTION 'Management access is required to edit clinic locations'; END IF;
  IF (p_latitude IS NULL) IS DISTINCT FROM (p_longitude IS NULL) THEN RAISE EXCEPTION 'Enter both map coordinates or leave both blank'; END IF;
  IF p_latitude IS NOT NULL AND (p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN RAISE EXCEPTION 'Map coordinates are outside the valid range'; END IF;
  v_clinic:=nullif(regexp_replace(btrim(coalesce(p_clinic_name,'')),'[[:space:]]+',' ','g'),'');
  v_address:=nullif(regexp_replace(btrim(coalesce(p_address,'')),'[[:space:]]+',' ','g'),'');
  RETURN QUERY UPDATE public.doctors d SET clinic_name=v_clinic,address=v_address,latitude=p_latitude,longitude=p_longitude
    WHERE d.id=p_doctor_id RETURNING d.id,d.name,d.clinic_name,d.address,d.latitude,d.longitude;
  IF NOT FOUND THEN RAISE EXCEPTION 'Doctor profile not found'; END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_doctor_profile(uuid,text,text,double precision,double precision) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_doctor_profile(uuid,text,text,double precision,double precision) TO authenticated;

CREATE TABLE public.delivery_push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_push_subscriptions_user_idx ON public.delivery_push_subscriptions(user_id);
ALTER TABLE public.delivery_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_push_subscriptions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.delivery_push_subscriptions TO authenticated;
CREATE POLICY delivery_push_subscriptions_owner ON public.delivery_push_subscriptions FOR ALL TO authenticated
  USING (user_id=auth.uid() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'))
  WITH CHECK (user_id=auth.uid() AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=auth.uid() AND u.role='delivery_agent'));

-- Keep operational delivery changes visible in the existing audit log.
DROP TRIGGER IF EXISTS activity_audit_delivery_runs ON public.delivery_runs;
CREATE TRIGGER activity_audit_delivery_runs AFTER INSERT OR UPDATE OR DELETE ON public.delivery_runs FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
DROP TRIGGER IF EXISTS activity_audit_delivery_stops ON public.delivery_stops;
CREATE TRIGGER activity_audit_delivery_stops AFTER INSERT OR UPDATE OR DELETE ON public.delivery_stops FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

COMMIT;
