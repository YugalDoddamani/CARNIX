-- Transactional entry points for review submission and multi-case dispatch creation.
BEGIN;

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
  ELSIF p_outcome = 'failed' THEN
    UPDATE public.cases SET status = 'in-production' WHERE id = p_case_id;
  END IF;

  RETURN v_review_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_dispatch(
  p_dispatch_ref text,
  p_destination text,
  p_method text,
  p_courier_name text,
  p_case_ids uuid[]
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_dispatch_id uuid;
  v_case_id uuid;
  v_case_count integer;
  v_distinct_count integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'A signed-in user is required'; END IF;
  IF nullif(btrim(p_dispatch_ref), '') IS NULL THEN RAISE EXCEPTION 'Dispatch reference is required'; END IF;
  IF nullif(btrim(p_destination), '') IS NULL THEN RAISE EXCEPTION 'Destination is required'; END IF;
  IF nullif(btrim(p_method), '') IS NULL THEN RAISE EXCEPTION 'Dispatch method is required'; END IF;
  IF coalesce(array_length(p_case_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Select at least one case'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_case_ids) AS selected(id) WHERE id IS NULL) THEN
    RAISE EXCEPTION 'Case list cannot contain a null id';
  END IF;
  SELECT count(*), count(DISTINCT id) INTO v_case_count, v_distinct_count
  FROM unnest(p_case_ids) AS selected(id);
  IF v_case_count <> v_distinct_count THEN
    RAISE EXCEPTION 'A case can appear only once in a dispatch';
  END IF;

  INSERT INTO public.dispatches(dispatch_ref, destination, method, courier_name, status)
  VALUES (btrim(p_dispatch_ref), btrim(p_destination), btrim(p_method), nullif(btrim(p_courier_name), ''), 'preparing')
  RETURNING id INTO v_dispatch_id;

  FOREACH v_case_id IN ARRAY p_case_ids LOOP
    INSERT INTO public.dispatch_items(dispatch_id, case_id)
    VALUES (v_dispatch_id, v_case_id);
  END LOOP;

  RETURN v_dispatch_id;
END;
$function$;

-- QC review and dispatch-item creation must go through the transactional RPCs.
REVOKE INSERT ON TABLE public.qc_reviews, public.dispatches, public.dispatch_items FROM authenticated;
GRANT SELECT ON TABLE public.qc_reviews TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.dispatches, public.dispatch_items TO authenticated;
REVOKE ALL ON FUNCTION public.submit_qc_review(uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_dispatch(text, text, text, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_qc_review(uuid, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_dispatch(text, text, text, text, uuid[]) TO authenticated;

COMMIT;
