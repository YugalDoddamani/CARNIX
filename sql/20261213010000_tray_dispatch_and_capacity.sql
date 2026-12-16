-- Lightweight production completion, tray-based dispatch, and optional daily cap.
BEGIN;

ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS daily_dispatch_capacity integer NULL;
DO $settings$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.settings'::regclass AND conname='settings_daily_dispatch_capacity_range') THEN
    ALTER TABLE public.settings ADD CONSTRAINT settings_daily_dispatch_capacity_range
      CHECK (daily_dispatch_capacity IS NULL OR daily_dispatch_capacity BETWEEN 1 AND 5000);
  END IF;
END;
$settings$;

CREATE TABLE IF NOT EXISTS public.dispatch_trays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tray_code text NOT NULL UNIQUE CHECK (tray_code ~ '^TRAY-[A-Z0-9]{4,12}$'),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dispatches ADD COLUMN IF NOT EXISTS tray_id uuid NULL REFERENCES public.dispatch_trays(id) ON DELETE RESTRICT;
ALTER TABLE public.dispatches ADD COLUMN IF NOT EXISTS delivery_date date NULL;
ALTER TABLE public.dispatch_items ADD COLUMN IF NOT EXISTS tray_slot smallint NULL;
DO $dispatch$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.dispatch_items'::regclass AND conname='dispatch_items_tray_slot_range') THEN
    ALTER TABLE public.dispatch_items ADD CONSTRAINT dispatch_items_tray_slot_range
      CHECK (tray_slot IS NULL OR tray_slot BETWEEN 1 AND 30);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.dispatch_items'::regclass AND conname='dispatch_items_dispatch_slot_key') THEN
    ALTER TABLE public.dispatch_items ADD CONSTRAINT dispatch_items_dispatch_slot_key UNIQUE (dispatch_id, tray_slot);
  END IF;
END;
$dispatch$;
CREATE UNIQUE INDEX IF NOT EXISTS dispatch_one_open_cycle_per_tray
  ON public.dispatches(tray_id) WHERE tray_id IS NOT NULL AND status IN ('preparing','dispatched','in-transit','delivery-failed');

ALTER TABLE public.dispatch_trays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dispatch_trays FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.dispatch_trays TO authenticated;
DROP POLICY IF EXISTS dispatch_trays_authenticated_read ON public.dispatch_trays;
CREATE POLICY dispatch_trays_authenticated_read ON public.dispatch_trays FOR SELECT TO authenticated USING (true);

