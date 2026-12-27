-- Move stock to the lab with an actor-stamped issue record, and organize
-- reusable physical trays by their permanent day-of-month sticker. Cases remain
-- in the incoming queue until reception deliberately files a date batch.
BEGIN;

-- Inventory quantity remains the available store balance. Each issue is an
-- explicit, immutable event; it is not treated as actual material consumption.
ALTER TABLE public.inventory_movements
  DROP CONSTRAINT IF EXISTS inventory_movements_movement_type_check;
ALTER TABLE public.inventory_movements
  ADD CONSTRAINT inventory_movements_movement_type_check
  CHECK (movement_type IN (
    'opening_balance','purchase','manual_adjustment','consumption','wastage','return','issue_to_lab'
  ));

CREATE TABLE IF NOT EXISTS public.inventory_lab_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id uuid NOT NULL REFERENCES public.inventory(id) ON DELETE RESTRICT,
  quantity numeric(10,2) NOT NULL CHECK (quantity > 0),
  issued_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  issued_by_name text NOT NULL,
  issued_by_role text NOT NULL,
  note text NULL CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_lab_issues_time_idx
  ON public.inventory_lab_issues(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS inventory_lab_issues_item_time_idx
  ON public.inventory_lab_issues(inventory_id, created_at DESC, id DESC);
ALTER TABLE public.inventory_lab_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_lab_issues FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.inventory_lab_issues TO authenticated;
DROP POLICY IF EXISTS inventory_lab_issues_staff_read ON public.inventory_lab_issues;
CREATE POLICY inventory_lab_issues_staff_read ON public.inventory_lab_issues FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id=auth.uid() AND u.role IN ('admin','management','tech','reception','dispatcher')
  ));

-- Lab staff can issue material, but never directly edit balances or forge the
-- identity/timestamp on the issue event. Delivery agents remain excluded.
DROP POLICY IF EXISTS inventory_non_tech_read ON public.inventory;
DROP POLICY IF EXISTS inventory_staff_read ON public.inventory;
CREATE POLICY inventory_staff_read ON public.inventory FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id=auth.uid() AND u.role IN ('admin','management','tech','reception','dispatcher')
  ));

