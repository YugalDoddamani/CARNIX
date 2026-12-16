-- An override can only be created through the Admin/Management-only RPC,
-- and dispatch readiness must be based on the latest review.
DO $qc_override_guard$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.submit_qc_review(uuid,text,jsonb,text)'::regprocedure);
  v_old := 'IF auth.uid() IS NULL THEN RAISE EXCEPTION ''A signed-in reviewer is required''; END IF;';
  v_new := v_old || E'\n  IF p_outcome=''overridden'' THEN RAISE EXCEPTION ''Use the authorized QC override action''; END IF;';
  IF position('Use the authorized QC override action' IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find the QC submit guard'; END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;

  v_definition := pg_get_functiondef('public.validate_case_workflow_transition()'::regprocedure);
  IF position('latest_review.outcome' IN v_definition)=0 THEN
    v_old := $old$IF NEW.status='ready-for-dispatch' AND NOT EXISTS (
      SELECT 1 FROM public.qc_reviews qr WHERE qr.case_id=NEW.id AND qr.outcome IN ('passed','overridden')
    ) THEN
      RAISE EXCEPTION 'A passing QC review is required before a case is ready for dispatch';
    END IF;$old$;
    v_new := $new$IF NEW.status='ready-for-dispatch' AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT qr.outcome FROM public.qc_reviews qr WHERE qr.case_id=NEW.id
        ORDER BY qr.reviewed_at DESC,qr.id DESC LIMIT 1
      ) latest_review WHERE latest_review.outcome IN ('passed','overridden')
    ) THEN
      RAISE EXCEPTION 'The latest QC review must pass or be overridden before a case is ready for dispatch';
    END IF;$new$;
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find the dispatch-readiness QC guard'; END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;
END;
$qc_override_guard$;