-- Reception may file cases, but only techs start/complete work. Reception and
-- dispatch-designated staff own handover; admin remains the override role.
CREATE OR REPLACE FUNCTION public.reject_reception_workflow_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF v_role IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  IF v_role='admin' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='cases' THEN
    IF TG_OP='INSERT' THEN
      IF v_role <> 'reception' THEN RAISE EXCEPTION 'Only Reception or Admin can enter cases'; END IF;
      NEW.created_by:=auth.uid();
      IF NEW.status NOT IN ('received','in-queue') THEN RAISE EXCEPTION 'Reception cases must enter as received'; END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='DELETE' AND v_role='reception' AND OLD.created_by=auth.uid()
       AND NOT EXISTS (SELECT 1 FROM public.case_stages WHERE case_id=OLD.id) THEN RETURN OLD; END IF;
    IF TG_OP='UPDATE' THEN
      IF v_role='tech'
         AND (to_jsonb(NEW)-'status'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at')
         AND ((OLD.status='received' AND NEW.status='in-production') OR (OLD.status='in-production' AND NEW.status='ready-for-dispatch')) THEN
        RETURN NEW;
      END IF;
      IF v_role='reception'
         AND (to_jsonb(NEW)-'status'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at')
         AND OLD.status='in-queue' AND NEW.status='received' THEN RETURN NEW; END IF;
      IF v_role IN ('reception','dispatcher')
         AND (to_jsonb(NEW)-'status'-'delivered_at'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'delivered_at'-'updated_at')
         AND ((OLD.status='ready-for-dispatch' AND NEW.status='dispatched') OR (OLD.status='dispatched' AND NEW.status IN ('delivered','delivery-failed','returned')) OR (OLD.status='delivery-failed' AND NEW.status='returned')) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Your role cannot make this case change';
  ELSIF TG_TABLE_NAME='case_stages' THEN
    IF TG_OP='INSERT' AND v_role='reception'
       AND EXISTS (SELECT 1 FROM public.cases WHERE id=NEW.case_id AND created_by=auth.uid()) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Only Admin can change saved case stages';
  ELSIF TG_TABLE_NAME IN ('production_tasks','qc_reviews') THEN
    RAISE EXCEPTION 'Production is tracked by case status; only Admin can edit legacy task or QC records';
  ELSIF TG_TABLE_NAME IN ('dispatches','dispatch_items') THEN
    IF v_role IN ('reception','dispatcher') THEN
      IF TG_OP='DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Only Reception, Dispatcher, or Admin can manage dispatch';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS reception_cases_update_guard ON public.cases;
CREATE TRIGGER reception_cases_update_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

CREATE OR REPLACE FUNCTION public.validate_reception_delivery_estimate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_minimum integer; v_capacity integer; v_count integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=auth.uid() AND role='reception') THEN RETURN NEW; END IF;
  NEW.created_by:=auth.uid();
  NEW.status:='received';
  IF NEW.delivery_date IS NULL THEN RAISE EXCEPTION 'Reception cases require an estimated delivery date'; END IF;
  IF NEW.delivery_date < NEW.received_date OR extract(isodow FROM NEW.delivery_date)>5 THEN
    RAISE EXCEPTION 'Choose a weekday on or after the received date';
  END IF;
  SELECT minimum_working_days,daily_dispatch_capacity INTO v_minimum,v_capacity FROM public.settings WHERE id=1;
  v_minimum:=coalesce(v_minimum,7);
  SELECT count(*) INTO v_count FROM generate_series(NEW.received_date+1,NEW.delivery_date,interval '1 day') AS dates(day)
    WHERE extract(isodow FROM day) BETWEEN 1 AND 5;
  IF v_count<v_minimum THEN RAISE EXCEPTION 'Delivery estimate must allow at least % working days',v_minimum; END IF;
  IF v_capacity IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('delivery:'||NEW.delivery_date::text));
  END IF;
  IF v_capacity IS NOT NULL AND (
    SELECT count(*) FROM public.cases c WHERE c.delivery_date=NEW.delivery_date
  ) >= v_capacity THEN
    RAISE EXCEPTION 'That date has reached the configured dispatch limit of % cases; choose another date or ask an admin',v_capacity;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_case_workflow_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF OLD.status IN ('in-queue','delivered','complete') AND NEW.status IN ('in-queue','delivered','complete') THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status='in-queue' AND NEW.status='received') OR
    (OLD.status='received' AND NEW.status='in-production') OR
    (OLD.status='in-production' AND NEW.status='ready-for-dispatch') OR
    (OLD.status='in-production' AND NEW.status='quality-check') OR
    (OLD.status='quality-check' AND NEW.status IN ('in-production','ready-for-dispatch')) OR
    (OLD.status='ready-for-dispatch' AND NEW.status='dispatched') OR
    (OLD.status='dispatched' AND NEW.status IN ('delivered','delivery-failed','returned')) OR
    (OLD.status='delivery-failed' AND NEW.status IN ('dispatched','returned','in-production')) OR
    (OLD.status='returned' AND NEW.status='in-production') OR
    (OLD.status='delivered' AND NEW.status='complete')
  ) THEN RAISE EXCEPTION 'Invalid case workflow transition: % to %',OLD.status,NEW.status; END IF;
  IF NEW.status='dispatched' AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=NEW.id AND d.status IN ('dispatched','in-transit')
  ) THEN RAISE EXCEPTION 'A case can be dispatched only as part of a handed-over tray'; END IF;
  IF NEW.status IN ('delivered','delivery-failed','returned') AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=NEW.id AND d.status=NEW.status AND di.outcome=NEW.status
  ) THEN RAISE EXCEPTION 'Delivery status must match a recorded dispatch outcome'; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_dispatch_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_dispatch record; v_case record;
