-- Avoid dereferencing case-only fields from a generic trigger invoked for QC rows.
-- Add an atomic, transition-guarded RPC for moving selected cases in batches.
DO $fix_reception_guard$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := $old$IF v_role='delivery_agent' AND TG_TABLE_NAME='cases' AND TG_OP='UPDATE' AND OLD.status='ready-for-dispatch' AND NEW.status='delivered' AND (to_jsonb(NEW)-'status'-'delivered_at'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'delivered_at'-'updated_at') AND EXISTS(SELECT 1 FROM public.delivery_stop_cases sc JOIN public.delivery_stops ds ON ds.id=sc.stop_id JOIN public.delivery_runs dr ON dr.id=ds.run_id WHERE sc.case_id=OLD.id AND dr.agent_id=auth.uid() AND ds.delivery_status='completed') THEN RETURN NEW; END IF;$old$;
  v_new := $new$IF v_role='delivery_agent' AND TG_TABLE_NAME='cases' AND TG_OP='UPDATE' THEN
    IF OLD.status='ready-for-dispatch' AND NEW.status='delivered' AND (to_jsonb(NEW)-'status'-'delivered_at'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'delivered_at'-'updated_at') AND EXISTS(SELECT 1 FROM public.delivery_stop_cases sc JOIN public.delivery_stops ds ON ds.id=sc.stop_id JOIN public.delivery_runs dr ON dr.id=ds.run_id WHERE sc.case_id=OLD.id AND dr.agent_id=auth.uid() AND ds.delivery_status='completed') THEN RETURN NEW; END IF;
  END IF;$new$;
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find the delivery-agent trigger guard'; END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;
END;
$fix_reception_guard$;

CREATE OR REPLACE FUNCTION public.update_production_status_bulk(p_case_ids uuid[],p_status text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=pg_catalog,public,auth
AS $function$
DECLARE
  v_case_id uuid;
  v_expected integer;
  v_found integer;
  v_affected integer;
  v_updated integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'A signed-in lab user is required'; END IF;
  IF p_status NOT IN ('in-production','quality-check') THEN RAISE EXCEPTION 'Bulk production can only start cases or send work to Quality check'; END IF;
  v_expected := coalesce(cardinality(p_case_ids),0);
  IF v_expected=0 OR v_expected>100 THEN RAISE EXCEPTION 'Select between 1 and 100 cases'; END IF;
  IF array_position(p_case_ids,NULL) IS NOT NULL THEN RAISE EXCEPTION 'The case selection contains an invalid item'; END IF;
  IF v_expected<>(SELECT count(DISTINCT ids.id) FROM unnest(p_case_ids) AS ids(id)) THEN
    RAISE EXCEPTION 'Remove duplicate cases from the selection';
  END IF;
  SELECT count(*) INTO v_found FROM public.cases WHERE id=ANY(p_case_ids);
  IF v_found<>v_expected THEN RAISE EXCEPTION 'One or more selected cases are missing or not available to your account'; END IF;

  FOR v_case_id IN SELECT unnest(p_case_ids) ORDER BY 1 LOOP
    UPDATE public.cases SET status=p_status WHERE id=v_case_id;
    GET DIAGNOSTICS v_affected=ROW_COUNT;
    IF v_affected<>1 THEN RAISE EXCEPTION 'A selected case could not be updated'; END IF;
    v_updated := v_updated+v_affected;
  END LOOP;
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_production_status_bulk(uuid[],text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_production_status_bulk(uuid[],text) TO authenticated;
