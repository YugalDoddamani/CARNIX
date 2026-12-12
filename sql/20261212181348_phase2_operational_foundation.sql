-- CARNIX Phase 2 operational foundation
-- Additive migration for the live CARNIX schema. Existing cases, billing rows,
-- and Storage objects are not rewritten or deleted by this migration.
-- Apply only to the CARNIX Supabase project after reviewing this file.

BEGIN;

-- Keep legacy statuses valid. Do not infer a new workflow state for existing cases.
ALTER TABLE public.cases
  DROP CONSTRAINT cases_status_check;
ALTER TABLE public.cases
  ADD CONSTRAINT cases_status_check CHECK (status = ANY (ARRAY[
    'in-queue',
    'received',
    'in-production',
    'quality-check',
    'ready-for-dispatch',
    'dispatched',
    'delivered',
    'delivery-failed',
    'returned',
    'complete'
  ]::text[]));

ALTER TABLE public.cases
  ADD COLUMN remake_of_case_id uuid NULL;
ALTER TABLE public.cases
  ADD CONSTRAINT cases_remake_of_case_id_fkey
  FOREIGN KEY (remake_of_case_id) REFERENCES public.cases(id) ON DELETE RESTRICT;
CREATE INDEX cases_remake_of_case_id_idx
  ON public.cases(remake_of_case_id) WHERE remake_of_case_id IS NOT NULL;

-- Immutable, append-only operational timeline. No pre-migration events are
-- synthesized; the trigger below records only actions taken after deployment.
CREATE TABLE public.case_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  actor_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  happened_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT case_events_payload_object CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX case_events_case_time_idx
  ON public.case_events(case_id, happened_at DESC, id DESC);

CREATE TABLE public.production_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  instructions text NULL,
  position integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in-progress', 'blocked', 'completed')),
  assigned_to uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  blocked_reason text NULL,
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_tasks_blocked_reason_required
    CHECK (status <> 'blocked' OR length(btrim(coalesce(blocked_reason, ''))) > 0),
  CONSTRAINT production_tasks_completion_time_required
    CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);
CREATE INDEX production_tasks_case_position_idx
  ON public.production_tasks(case_id, position, created_at);
CREATE INDEX production_tasks_status_assignee_idx
  ON public.production_tasks(status, assigned_to);

-- Each review stores the checklist text and results as a snapshot, so later
-- checklist edits cannot rewrite the meaning of a completed QC review.
CREATE TABLE public.qc_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('passed', 'failed', 'requires-review')),
  checklist_snapshot jsonb NOT NULL,
  reason text NULL,
  reviewer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT qc_reviews_checklist_array
    CHECK (jsonb_typeof(checklist_snapshot) = 'array'),
  CONSTRAINT qc_reviews_reason_required
    CHECK (outcome = 'passed' OR length(btrim(coalesce(reason, ''))) > 0)
);
CREATE INDEX qc_reviews_case_time_idx
  ON public.qc_reviews(case_id, reviewed_at DESC, id DESC);

CREATE TABLE public.dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_ref text NOT NULL UNIQUE,
  destination text NOT NULL CHECK (length(btrim(destination)) > 0),
  method text NOT NULL CHECK (length(btrim(method)) > 0),
  courier_name text NULL,
  status text NOT NULL DEFAULT 'preparing'
    CHECK (status IN ('preparing', 'dispatched', 'in-transit', 'delivered', 'delivery-failed', 'returned')),
  tracking_reference text NULL,
  handover_person text NULL,
  handed_over_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  dispatched_at timestamptz NULL,
  delivered_at timestamptz NULL,
  delivery_note text NULL,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dispatches_dispatched_time_required
    CHECK (status NOT IN ('dispatched', 'in-transit', 'delivered', 'delivery-failed', 'returned') OR dispatched_at IS NOT NULL),
  CONSTRAINT dispatches_delivery_time_required
    CHECK (status <> 'delivered' OR delivered_at IS NOT NULL)
);
CREATE INDEX dispatches_status_time_idx ON public.dispatches(status, created_at DESC);

CREATE TABLE public.dispatch_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id uuid NOT NULL REFERENCES public.dispatches(id) ON DELETE RESTRICT,
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  outcome text NOT NULL DEFAULT 'planned'
    CHECK (outcome IN ('planned', 'handed-over', 'delivered', 'delivery-failed', 'returned')),
  recipient text NULL,
  proof_object_path text NULL,
  outcome_note text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dispatch_items_dispatch_case_key UNIQUE (dispatch_id, case_id)
);
CREATE INDEX dispatch_items_case_idx ON public.dispatch_items(case_id);
CREATE INDEX dispatch_items_dispatch_idx ON public.dispatch_items(dispatch_id);

