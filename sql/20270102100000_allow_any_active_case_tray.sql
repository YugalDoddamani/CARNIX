-- Tray stickers remain useful operational labels, but case assignment is
-- intentionally independent of the label day. Capacity is shared across all
-- active cases on a physical tray regardless of their estimated delivery date.
BEGIN;

CREATE OR REPLACE FUNCTION public.validate_case_tray_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_active boolean;
  v_assigned integer;
BEGIN
  IF TG_OP='UPDATE' AND NEW.tray_id IS DISTINCT FROM OLD.tray_id AND EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=OLD.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
  ) THEN RAISE EXCEPTION 'Tray assignment is locked while the case is on an open dispatch'; END IF;
  IF NEW.tray_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.delivery_date IS NULL AND (TG_OP='INSERT' OR NEW.tray_id IS DISTINCT FROM OLD.tray_id) THEN
    RAISE EXCEPTION 'Set an expected delivery date before assigning a tray';
  END IF;

  SELECT active INTO v_active FROM public.dispatch_trays WHERE id=NEW.tray_id FOR UPDATE;
  IF NOT FOUND OR NOT v_active THEN RAISE EXCEPTION 'Choose an active physical tray'; END IF;
  IF TG_OP='UPDATE' AND NEW.tray_id IS NOT DISTINCT FROM OLD.tray_id
    AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch') THEN
    IF TG_OP='INSERT' OR NEW.tray_id IS DISTINCT FROM OLD.tray_id THEN
      IF EXISTS (
        SELECT 1 FROM public.dispatches d
        WHERE d.tray_id=NEW.tray_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
      ) THEN RAISE EXCEPTION 'This tray is already on an open dispatch cycle'; END IF;
    END IF;
    SELECT count(*) INTO v_assigned
    FROM public.cases c
    WHERE c.tray_id=NEW.tray_id AND c.id IS DISTINCT FROM NEW.id
      AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch');
    IF v_assigned >= 30 THEN RAISE EXCEPTION 'A tray can hold at most 30 active cases'; END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_cases_to_day_tray(p_case_ids uuid[],p_tray_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_case_count integer;
  v_date date;
  v_dates date[];
  v_date_count integer;
  v_tray public.dispatch_trays%ROWTYPE;
  v_occupied integer;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','management','reception','dispatcher') THEN
    RAISE EXCEPTION 'Case tray sorting permission is required';
  END IF;
  IF p_case_ids IS NULL OR cardinality(p_case_ids)=0 OR cardinality(p_case_ids)>30 THEN
    RAISE EXCEPTION 'Select between 1 and 30 cases for one physical tray';
  END IF;
  IF (SELECT count(DISTINCT id) FROM unnest(p_case_ids) AS selected(id))<>cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'A case can only be selected once';
  END IF;

  SELECT min(delivery_date), array_agg(DISTINCT delivery_date ORDER BY delivery_date), count(DISTINCT delivery_date)
  INTO v_date,v_dates,v_date_count
  FROM public.cases WHERE id=ANY(p_case_ids);
  IF v_date IS NULL OR v_date_count=0 OR cardinality(v_dates)<>cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'Every selected case needs an expected delivery date';
  END IF;

  SELECT * INTO v_tray FROM public.dispatch_trays WHERE id=p_tray_id FOR UPDATE;
  IF NOT FOUND OR NOT v_tray.active THEN RAISE EXCEPTION 'Choose an active physical tray'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.dispatches d
    WHERE d.tray_id=p_tray_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
  ) THEN RAISE EXCEPTION 'This tray is already on an open dispatch'; END IF;

  PERFORM 1 FROM public.cases WHERE id=ANY(p_case_ids) FOR UPDATE;
  SELECT count(*) INTO v_case_count
  FROM public.cases c
  WHERE c.id=ANY(p_case_ids)
    AND c.delivery_date IS NOT NULL
    AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
    AND NOT EXISTS (
      SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
      WHERE di.case_id=c.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
    );
  IF v_case_count<>cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'Select only active cases with an expected delivery date that are not on an open dispatch';
  END IF;

  SELECT count(*) INTO v_occupied
  FROM public.cases c
  WHERE c.tray_id=p_tray_id AND c.id<>ALL(p_case_ids)
    AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch');
  IF v_occupied+v_case_count>30 THEN RAISE EXCEPTION 'Tray capacity exceeded: % of 30 positions already used',v_occupied; END IF;

  UPDATE public.cases SET tray_id=p_tray_id WHERE id=ANY(p_case_ids);
  RETURN jsonb_build_object(
    'assigned',v_case_count,
    'tray_code',v_tray.tray_code,
    'delivery_date',CASE WHEN v_date_count=1 THEN v_date ELSE NULL END,
    'delivery_dates',v_dates,
    'day_of_month',v_tray.day_of_month
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_cases_to_day_tray(uuid[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_cases_to_day_tray(uuid[],uuid) TO authenticated;

COMMIT;
