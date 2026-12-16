-- Seed a reusable tray pool and allow cases to be allocated to a tray before dispatch.
BEGIN;

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS tray_id uuid NULL REFERENCES public.dispatch_trays(id) ON DELETE RESTRICT;

-- Start with twenty numbered physical trays; inserts are safe to re-run and never
-- overwrite existing tray settings.
INSERT INTO public.dispatch_trays(tray_code)
SELECT 'TRAY-' || lpad(n::text, 4, '0')
FROM generate_series(1, 20) AS n
ON CONFLICT (tray_code) DO NOTHING;

CREATE INDEX IF NOT EXISTS cases_tray_id_status_idx ON public.cases(tray_id, status);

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
  IF TG_OP='UPDATE' AND NEW.tray_id IS NOT DISTINCT FROM OLD.tray_id THEN RETURN NEW; END IF;
  IF NEW.tray_id IS NULL THEN RETURN NEW; END IF;
  SELECT active INTO v_active FROM public.dispatch_trays WHERE id=NEW.tray_id FOR UPDATE;
  IF NOT FOUND OR NOT v_active THEN RAISE EXCEPTION 'Choose an active tray'; END IF;

  IF NEW.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch') THEN
    IF EXISTS (
      SELECT 1 FROM public.dispatches d
      WHERE d.tray_id=NEW.tray_id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
    ) THEN RAISE EXCEPTION 'This tray is already on an open dispatch cycle'; END IF;
    SELECT count(*) INTO v_assigned
    FROM public.cases c
    WHERE c.tray_id=NEW.tray_id AND c.id IS DISTINCT FROM NEW.id
      AND c.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
      AND NOT EXISTS (
        SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
        WHERE di.case_id=c.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')
      );
    IF v_assigned >= 30 THEN RAISE EXCEPTION 'A tray can hold at most 30 active cases'; END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS cases_validate_tray_assignment ON public.cases;
CREATE TRIGGER cases_validate_tray_assignment
  BEFORE INSERT OR UPDATE OF tray_id, status ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.validate_case_tray_assignment();

-- Reception can edit the intake fields (including tray assignment) on an existing
-- pre-dispatch case; the normal role guard remains in force for other fields/transitions.
DO $guard$
DECLARE
  v_definition text;
  v_marker text := $marker$IF TG_TABLE_NAME='cases' THEN$marker$;
  v_branch text := $branch$IF TG_TABLE_NAME='cases' AND TG_OP='UPDATE' AND v_role='reception'
       AND (to_jsonb(NEW)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier') IS NOT DISTINCT FROM
           (to_jsonb(OLD)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier')
       AND NEW.tray_id IS DISTINCT FROM OLD.tray_id
       AND OLD.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
       AND NOT EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
                       WHERE di.case_id=OLD.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')) THEN
      RETURN NEW;
    END IF;
    IF TG_TABLE_NAME='cases' THEN$branch$;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  IF position(v_branch IN v_definition)=0 THEN
    IF position(v_marker IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate the case role guard'; END IF;
    v_definition := replace(v_definition, v_marker, v_branch);
    EXECUTE v_definition;
  END IF;
END;
$guard$;

-- A preassigned case can only be packed into its assigned physical tray.
DO $dispatch_guard$
DECLARE
  v_definition text;
  v_old text := $old$    SELECT id,status,delivery_date INTO v_case FROM public.cases WHERE id=NEW.case_id FOR UPDATE;$old$;
  v_new text := $new$    SELECT id,status,delivery_date,tray_id INTO v_case FROM public.cases WHERE id=NEW.case_id FOR UPDATE;$new$;
  v_check text := $old$    IF v_case.status<>'ready-for-dispatch' THEN RAISE EXCEPTION 'Only completed cases can be packed for dispatch'; END IF;$old$;
  v_check_new text := $new$    IF v_case.status<>'ready-for-dispatch' THEN RAISE EXCEPTION 'Only completed cases can be packed for dispatch'; END IF;
    IF v_case.tray_id IS NOT NULL AND v_case.tray_id IS DISTINCT FROM v_dispatch.tray_id THEN
      RAISE EXCEPTION 'The case is assigned to a different tray';
    END IF;$new$;
BEGIN
  v_definition := pg_get_functiondef('public.validate_dispatch_item()'::regprocedure);
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate the dispatch case lookup'; END IF;
    v_definition := replace(v_definition, v_old, v_new);
  END IF;
  IF position(v_check_new IN v_definition)=0 THEN
    IF position(v_check IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate the dispatch case validation'; END IF;
    v_definition := replace(v_definition, v_check, v_check_new);
  END IF;
  EXECUTE v_definition;
END;
$dispatch_guard$;

COMMIT;
