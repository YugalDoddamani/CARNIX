-- Add an atomic bulk QC pass and a per-case issue-note submission for the
-- production quality queue. Every selected case keeps its own immutable review.
BEGIN;

CREATE OR REPLACE FUNCTION public.submit_qc_pass_bulk(p_case_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_expected integer := coalesce(cardinality(p_case_ids), 0);
  v_valid integer;
  v_case_id uuid;
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Quality review access is required';
  END IF;
  IF v_expected = 0 OR v_expected > 100 THEN
    RAISE EXCEPTION 'Select between 1 and 100 cases';
  END IF;
  IF array_position(p_case_ids, NULL) IS NOT NULL
     OR v_expected <> (SELECT count(DISTINCT id) FROM unnest(p_case_ids) AS selected(id)) THEN
    RAISE EXCEPTION 'The selected case list is invalid';
  END IF;

  PERFORM c.id FROM public.cases c WHERE c.id = ANY(p_case_ids) ORDER BY c.id FOR UPDATE;
  SELECT count(*) INTO v_valid FROM public.cases c
  WHERE c.id = ANY(p_case_ids) AND c.status = 'quality-check';
  IF v_valid <> v_expected THEN
    RAISE EXCEPTION 'One or more selected cases are no longer in Quality check';
  END IF;

  FOR v_case_id IN SELECT id FROM unnest(p_case_ids) AS selected(id) ORDER BY id LOOP
    INSERT INTO public.qc_reviews(case_id, outcome, checklist_snapshot, reason, reviewer_id)
    VALUES (v_case_id, 'passed', '[{"label":"Bulk QC pass","result":"pass"}]'::jsonb, NULL, auth.uid());
    UPDATE public.cases SET status = 'ready-for-dispatch' WHERE id = v_case_id;
    v_updated := v_updated + 1;
  END LOOP;
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_qc_pass_bulk(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_qc_pass_bulk(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_qc_issue_reviews(p_case_ids uuid[], p_reasons jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_expected integer := coalesce(cardinality(p_case_ids), 0);
  v_valid integer;
  v_case_id uuid;
  v_reason text;
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Quality review access is required';
  END IF;
  IF v_expected = 0 OR v_expected > 100 THEN
    RAISE EXCEPTION 'Select between 1 and 100 cases';
  END IF;
  IF array_position(p_case_ids, NULL) IS NOT NULL
     OR v_expected <> (SELECT count(DISTINCT id) FROM unnest(p_case_ids) AS selected(id)) THEN
    RAISE EXCEPTION 'The selected case list is invalid';
  END IF;
  IF jsonb_typeof(p_reasons) IS DISTINCT FROM 'object'
     OR jsonb_object_length(p_reasons) <> v_expected THEN
    RAISE EXCEPTION 'Provide one issue notation for every selected case';
  END IF;

  PERFORM c.id FROM public.cases c WHERE c.id = ANY(p_case_ids) ORDER BY c.id FOR UPDATE;
  SELECT count(*) INTO v_valid FROM public.cases c
  WHERE c.id = ANY(p_case_ids) AND c.status = 'quality-check';
  IF v_valid <> v_expected THEN
    RAISE EXCEPTION 'One or more selected cases are no longer in Quality check';
  END IF;

  FOR v_case_id IN SELECT id FROM unnest(p_case_ids) AS selected(id) ORDER BY id LOOP
    v_reason := nullif(btrim(p_reasons ->> v_case_id::text), '');
    IF v_reason IS NULL OR length(v_reason) > 1000 THEN
      RAISE EXCEPTION 'Each case needs an issue notation of 1 to 1000 characters';
    END IF;
    INSERT INTO public.qc_reviews(case_id, outcome, checklist_snapshot, reason, reviewer_id)
    VALUES (v_case_id, 'failed', '[{"label":"Issue reported","result":"fail"}]'::jsonb, v_reason, auth.uid());
    v_updated := v_updated + 1;
  END LOOP;
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.submit_qc_issue_reviews(uuid[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_qc_issue_reviews(uuid[], jsonb) TO authenticated;

COMMIT;
