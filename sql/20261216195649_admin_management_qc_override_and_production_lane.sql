-- Make the production-to-QC handoff available to Technicians and add a
-- reasoned, auditable QC override for Admin and Management.
BEGIN;

ALTER TABLE public.qc_reviews DROP CONSTRAINT IF EXISTS qc_reviews_outcome_check;
ALTER TABLE public.qc_reviews ADD CONSTRAINT qc_reviews_outcome_check
  CHECK (outcome IN ('passed','failed','requires-review','overridden'));

-- Preserve the existing transition rules and Delivery Agent completion guard,
-- while treating an authorized override as a distinct QC outcome.
DO $workflow_guard$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.validate_case_workflow_transition()'::regprocedure);
  v_old := 'qr.outcome=''passed''';
  v_new := 'qr.outcome IN (''passed'',''overridden'')';
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find QC readiness guard'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);

  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := '(OLD.status=''in-production'' AND NEW.status=''ready-for-dispatch'')';
  v_new := v_old || ' OR (OLD.status=''in-production'' AND NEW.status=''quality-check'')';
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find Technician production transition guard'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END;
$workflow_guard$;

CREATE OR REPLACE FUNCTION public.override_qc_review(p_case_id uuid,p_reason text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_status text;
  v_review_id uuid;
  v_reason text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id=auth.uid();
  IF coalesce(v_role,'') NOT IN ('admin','management') THEN
    RAISE EXCEPTION 'Only Admin or Management can override a QC review';
  END IF;
  v_reason := nullif(regexp_replace(btrim(coalesce(p_reason,'')),'[[:space:]]+',' ','g'),'');
  IF v_reason IS NULL OR length(v_reason)<10 THEN
    RAISE EXCEPTION 'Enter a reason of at least 10 characters for this override';
  END IF;
  IF length(v_reason)>1000 THEN RAISE EXCEPTION 'The override reason must be 1000 characters or fewer'; END IF;

  SELECT status INTO v_status FROM public.cases WHERE id=p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
  IF v_status NOT IN ('in-production','quality-check') THEN
    RAISE EXCEPTION 'QC can only be overridden for a case in production or quality check';
  END IF;

  INSERT INTO public.qc_reviews(case_id,outcome,checklist_snapshot,reason,reviewer_id)
  VALUES (
    p_case_id,
    'overridden',
    jsonb_build_array(jsonb_build_object('label','Admin/Management QC override','result','not-applicable')),
    v_reason,
    auth.uid()
  ) RETURNING id INTO v_review_id;

  UPDATE public.cases SET status='ready-for-dispatch' WHERE id=p_case_id;
  RETURN v_review_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.override_qc_review(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.override_qc_review(uuid,text) TO authenticated;

COMMIT;