-- Operational tables are private to authenticated app users. Event history and
-- QC reviews are insert-only; dispatch/task corrections create additional events.
ALTER TABLE public.case_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qc_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.case_events, public.production_tasks, public.qc_reviews,
  public.dispatches, public.dispatch_items FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.case_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.production_tasks TO authenticated;
GRANT SELECT, INSERT ON TABLE public.qc_reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dispatches TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dispatch_items TO authenticated;

CREATE POLICY case_events_authenticated_read ON public.case_events
  FOR SELECT TO authenticated USING (true);
CREATE POLICY production_tasks_authenticated_read ON public.production_tasks
  FOR SELECT TO authenticated USING (true);
CREATE POLICY production_tasks_authenticated_insert ON public.production_tasks
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY production_tasks_authenticated_update ON public.production_tasks
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY production_tasks_admin_delete ON public.production_tasks
  FOR DELETE TO authenticated USING (public.is_admin());
CREATE POLICY qc_reviews_authenticated_read ON public.qc_reviews
  FOR SELECT TO authenticated USING (true);
CREATE POLICY qc_reviews_authenticated_insert ON public.qc_reviews
  FOR INSERT TO authenticated WITH CHECK (reviewer_id = auth.uid());
CREATE POLICY dispatches_authenticated_read ON public.dispatches
  FOR SELECT TO authenticated USING (true);
CREATE POLICY dispatches_authenticated_insert ON public.dispatches
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY dispatches_authenticated_update ON public.dispatches
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY dispatch_items_authenticated_read ON public.dispatch_items
  FOR SELECT TO authenticated USING (true);
