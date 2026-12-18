-- Intake already establishes receipt: production can start an in-queue case directly.
-- A failed QC review is held in Quality Check with its checklist and reason recorded;
-- it must be corrected and reviewed again before it can become dispatch-ready.
BEGIN;

DO $transition$
DECLARE
  v_definition text;
  v_old text := $old$(OLD.status='in-queue' AND NEW.status='received') OR$old$;
  v_new text := $new$(OLD.status='in-queue' AND NEW.status IN ('received','in-production')) OR$new$;
BEGIN
  v_definition := pg_get_functiondef('public.validate_case_workflow_transition()'::regprocedure);
  IF position(v_new IN v_definition) = 0 THEN
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Could not find the in-queue transition in validate_case_workflow_transition';
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
  END IF;
END;
$transition$;

CREATE OR REPLACE FUNCTION public.submit_qc_review(
  p_case_id uuid,
  p_outcome text,
  p_checklist_snapshot jsonb,
  p_reason text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_status text;
  v_review_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'A signed-in reviewer is required'; END IF;
  IF p_outcome NOT IN ('passed', 'failed', 'requires-review') THEN
    RAISE EXCEPTION 'Choose a valid QC outcome';
  END IF;

  SELECT status INTO v_status
  FROM public.cases
  WHERE id = p_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
  IF v_status NOT IN ('in-production', 'quality-check') THEN
    RAISE EXCEPTION 'QC can only be submitted for a case in production or quality-check';
  END IF;

  IF v_status = 'in-production' THEN
    UPDATE public.cases SET status = 'quality-check' WHERE id = p_case_id;
  END IF;

  INSERT INTO public.qc_reviews(case_id, outcome, checklist_snapshot, reason, reviewer_id)
  VALUES (p_case_id, p_outcome, p_checklist_snapshot, p_reason, auth.uid())
  RETURNING id INTO v_review_id;

  IF p_outcome = 'passed' THEN
    UPDATE public.cases SET status = 'ready-for-dispatch' WHERE id = p_case_id;
  END IF;
  -- Failed and requires-review outcomes intentionally remain in quality-check.
  -- The case and failed checklist stay visible as held work until corrected/reviewed.
  RETURN v_review_id;
END;
$function$;

COMMIT;