CREATE OR REPLACE FUNCTION public.issue_inventory_to_lab(
  p_inventory_id uuid,
  p_quantity numeric,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_user public.users%ROWTYPE;
  v_item public.inventory%ROWTYPE;
  v_issue_id uuid;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id=auth.uid();
  IF NOT FOUND OR v_user.role NOT IN ('admin','management','tech','reception','dispatcher') THEN
    RAISE EXCEPTION 'Lab staff access is required to issue stock';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR p_quantity <> round(p_quantity,2) THEN
    RAISE EXCEPTION 'Enter a positive quantity with at most two decimal places';
  END IF;
  IF char_length(coalesce(v_note,'')) > 500 THEN RAISE EXCEPTION 'Issue note is too long'; END IF;

  SELECT * INTO v_item FROM public.inventory WHERE id=p_inventory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item not found'; END IF;
  IF v_item.quantity < p_quantity THEN
    RAISE EXCEPTION 'Only % % are available to issue', v_item.quantity, coalesce(v_item.unit,'units');
  END IF;

  PERFORM set_config('carnix.inventory_ledger_skip','on',true);
  UPDATE public.inventory SET quantity=quantity-p_quantity, updated_at=now()
  WHERE id=p_inventory_id;
  PERFORM set_config('carnix.inventory_ledger_skip','off',true);

  INSERT INTO public.inventory_movements(inventory_id,movement_type,quantity_change,note,recorded_by)
  VALUES(p_inventory_id,'issue_to_lab',-p_quantity,v_note,auth.uid());
  INSERT INTO public.inventory_lab_issues(inventory_id,quantity,issued_by,issued_by_name,issued_by_role,note)
  VALUES(p_inventory_id,p_quantity,auth.uid(),v_user.name,v_user.role,v_note)
  RETURNING id INTO v_issue_id;

  RETURN jsonb_build_object(
    'issue_id',v_issue_id,
    'inventory_id',p_inventory_id,
    'quantity_issued',p_quantity,
    'available_quantity',v_item.quantity-p_quantity,
    'issued_by',auth.uid(),
    'issued_by_name',v_user.name
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.issue_inventory_to_lab(uuid,numeric,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.issue_inventory_to_lab(uuid,numeric,text) TO authenticated;

-- Permanent day-of-month sticker for each physical tray. Multiple physical
-- trays may share a day to handle overflow, each with its own unique tray_code.
ALTER TABLE public.dispatch_trays
  ADD COLUMN IF NOT EXISTS day_of_month smallint NULL;
UPDATE public.dispatch_trays
SET day_of_month = substring(tray_code FROM '^TRAY-0*([0-9]+)$')::smallint
WHERE day_of_month IS NULL
  AND tray_code ~ '^TRAY-0*[0-9]+$'
  AND substring(tray_code FROM '^TRAY-0*([0-9]+)$')::integer BETWEEN 1 AND 31;
DO $tray_day_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.dispatch_trays'::regclass AND conname='dispatch_trays_day_of_month_range'
  ) THEN
    ALTER TABLE public.dispatch_trays ADD CONSTRAINT dispatch_trays_day_of_month_range
      CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 31);
  END IF;
END;
$tray_day_constraint$;
-- Complete the standard reusable day tray set; additional overflow trays can
-- be registered with an existing sticker day from Dispatch.
INSERT INTO public.dispatch_trays(tray_code,day_of_month)
SELECT 'TRAY-'||lpad(n::text,4,'0'),n
FROM generate_series(21,31) AS n
ON CONFLICT (tray_code) DO NOTHING;
CREATE INDEX IF NOT EXISTS dispatch_trays_day_of_month_idx
  ON public.dispatch_trays(day_of_month, active, tray_code);

DROP FUNCTION IF EXISTS public.register_dispatch_tray(text);
CREATE OR REPLACE FUNCTION public.register_dispatch_tray(p_tray_code text,p_day_of_month integer)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_id uuid;
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','management','reception','dispatcher') THEN
    RAISE EXCEPTION 'Dispatch permission is required';
  END IF;
  IF p_tray_code !~ '^TRAY-[A-Z0-9]{4,12}$' THEN RAISE EXCEPTION 'Tray ID must look like TRAY-0001'; END IF;
  IF p_day_of_month IS NULL OR p_day_of_month NOT BETWEEN 1 AND 31 THEN
    RAISE EXCEPTION 'Choose a sticker day from 1 to 31';
  END IF;
  INSERT INTO public.dispatch_trays(tray_code,day_of_month,created_by)
  VALUES(upper(btrim(p_tray_code)),p_day_of_month,auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.register_dispatch_tray(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_dispatch_tray(text,integer) TO authenticated;

DROP TRIGGER IF EXISTS cases_auto_assign_delivery_day_tray ON public.cases;
DROP FUNCTION IF EXISTS public.auto_assign_case_day_tray();

-- Keep existing tray capacity/open-dispatch guards, and additionally require a
-- newly assigned tray sticker to match the case's expected delivery day.
CREATE OR REPLACE FUNCTION public.validate_case_tray_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_active boolean;
  v_tray_day smallint;
  v_assigned integer;
BEGIN
  IF TG_OP='UPDATE' AND NEW.tray_id IS DISTINCT FROM OLD.tray_id AND EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=OLD.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
  ) THEN RAISE EXCEPTION 'Tray assignment is locked while the case is on an open dispatch'; END IF;
  IF NEW.tray_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.delivery_date IS NULL AND (TG_OP='INSERT' OR NEW.tray_id IS DISTINCT FROM OLD.tray_id) THEN
    RAISE EXCEPTION 'Set an expected delivery date before assigning a day tray';
  END IF;
  SELECT active,day_of_month INTO v_active,v_tray_day FROM public.dispatch_trays WHERE id=NEW.tray_id FOR UPDATE;
  IF NOT FOUND OR NOT v_active THEN RAISE EXCEPTION 'Choose an active physical tray'; END IF;
  IF NEW.delivery_date IS NOT NULL AND v_tray_day IS DISTINCT FROM extract(day FROM NEW.delivery_date)::smallint THEN
    RAISE EXCEPTION 'Choose the physical tray marked for day %', extract(day FROM NEW.delivery_date)::integer;
  END IF;
  IF TG_OP='UPDATE' AND NEW.tray_id IS NOT DISTINCT FROM OLD.tray_id THEN RETURN NEW; END IF;

  IF NEW.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch') THEN
    IF EXISTS (
      SELECT 1 FROM public.dispatches d
      WHERE d.tray_id=NEW.tray_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
    ) THEN RAISE EXCEPTION 'This tray is already on an open dispatch cycle'; END IF;
    SELECT count(*) INTO v_assigned
    FROM public.cases c
    WHERE c.tray_id=NEW.tray_id AND c.id IS DISTINCT FROM NEW.id
      AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
      AND c.delivery_date IS NOT DISTINCT FROM NEW.delivery_date;
    IF v_assigned >= 30 THEN RAISE EXCEPTION 'A day tray can hold at most 30 cases'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.tray_id=NEW.tray_id AND c.id IS DISTINCT FROM NEW.id
        AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
        AND c.delivery_date IS DISTINCT FROM NEW.delivery_date
    ) THEN RAISE EXCEPTION 'A physical day tray cannot mix delivery dates'; END IF;
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS cases_validate_tray_assignment ON public.cases;
CREATE TRIGGER cases_validate_tray_assignment
  BEFORE INSERT OR UPDATE OF tray_id, status, delivery_date ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.validate_case_tray_assignment();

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
  v_day integer;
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
  SELECT min(delivery_date) INTO v_date FROM public.cases WHERE id=ANY(p_case_ids);
  IF v_date IS NULL THEN RAISE EXCEPTION 'Selected cases need an expected delivery date'; END IF;
  v_day := extract(day FROM v_date)::integer;
  PERFORM pg_advisory_xact_lock(hashtext('delivery-day-tray:'||v_day::text));

  SELECT * INTO v_tray FROM public.dispatch_trays WHERE id=p_tray_id FOR UPDATE;
  IF NOT FOUND OR NOT v_tray.active THEN RAISE EXCEPTION 'Choose an active physical tray'; END IF;
  IF v_tray.day_of_month IS DISTINCT FROM v_day THEN RAISE EXCEPTION 'Choose a tray marked for day %',v_day; END IF;
  IF EXISTS (
    SELECT 1 FROM public.dispatches d
    WHERE d.tray_id=p_tray_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
  ) THEN RAISE EXCEPTION 'This tray is already on an open dispatch'; END IF;

  PERFORM 1 FROM public.cases WHERE id=ANY(p_case_ids) FOR UPDATE;
  SELECT count(*) INTO v_case_count
  FROM public.cases c
  WHERE c.id=ANY(p_case_ids)
    AND c.delivery_date=v_date
    AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
    AND NOT EXISTS (
      SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
      WHERE di.case_id=c.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
    );
  IF v_case_count<>cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'Select only active cases with the same expected delivery date that are not on an open dispatch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cases c
    WHERE c.tray_id=p_tray_id AND c.id<>ALL(p_case_ids)
      AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
      AND c.delivery_date IS DISTINCT FROM v_date
  ) THEN RAISE EXCEPTION 'This tray already holds cases for a different delivery date'; END IF;
  SELECT count(*) INTO v_occupied
  FROM public.cases c
  WHERE c.tray_id=p_tray_id AND c.id<>ALL(p_case_ids)
    AND c.delivery_date=v_date
    AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch');
  IF v_occupied+v_case_count>30 THEN RAISE EXCEPTION 'Tray capacity exceeded: % of 30 positions already used',v_occupied; END IF;

  UPDATE public.cases SET tray_id=p_tray_id WHERE id=ANY(p_case_ids);
  RETURN jsonb_build_object('assigned',v_case_count,'tray_code',v_tray.tray_code,'delivery_date',v_date,'day_of_month',v_day);
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_cases_to_day_tray(uuid[],uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_cases_to_day_tray(uuid[],uuid) TO authenticated;

COMMIT;