CREATE POLICY dispatch_items_authenticated_insert ON public.dispatch_items
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY dispatch_items_authenticated_update ON public.dispatch_items
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- Centralized audit writer. Security-definer is needed because clients must not
-- be able to insert, edit, or delete case_events directly.
CREATE OR REPLACE FUNCTION public.record_case_event(
  p_case_id uuid,
  p_event_type text,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  INSERT INTO public.case_events(case_id, event_type, actor_id, payload)
  VALUES (p_case_id, p_event_type, auth.uid(), coalesce(p_payload, '{}'::jsonb));
END;
$function$;
REVOKE ALL ON FUNCTION public.record_case_event(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.audit_case_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.record_case_event(NEW.id, 'case.created', jsonb_build_object('status', NEW.status));
    RETURN NEW;
  END IF;
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.record_case_event(NEW.id, 'case.status_changed', jsonb_build_object('from', OLD.status, 'to', NEW.status));
  END IF;
  IF OLD.remake_of_case_id IS DISTINCT FROM NEW.remake_of_case_id THEN
    PERFORM public.record_case_event(NEW.id, 'case.remake_link_changed', jsonb_build_object('from_case_id', OLD.remake_of_case_id, 'to_case_id', NEW.remake_of_case_id));
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER cases_workflow_audit
  AFTER INSERT OR UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.audit_case_workflow();

-- Enforce the new workflow for new states while preserving the app's existing
-- legacy actions (in-queue <-> delivered) until the UI transition is rolled out.
CREATE OR REPLACE FUNCTION public.validate_case_workflow_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_latest_qc_outcome text;
  v_legacy_pair boolean;
  v_valid_transition boolean := false;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;

  v_legacy_pair := OLD.status IN ('in-queue', 'delivered', 'complete')
    AND NEW.status IN ('in-queue', 'delivered', 'complete');
  IF v_legacy_pair THEN RETURN NEW; END IF;

  v_valid_transition :=
    (OLD.status = 'in-queue' AND NEW.status = 'received') OR
    (OLD.status = 'received' AND NEW.status = 'in-production') OR
    (OLD.status = 'in-production' AND NEW.status = 'quality-check') OR
    (OLD.status = 'quality-check' AND NEW.status IN ('in-production', 'ready-for-dispatch')) OR
    (OLD.status = 'ready-for-dispatch' AND NEW.status = 'dispatched') OR
    (OLD.status = 'dispatched' AND NEW.status IN ('delivered', 'delivery-failed')) OR
    (OLD.status = 'delivery-failed' AND NEW.status IN ('dispatched', 'returned', 'in-production')) OR
    (OLD.status = 'returned' AND NEW.status = 'in-production') OR
    (OLD.status = 'delivered' AND NEW.status = 'complete');

  IF NOT v_valid_transition THEN
    RAISE EXCEPTION 'Invalid case workflow transition: % to %', OLD.status, NEW.status;
  END IF;

  IF NEW.status IN ('ready-for-dispatch', 'dispatched') THEN
    SELECT outcome INTO v_latest_qc_outcome
    FROM public.qc_reviews
    WHERE case_id = NEW.id
    ORDER BY reviewed_at DESC, id DESC
    LIMIT 1;
    IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
      RAISE EXCEPTION 'A case needs a latest passed QC review before dispatch readiness';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER cases_validate_workflow_transition
  BEFORE UPDATE OF status ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.validate_case_workflow_transition();

CREATE OR REPLACE FUNCTION public.touch_production_task()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
CREATE TRIGGER production_tasks_touch_updated_at
  BEFORE UPDATE ON public.production_tasks
  FOR EACH ROW EXECUTE FUNCTION public.touch_production_task();

CREATE OR REPLACE FUNCTION public.audit_production_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case_id uuid;
  v_task jsonb;
  v_event text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_case_id := OLD.case_id;
    v_task := jsonb_build_object('task_id', OLD.id, 'title', OLD.title, 'status', OLD.status, 'assigned_to', OLD.assigned_to);
    v_event := 'production.task_deleted';
  ELSIF TG_OP = 'INSERT' THEN
    v_case_id := NEW.case_id;
    v_task := jsonb_build_object('task_id', NEW.id, 'title', NEW.title, 'status', NEW.status, 'assigned_to', NEW.assigned_to);
    v_event := 'production.task_created';
  ELSE
    v_case_id := NEW.case_id;
    v_task := jsonb_build_object(
      'task_id', NEW.id,
      'title', NEW.title,
      'from_status', OLD.status,
      'to_status', NEW.status,
      'from_assigned_to', OLD.assigned_to,
      'to_assigned_to', NEW.assigned_to,
      'blocked_reason', NEW.blocked_reason
    );
    v_event := 'production.task_updated';
  END IF;
  PERFORM public.record_case_event(v_case_id, v_event, v_task);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER production_tasks_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.production_tasks
  FOR EACH ROW EXECUTE FUNCTION public.audit_production_task();

CREATE OR REPLACE FUNCTION public.validate_qc_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_item jsonb;
  v_has_failure boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'A signed-in reviewer is required';
  END IF;
  NEW.reviewer_id := auth.uid();
  NEW.reviewed_at := now();
  IF jsonb_typeof(NEW.checklist_snapshot) <> 'array'
     OR jsonb_array_length(NEW.checklist_snapshot) = 0 THEN
    RAISE EXCEPTION 'A QC review must include at least one checklist result';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(NEW.checklist_snapshot)
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR nullif(btrim(v_item->>'label'), '') IS NULL
       OR coalesce(v_item->>'result', '') NOT IN ('pass', 'fail', 'not-applicable') THEN
      RAISE EXCEPTION 'Each checklist item needs a label and a valid result';
    END IF;
    IF v_item->>'result' = 'fail' THEN v_has_failure := true; END IF;
  END LOOP;
  IF NEW.outcome = 'passed' AND v_has_failure THEN
    RAISE EXCEPTION 'A failed checklist item cannot be submitted as passed';
  END IF;
  IF NEW.outcome = 'failed' AND NOT v_has_failure THEN
    RAISE EXCEPTION 'A failed QC outcome requires at least one failed checklist item';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER qc_reviews_validate
  BEFORE INSERT ON public.qc_reviews
  FOR EACH ROW EXECUTE FUNCTION public.validate_qc_review();

CREATE OR REPLACE FUNCTION public.audit_qc_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  PERFORM public.record_case_event(NEW.case_id, 'qc.review_submitted', jsonb_build_object(
    'review_id', NEW.id,
    'outcome', NEW.outcome,
    'reviewer_id', NEW.reviewer_id,
    'reviewed_at', NEW.reviewed_at,
    'reason', NEW.reason
  ));
  RETURN NEW;
END;
$function$;
CREATE TRIGGER qc_reviews_audit
  AFTER INSERT ON public.qc_reviews
  FOR EACH ROW EXECUTE FUNCTION public.audit_qc_review();

CREATE OR REPLACE FUNCTION public.validate_dispatch_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_dispatch_status text;
  v_latest_qc_outcome text;
BEGIN
  SELECT status INTO v_dispatch_status
  FROM public.dispatches
  WHERE id = NEW.dispatch_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch not found'; END IF;

  IF TG_OP = 'INSERT'
     OR NEW.case_id IS DISTINCT FROM OLD.case_id
     OR NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id THEN
    IF v_dispatch_status <> 'preparing' THEN
      RAISE EXCEPTION 'Cases can only be added while a dispatch is preparing';
    END IF;
    PERFORM 1 FROM public.cases WHERE id = NEW.case_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;

    SELECT outcome INTO v_latest_qc_outcome
    FROM public.qc_reviews
    WHERE case_id = NEW.case_id
    ORDER BY reviewed_at DESC, id DESC
    LIMIT 1;
    IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
      RAISE EXCEPTION 'A case needs a latest passed QC review before dispatch';
    END IF;

    IF TG_OP = 'INSERT' THEN
      IF EXISTS (
        SELECT 1 FROM public.dispatch_items di
        JOIN public.dispatches d ON d.id = di.dispatch_id
        WHERE di.case_id = NEW.case_id
          AND d.status IN ('preparing', 'dispatched', 'in-transit')
      ) THEN
        RAISE EXCEPTION 'Case already belongs to an active dispatch';
      END IF;
    ELSE
      IF EXISTS (
        SELECT 1 FROM public.dispatch_items di
        JOIN public.dispatches d ON d.id = di.dispatch_id
        WHERE di.case_id = NEW.case_id
          AND di.id <> NEW.id
          AND d.status IN ('preparing', 'dispatched', 'in-transit')
      ) THEN
        RAISE EXCEPTION 'Case already belongs to an active dispatch';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dispatch_items_validate
  BEFORE INSERT OR UPDATE ON public.dispatch_items
  FOR EACH ROW EXECUTE FUNCTION public.validate_dispatch_item();

CREATE OR REPLACE FUNCTION public.validate_dispatch_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_item record;
  v_latest_qc_outcome text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'preparing' THEN
      RAISE EXCEPTION 'A dispatch must be created in preparing status';
    END IF;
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
      FOR v_item IN SELECT case_id FROM public.dispatch_items WHERE dispatch_id = NEW.id
      LOOP
        SELECT outcome INTO v_latest_qc_outcome
        FROM public.qc_reviews
        WHERE case_id = v_item.case_id
        ORDER BY reviewed_at DESC, id DESC
        LIMIT 1;
        IF v_latest_qc_outcome IS DISTINCT FROM 'passed' THEN
          RAISE EXCEPTION 'Every case needs a latest passed QC review before handover';
        END IF;
      END LOOP;
      NEW.dispatched_at := coalesce(NEW.dispatched_at, now());
      NEW.handed_over_by := coalesce(auth.uid(), NEW.handed_over_by);
    END IF;
    IF NEW.status = 'delivered' THEN
      NEW.delivered_at := coalesce(NEW.delivered_at, now());
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dispatches_validate_status
  BEFORE INSERT OR UPDATE ON public.dispatches
  FOR EACH ROW EXECUTE FUNCTION public.validate_dispatch_status();

CREATE OR REPLACE FUNCTION public.audit_dispatch_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_case_id := OLD.case_id;
    PERFORM public.record_case_event(v_case_id, 'dispatch.item_deleted', jsonb_build_object('dispatch_id', OLD.dispatch_id, 'item_id', OLD.id));
    RETURN OLD;
  END IF;
  v_case_id := NEW.case_id;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.record_case_event(v_case_id, 'dispatch.case_added', jsonb_build_object('dispatch_id', NEW.dispatch_id, 'item_id', NEW.id));
  ELSE
    PERFORM public.record_case_event(v_case_id, 'dispatch.case_outcome_changed', jsonb_build_object(
      'dispatch_id', NEW.dispatch_id,
      'item_id', NEW.id,
      'from', OLD.outcome,
      'to', NEW.outcome,
      'note', NEW.outcome_note
    ));
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dispatch_items_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.dispatch_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_dispatch_item();

CREATE OR REPLACE FUNCTION public.audit_dispatch_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_item record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    FOR v_item IN SELECT case_id FROM public.dispatch_items WHERE dispatch_id = NEW.id
    LOOP
      PERFORM public.record_case_event(v_item.case_id, 'dispatch.status_changed', jsonb_build_object(
        'dispatch_id', NEW.id,
        'dispatch_ref', NEW.dispatch_ref,
        'from', OLD.status,
        'to', NEW.status,
        'dispatched_at', NEW.dispatched_at,
        'delivered_at', NEW.delivered_at,
        'tracking_reference', NEW.tracking_reference
      ));
    END LOOP;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dispatches_audit_status
  AFTER UPDATE ON public.dispatches
  FOR EACH ROW EXECUTE FUNCTION public.audit_dispatch_status();

COMMIT;
