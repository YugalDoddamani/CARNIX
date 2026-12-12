-- Make dispatch handover/delivery and associated case/item transitions atomic.
BEGIN;

CREATE OR REPLACE FUNCTION public.validate_dispatch_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_dispatch_status text;
  v_case_status text;
  v_latest_qc_outcome text;
BEGIN
  SELECT status INTO v_dispatch_status
  FROM public.dispatches WHERE id = NEW.dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch not found'; END IF;

  IF TG_OP = 'INSERT'
     OR NEW.case_id IS DISTINCT FROM OLD.case_id
     OR NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id THEN
    IF v_dispatch_status <> 'preparing' THEN
      RAISE EXCEPTION 'Cases can only be added while a dispatch is preparing';
    END IF;
    SELECT status INTO v_case_status FROM public.cases WHERE id = NEW.case_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
    IF v_case_status <> 'ready-for-dispatch' THEN
      RAISE EXCEPTION 'Only cases marked ready-for-dispatch can be added to a dispatch';
    END IF;
    SELECT outcome INTO v_latest_qc_outcome
    FROM public.qc_reviews WHERE case_id = NEW.case_id
    ORDER BY reviewed_at DESC, id DESC LIMIT 1;
    IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
      RAISE EXCEPTION 'A case needs a latest passed QC review before dispatch';
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF EXISTS (
        SELECT 1 FROM public.dispatch_items di
        JOIN public.dispatches d ON d.id = di.dispatch_id
        WHERE di.case_id = NEW.case_id AND d.status IN ('preparing', 'dispatched', 'in-transit')
      ) THEN RAISE EXCEPTION 'Case already belongs to an active dispatch'; END IF;
    ELSE
      IF EXISTS (
        SELECT 1 FROM public.dispatch_items di
        JOIN public.dispatches d ON d.id = di.dispatch_id
        WHERE di.case_id = NEW.case_id AND di.id <> NEW.id
          AND d.status IN ('preparing', 'dispatched', 'in-transit')
      ) THEN RAISE EXCEPTION 'Case already belongs to an active dispatch'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_dispatch_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_item record;
  v_case_status text;
  v_latest_qc_outcome text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'preparing' THEN RAISE EXCEPTION 'A dispatch must be created in preparing status'; END IF;
    NEW.created_by := auth.uid();
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT (
      (OLD.status = 'preparing' AND NEW.status = 'dispatched') OR
      (OLD.status = 'dispatched' AND NEW.status IN ('in-transit', 'delivered', 'delivery-failed', 'returned')) OR
      (OLD.status = 'in-transit' AND NEW.status IN ('delivered', 'delivery-failed', 'returned')) OR
      (OLD.status = 'delivery-failed' AND NEW.status = 'returned')
    ) THEN
      RAISE EXCEPTION 'Invalid dispatch status transition: % to %', OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'dispatched' THEN
      IF NOT EXISTS (SELECT 1 FROM public.dispatch_items WHERE dispatch_id = NEW.id) THEN
        RAISE EXCEPTION 'A dispatch needs at least one case before handover';
      END IF;
      FOR v_item IN SELECT case_id FROM public.dispatch_items WHERE dispatch_id = NEW.id LOOP
        SELECT status INTO v_case_status FROM public.cases WHERE id = v_item.case_id FOR UPDATE;
        IF v_case_status IS DISTINCT FROM 'ready-for-dispatch' THEN
          RAISE EXCEPTION 'Every case must be ready for dispatch before handover';
        END IF;
        SELECT outcome INTO v_latest_qc_outcome FROM public.qc_reviews
        WHERE case_id = v_item.case_id ORDER BY reviewed_at DESC, id DESC LIMIT 1;
        IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
          RAISE EXCEPTION 'Every case needs a latest passed QC review before handover';
        END IF;
      END LOOP;
      NEW.dispatched_at := coalesce(NEW.dispatched_at, now());
      NEW.handed_over_by := coalesce(auth.uid(), NEW.handed_over_by);
    END IF;
    IF NEW.status = 'delivered' THEN NEW.delivered_at := coalesce(NEW.delivered_at, now()); END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.validate_case_workflow_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_latest_qc_outcome text;
  v_legacy_pair boolean;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  v_legacy_pair := OLD.status IN ('in-queue', 'delivered', 'complete')
    AND NEW.status IN ('in-queue', 'delivered', 'complete');
  IF v_legacy_pair THEN RETURN NEW; END IF;

  IF NOT (
    (OLD.status = 'in-queue' AND NEW.status = 'received') OR
    (OLD.status = 'received' AND NEW.status = 'in-production') OR
    (OLD.status = 'in-production' AND NEW.status = 'quality-check') OR
    (OLD.status = 'quality-check' AND NEW.status IN ('in-production', 'ready-for-dispatch')) OR
    (OLD.status = 'ready-for-dispatch' AND NEW.status = 'dispatched') OR
    (OLD.status = 'dispatched' AND NEW.status IN ('delivered', 'delivery-failed')) OR
    (OLD.status = 'delivery-failed' AND NEW.status IN ('dispatched', 'returned', 'in-production')) OR
    (OLD.status = 'returned' AND NEW.status = 'in-production') OR
    (OLD.status = 'delivered' AND NEW.status = 'complete')
  ) THEN
    RAISE EXCEPTION 'Invalid case workflow transition: % to %', OLD.status, NEW.status;
  END IF;

  IF NEW.status IN ('ready-for-dispatch', 'dispatched') THEN
    SELECT outcome INTO v_latest_qc_outcome FROM public.qc_reviews
    WHERE case_id = NEW.id ORDER BY reviewed_at DESC, id DESC LIMIT 1;
    IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
      RAISE EXCEPTION 'A case needs a latest passed QC review before dispatch readiness';
    END IF;
  END IF;

  IF NEW.status = 'dispatched' AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id = di.dispatch_id
    WHERE di.case_id = NEW.id AND d.status IN ('dispatched', 'in-transit')
  ) THEN RAISE EXCEPTION 'A case can be marked dispatched only as part of a handed-over dispatch'; END IF;

  IF NEW.status IN ('delivered', 'delivery-failed', 'returned') AND NOT EXISTS (
    SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id = di.dispatch_id
    WHERE di.case_id = NEW.id
      AND d.status = NEW.status
      AND di.outcome = NEW.status
  ) THEN RAISE EXCEPTION 'Delivery status must match a recorded dispatch and case outcome'; END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_dispatch_workflow(
  p_dispatch_id uuid,
  p_status text,
  p_tracking_reference text DEFAULT NULL,
  p_delivery_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_item record;
  v_case_status text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'A signed-in user is required'; END IF;
  PERFORM 1 FROM public.dispatches WHERE id = p_dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch not found'; END IF;

  UPDATE public.dispatches
  SET status = p_status,
      tracking_reference = coalesce(nullif(btrim(p_tracking_reference), ''), tracking_reference),
      delivery_note = coalesce(nullif(btrim(p_delivery_note), ''), delivery_note)
  WHERE id = p_dispatch_id;

  IF p_status IN ('dispatched', 'in-transit') THEN
    UPDATE public.dispatch_items SET outcome = 'handed-over'
    WHERE dispatch_id = p_dispatch_id AND outcome = 'planned';
    UPDATE public.cases c SET status = 'dispatched'
    FROM public.dispatch_items di
    WHERE di.dispatch_id = p_dispatch_id AND di.case_id = c.id AND c.status = 'ready-for-dispatch';
  ELSIF p_status = 'delivered' THEN
    UPDATE public.dispatch_items SET outcome = 'delivered'
    WHERE dispatch_id = p_dispatch_id AND outcome IN ('planned', 'handed-over');
    UPDATE public.cases c SET status = 'delivered'
    FROM public.dispatch_items di
    WHERE di.dispatch_id = p_dispatch_id AND di.case_id = c.id AND c.status = 'dispatched';
  ELSIF p_status = 'delivery-failed' THEN
    UPDATE public.dispatch_items SET outcome = 'delivery-failed'
    WHERE dispatch_id = p_dispatch_id AND outcome IN ('planned', 'handed-over');
    UPDATE public.cases c SET status = 'delivery-failed'
    FROM public.dispatch_items di
    WHERE di.dispatch_id = p_dispatch_id AND di.case_id = c.id AND c.status = 'dispatched';
  ELSIF p_status = 'returned' THEN
    UPDATE public.dispatch_items SET outcome = 'returned'
    WHERE dispatch_id = p_dispatch_id AND outcome IN ('planned', 'handed-over', 'delivery-failed');
    FOR v_item IN SELECT case_id FROM public.dispatch_items WHERE dispatch_id = p_dispatch_id LOOP
      SELECT status INTO v_case_status FROM public.cases WHERE id = v_item.case_id FOR UPDATE;
      IF v_case_status = 'dispatched' THEN
        UPDATE public.cases SET status = 'delivery-failed' WHERE id = v_item.case_id;
        v_case_status := 'delivery-failed';
      END IF;
      IF v_case_status = 'delivery-failed' THEN
        UPDATE public.cases SET status = 'returned' WHERE id = v_item.case_id;
      END IF;
    END LOOP;
  END IF;
END;
$function$;

REVOKE UPDATE ON TABLE public.dispatches, public.dispatch_items FROM authenticated;
REVOKE ALL ON FUNCTION public.update_dispatch_workflow(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_dispatch_workflow(uuid, text, text, text) TO authenticated;

COMMIT;
