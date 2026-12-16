-- Preserve the existing QC safeguard: a case can only become ready for
-- dispatch after a passing QC review, regardless of which valid workflow
-- state transition is used.
CREATE OR REPLACE FUNCTION public.validate_case_workflow_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF OLD.status IN ('in-queue','delivered','complete') AND NEW.status IN ('in-queue','delivered','complete') THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status='in-queue' AND NEW.status='received') OR
    (OLD.status='received' AND NEW.status='in-production') OR
    (OLD.status='in-production' AND NEW.status='ready-for-dispatch') OR
    (OLD.status='in-production' AND NEW.status='quality-check') OR
    (OLD.status='quality-check' AND NEW.status IN ('in-production','ready-for-dispatch')) OR
    (OLD.status='ready-for-dispatch' AND NEW.status='dispatched') OR
    (OLD.status='dispatched' AND NEW.status IN ('delivered','delivery-failed','returned')) OR
    (OLD.status='delivery-failed' AND NEW.status IN ('dispatched','returned','in-production')) OR
    (OLD.status='returned' AND NEW.status='in-production') OR
    (OLD.status='delivered' AND NEW.status='complete')
  ) THEN RAISE EXCEPTION 'Invalid case workflow transition: % to %',OLD.status,NEW.status; END IF;
  IF NEW.status='ready-for-dispatch' AND NOT EXISTS (
    SELECT 1 FROM public.qc_reviews qr WHERE qr.case_id=NEW.id AND qr.outcome='passed'
  ) THEN
    RAISE EXCEPTION 'A passing QC review is required before a case is ready for dispatch';
  END IF;
  IF NEW.status='dispatched' AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=NEW.id AND d.status IN ('dispatched','in-transit')
  ) THEN RAISE EXCEPTION 'A case can be dispatched only as part of a handed-over tray'; END IF;
  IF NEW.status IN ('delivered','delivery-failed','returned') AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
    WHERE di.case_id=NEW.id AND d.status=NEW.status AND di.outcome=NEW.status
  ) THEN RAISE EXCEPTION 'Delivery status must match a recorded dispatch outcome'; END IF;
  RETURN NEW;
END;
$function$;