BEGIN
  SELECT status,tray_id,delivery_date INTO v_dispatch FROM public.dispatches WHERE id=NEW.dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch not found'; END IF;
  IF TG_OP='INSERT' OR NEW.case_id IS DISTINCT FROM OLD.case_id OR NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id THEN
    IF v_dispatch.status<>'preparing' THEN RAISE EXCEPTION 'Cases can only be added while a tray is being packed'; END IF;
    SELECT id,status,delivery_date INTO v_case FROM public.cases WHERE id=NEW.case_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
    IF v_case.status<>'ready-for-dispatch' THEN RAISE EXCEPTION 'Only completed cases can be packed for dispatch'; END IF;
    IF v_dispatch.tray_id IS NOT NULL AND (v_dispatch.delivery_date IS NULL OR v_case.delivery_date IS DISTINCT FROM v_dispatch.delivery_date) THEN
      RAISE EXCEPTION 'The case estimate date must match the tray dispatch date';
    END IF;
    IF v_dispatch.tray_id IS NOT NULL AND (NEW.tray_slot IS NULL OR NEW.tray_slot NOT BETWEEN 1 AND 30) THEN RAISE EXCEPTION 'Select an open tray position from 1 to 30'; END IF;
    IF EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id WHERE di.case_id=NEW.case_id AND d.status IN ('preparing','dispatched','in-transit')) THEN
      RAISE EXCEPTION 'Case already belongs to an active dispatch';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_dispatch_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_case record; v_count integer;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'preparing' THEN RAISE EXCEPTION 'A dispatch begins in preparing status'; END IF;
    NEW.created_by:=auth.uid(); RETURN NEW;
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT ((OLD.status='preparing' AND NEW.status='dispatched') OR (OLD.status='dispatched' AND NEW.status IN ('in-transit','delivered','delivery-failed','returned')) OR (OLD.status='in-transit' AND NEW.status IN ('delivered','delivery-failed','returned')) OR (OLD.status='delivery-failed' AND NEW.status='returned')) THEN
      RAISE EXCEPTION 'Invalid dispatch status transition';
    END IF;
    IF NEW.status='dispatched' THEN
      SELECT count(*) INTO v_count FROM public.dispatch_items WHERE dispatch_id=NEW.id;
      IF v_count=0 THEN RAISE EXCEPTION 'Add cases to the tray before handover'; END IF;
      IF NEW.tray_id IS NOT NULL AND v_count>30 THEN RAISE EXCEPTION 'A tray holds at most 30 cases'; END IF;
      FOR v_case IN SELECT c.id,c.status,c.delivery_date FROM public.dispatch_items di JOIN public.cases c ON c.id=di.case_id WHERE di.dispatch_id=NEW.id LOOP
        IF v_case.status IS DISTINCT FROM 'ready-for-dispatch' THEN RAISE EXCEPTION 'Every case must be complete and ready before handover'; END IF;
        IF NEW.delivery_date IS NOT NULL AND v_case.delivery_date IS DISTINCT FROM NEW.delivery_date THEN RAISE EXCEPTION 'Every case must match the tray delivery date'; END IF;
      END LOOP;
      NEW.dispatched_at:=coalesce(NEW.dispatched_at,now()); NEW.handed_over_by:=coalesce(auth.uid(),NEW.handed_over_by);
    END IF;
    IF NEW.status='delivered' THEN NEW.delivered_at:=coalesce(NEW.delivered_at,now()); END IF;
  END IF;
  NEW.updated_at:=now(); RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.register_dispatch_tray(p_tray_code text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_id uuid; v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','reception','dispatcher') THEN RAISE EXCEPTION 'Dispatch permission is required'; END IF;
  IF p_tray_code !~ '^TRAY-[A-Z0-9]{4,12}$' THEN RAISE EXCEPTION 'Tray code must look like TRAY-0001'; END IF;
  INSERT INTO public.dispatch_trays(tray_code,created_by) VALUES (p_tray_code,auth.uid()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_tray_dispatch(
  p_tray_code text,p_delivery_date date,p_destination text,p_method text,p_courier_name text,p_case_ids uuid[]
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_tray_id uuid; v_dispatch_id uuid; v_case_id uuid; v_slot integer; v_ref text; v_role text; v_capacity integer; v_active_count integer;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','reception','dispatcher') THEN RAISE EXCEPTION 'Dispatch permission is required'; END IF;
  IF p_delivery_date IS NULL OR nullif(btrim(p_destination),'') IS NULL OR nullif(btrim(p_method),'') IS NULL THEN RAISE EXCEPTION 'Delivery date, destination, and method are required'; END IF;
  IF coalesce(array_length(p_case_ids,1),0)=0 OR array_length(p_case_ids,1)>30 THEN RAISE EXCEPTION 'Select between 1 and 30 cases for this tray'; END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_case_ids) AS selected(id))<>array_length(p_case_ids,1) THEN RAISE EXCEPTION 'A case can appear only once in a tray'; END IF;
  SELECT id INTO v_tray_id FROM public.dispatch_trays WHERE tray_code=p_tray_code AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active tray barcode not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.dispatches WHERE tray_id=v_tray_id AND status IN ('preparing','dispatched','in-transit','delivery-failed')) THEN RAISE EXCEPTION 'This tray is still assigned to an open dispatch cycle'; END IF;
  SELECT daily_dispatch_capacity INTO v_capacity FROM public.settings WHERE id=1;
  IF v_capacity IS NOT NULL AND v_role<>'admin' THEN
    PERFORM pg_advisory_xact_lock(hashtext('dispatch:'||p_delivery_date::text));
    SELECT count(DISTINCT di.case_id) INTO v_active_count
    FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE d.delivery_date=p_delivery_date AND d.status IN ('preparing','dispatched','in-transit','delivered','delivery-failed','returned');
    IF v_active_count+array_length(p_case_ids,1)>v_capacity THEN RAISE EXCEPTION 'Daily dispatch cap is % cases; an admin can approve an exception',v_capacity; END IF;
  END IF;
  v_ref:='DSP-'||to_char(p_delivery_date,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  INSERT INTO public.dispatches(dispatch_ref,destination,method,courier_name,status,created_by,tray_id,delivery_date)
  VALUES(v_ref,btrim(p_destination),btrim(p_method),nullif(btrim(p_courier_name),''),'preparing',auth.uid(),v_tray_id,p_delivery_date)
  RETURNING id INTO v_dispatch_id;
  v_slot:=0;
  FOREACH v_case_id IN ARRAY p_case_ids LOOP
    v_slot:=v_slot+1;
    INSERT INTO public.dispatch_items(dispatch_id,case_id,tray_slot) VALUES(v_dispatch_id,v_case_id,v_slot);
  END LOOP;
  RETURN v_dispatch_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_dispatch(text,text,text,text,uuid[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.register_dispatch_tray(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_dispatch_tray(text) TO authenticated;
REVOKE ALL ON FUNCTION public.create_tray_dispatch(text,date,text,text,text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_tray_dispatch(text,date,text,text,text,uuid[]) TO authenticated;

COMMIT;
