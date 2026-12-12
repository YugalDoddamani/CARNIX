-- Admin-only, append-only activity history for core application records.
-- Settings snapshots are redacted to field names to avoid retaining bank/UPI values.
BEGIN;

CREATE TABLE public.activity_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid NULL,
  actor_name text NOT NULL,
  table_name text NOT NULL,
  record_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('INSERT','UPDATE','DELETE')),
  changed_fields text[] NOT NULL DEFAULT '{}',
  old_data jsonb NULL,
  new_data jsonb NULL
);
CREATE INDEX activity_audit_log_time_idx
  ON public.activity_audit_log(occurred_at DESC, id DESC);
CREATE INDEX activity_audit_log_record_idx
  ON public.activity_audit_log(table_name, record_id, occurred_at DESC);
CREATE INDEX activity_audit_log_actor_idx
  ON public.activity_audit_log(actor_id, occurred_at DESC);

ALTER TABLE public.activity_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.activity_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.activity_audit_log TO authenticated;
CREATE POLICY activity_audit_log_admin_read ON public.activity_audit_log
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.capture_activity_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_old_snapshot jsonb;
  v_new_snapshot jsonb;
  v_record_id text;
  v_actor_id uuid := auth.uid();
  v_actor_name text;
  v_changed_fields text[];
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;
  v_record_id := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'case_id', v_old ->> 'case_id', 'unknown');

  SELECT coalesce(name, 'System / unknown') INTO v_actor_name
  FROM public.users WHERE id = v_actor_id;
  v_actor_name := coalesce(v_actor_name, 'System / unknown');

  SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[])
  INTO v_changed_fields
  FROM (
    SELECT jsonb_object_keys(coalesce(v_old, '{}'::jsonb) || coalesce(v_new, '{}'::jsonb)) AS k
  ) AS fields
  WHERE v_old -> k IS DISTINCT FROM v_new -> k
    AND k NOT IN ('updated_at');

  IF TG_TABLE_NAME = 'settings' THEN
    IF v_old IS NOT NULL THEN v_old_snapshot := jsonb_build_object('redacted', true); END IF;
    IF v_new IS NOT NULL THEN v_new_snapshot := jsonb_build_object('redacted', true); END IF;
  ELSE
    v_old_snapshot := v_old;
    v_new_snapshot := v_new;
  END IF;

  INSERT INTO public.activity_audit_log(
    actor_id, actor_name, table_name, record_id, operation,
    changed_fields, old_data, new_data
  ) VALUES (
    v_actor_id, v_actor_name, TG_TABLE_NAME, v_record_id, TG_OP,
    coalesce(v_changed_fields, ARRAY[]::text[]), v_old_snapshot, v_new_snapshot
  );

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.capture_activity_audit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER activity_audit_cases AFTER INSERT OR UPDATE OR DELETE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_case_stages AFTER INSERT OR UPDATE OR DELETE ON public.case_stages
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_case_events AFTER INSERT OR UPDATE OR DELETE ON public.case_events
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_expenses AFTER INSERT OR UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_inventory AFTER INSERT OR UPDATE OR DELETE ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_inventory_movements AFTER INSERT OR UPDATE OR DELETE ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_price_list AFTER INSERT OR UPDATE OR DELETE ON public.price_list
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_invoices AFTER INSERT OR UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_invoice_items AFTER INSERT OR UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_users AFTER INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_settings AFTER INSERT OR UPDATE OR DELETE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_production_tasks AFTER INSERT OR UPDATE OR DELETE ON public.production_tasks
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_qc_reviews AFTER INSERT OR UPDATE OR DELETE ON public.qc_reviews
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_dispatches AFTER INSERT OR UPDATE OR DELETE ON public.dispatches
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_dispatch_items AFTER INSERT OR UPDATE OR DELETE ON public.dispatch_items
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

COMMIT;
