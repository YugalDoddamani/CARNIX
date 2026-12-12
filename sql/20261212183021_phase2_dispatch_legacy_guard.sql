-- Close the old UI shortcut that marked a queued case delivered without a dispatch.
-- Delivery is now recorded through an itemized dispatch; legacy delivered cases
-- may still be reopened, but new delivery transitions require dispatch evidence.
BEGIN;
CREATE OR REPLACE FUNCTION public.validate_case_workflow_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_latest_qc_outcome text; v_legacy_pair boolean;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF NEW.status='delivered' AND OLD.status<>'dispatched' THEN RAISE EXCEPTION 'Use a QC-cleared dispatch to record delivery'; END IF;
  v_legacy_pair:=OLD.status IN ('in-queue','delivered','complete') AND NEW.status IN ('in-queue','delivered','complete');
  IF v_legacy_pair THEN RETURN NEW; END IF;
  IF NOT ((OLD.status='in-queue' AND NEW.status='received') OR (OLD.status='received' AND NEW.status='in-production') OR (OLD.status='in-production' AND NEW.status='quality-check') OR (OLD.status='quality-check' AND NEW.status IN ('in-production','ready-for-dispatch')) OR (OLD.status='ready-for-dispatch' AND NEW.status='dispatched') OR (OLD.status='dispatched' AND NEW.status IN ('delivered','delivery-failed')) OR (OLD.status='delivery-failed' AND NEW.status IN ('dispatched','returned','in-production')) OR (OLD.status='returned' AND NEW.status='in-production') OR (OLD.status='delivered' AND NEW.status='complete')) THEN
    RAISE EXCEPTION 'Invalid case workflow transition: % to %', OLD.status, NEW.status;
  END IF;
  IF NEW.status IN ('ready-for-dispatch','dispatched') THEN
    SELECT outcome INTO v_latest_qc_outcome FROM public.qc_reviews WHERE case_id=NEW.id ORDER BY reviewed_at DESC,id DESC LIMIT 1;
    IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN RAISE EXCEPTION 'A case needs a latest passed QC review before dispatch readiness'; END IF;
  END IF;
  IF NEW.status='dispatched' AND NOT EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id WHERE di.case_id=NEW.id AND d.status IN ('dispatched','in-transit')) THEN
    RAISE EXCEPTION 'A case can be marked dispatched only as part of a handed-over dispatch';
  END IF;
  IF NEW.status IN ('delivered','delivery-failed','returned') AND NOT EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id WHERE di.case_id=NEW.id AND d.status=NEW.status AND di.outcome=NEW.status) THEN
    RAISE EXCEPTION 'Delivery status must match a recorded dispatch and case outcome';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_dispatch_workflow(p_dispatch_id uuid,p_status text,p_tracking_reference text DEFAULT NULL,p_delivery_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_item record; v_case_status text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'A signed-in user is required'; END IF;
  PERFORM 1 FROM public.dispatches WHERE id=p_dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch not found'; END IF;
  UPDATE public.dispatches SET status=p_status,tracking_reference=coalesce(nullif(btrim(p_tracking_reference),''),tracking_reference),delivery_note=coalesce(nullif(btrim(p_delivery_note),''),delivery_note) WHERE id=p_dispatch_id;
  IF p_status IN ('dispatched','in-transit') THEN
    UPDATE public.dispatch_items SET outcome='handed-over' WHERE dispatch_id=p_dispatch_id AND outcome='planned';
    UPDATE public.cases c SET status='dispatched' FROM public.dispatch_items di WHERE di.dispatch_id=p_dispatch_id AND di.case_id=c.id AND c.status='ready-for-dispatch';
  ELSIF p_status='delivered' THEN
    UPDATE public.dispatch_items SET outcome='delivered' WHERE dispatch_id=p_dispatch_id AND outcome IN ('planned','handed-over');
    UPDATE public.cases c SET status='delivered',delivered_at=current_date FROM public.dispatch_items di WHERE di.dispatch_id=p_dispatch_id AND di.case_id=c.id AND c.status='dispatched';
  ELSIF p_status='delivery-failed' THEN
    UPDATE public.dispatch_items SET outcome='delivery-failed' WHERE dispatch_id=p_dispatch_id AND outcome IN ('planned','handed-over');
    UPDATE public.cases c SET status='delivery-failed' FROM public.dispatch_items di WHERE di.dispatch_id=p_dispatch_id AND di.case_id=c.id AND c.status='dispatched';
  ELSIF p_status='returned' THEN
    UPDATE public.dispatch_items SET outcome='returned' WHERE dispatch_id=p_dispatch_id AND outcome IN ('planned','handed-over','delivery-failed');
    FOR v_item IN SELECT case_id FROM public.dispatch_items WHERE dispatch_id=p_dispatch_id LOOP
      SELECT status INTO v_case_status FROM public.cases WHERE id=v_item.case_id FOR UPDATE;
      IF v_case_status='dispatched' THEN UPDATE public.cases SET status='delivery-failed' WHERE id=v_item.case_id; v_case_status:='delivery-failed'; END IF;
      IF v_case_status='delivery-failed' THEN UPDATE public.cases SET status='returned' WHERE id=v_item.case_id; END IF;
    END LOOP;
  END IF;
END;
$function$;
COMMIT;
