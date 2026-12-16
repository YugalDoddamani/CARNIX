-- Reception role and configurable delivery lead-time baseline.
-- This migration targets the live operational schema; it intentionally changes
-- only the role check and settings column, not the historical v1 schema file.
BEGIN;

DO $migration$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.users'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;

  ALTER TABLE public.users
    ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'tech', 'reception', 'dispatcher'));
END;
$migration$;

ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS minimum_working_days integer NOT NULL DEFAULT 7;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.settings'::regclass
      AND conname = 'settings_minimum_working_days_range'
  ) THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_minimum_working_days_range
      CHECK (minimum_working_days BETWEEN 0 AND 90);
  END IF;
END;
$migration$;

-- UI restrictions are not a security boundary. Prevent Reception users from
-- changing existing case/workflow records even if they call Supabase directly.
CREATE OR REPLACE FUNCTION public.is_reception_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid() AND role = 'reception'
  );
$function$;
REVOKE ALL ON FUNCTION public.is_reception_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_reception_user() TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_reception_workflow_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF public.is_reception_user() THEN
    IF TG_TABLE_NAME = 'case_stages' AND TG_OP = 'INSERT'
       AND EXISTS (SELECT 1 FROM public.cases WHERE id = NEW.case_id AND created_by = auth.uid()) THEN
      RETURN NEW;
    END IF;
    -- Permit the UI's best-effort cleanup if a newly inserted case has no
    -- stages because the second insert failed; established cases stay protected.
    IF TG_TABLE_NAME = 'cases' AND TG_OP = 'DELETE'
       AND NOT EXISTS (SELECT 1 FROM public.case_stages WHERE case_id = OLD.id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Reception accounts may create cases and view production, but cannot change workflow records';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_reception_workflow_mutation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.validate_reception_delivery_estimate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_minimum_working_days integer;
  v_elapsed_working_days integer;
BEGIN
  IF NOT public.is_reception_user() THEN RETURN NEW; END IF;
  NEW.created_by := auth.uid();
  IF NEW.delivery_date IS NULL THEN
    RAISE EXCEPTION 'Reception cases require an estimated delivery date';
  END IF;
  IF NEW.delivery_date < NEW.received_date OR extract(isodow FROM NEW.delivery_date) > 5 THEN
    RAISE EXCEPTION 'Choose a weekday on or after the received date';
  END IF;
  SELECT minimum_working_days INTO v_minimum_working_days
  FROM public.settings WHERE id = 1;
  v_minimum_working_days := coalesce(v_minimum_working_days, 7);
  SELECT count(*) INTO v_elapsed_working_days
  FROM generate_series(NEW.received_date + 1, NEW.delivery_date, interval '1 day') AS calendar_days(day)
  WHERE extract(isodow FROM day) BETWEEN 1 AND 5;
  IF v_elapsed_working_days < v_minimum_working_days THEN
    RAISE EXCEPTION 'Delivery estimate must allow at least % working days', v_minimum_working_days;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS reception_cases_delivery_estimate_guard ON public.cases;
CREATE TRIGGER reception_cases_delivery_estimate_guard
  BEFORE INSERT ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.validate_reception_delivery_estimate();

DROP TRIGGER IF EXISTS reception_cases_update_guard ON public.cases;
CREATE TRIGGER reception_cases_update_guard
  BEFORE UPDATE OR DELETE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DROP TRIGGER IF EXISTS reception_case_stages_update_guard ON public.case_stages;
CREATE TRIGGER reception_case_stages_update_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.case_stages
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DROP TRIGGER IF EXISTS reception_tasks_write_guard ON public.production_tasks;
CREATE TRIGGER reception_tasks_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.production_tasks
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DROP TRIGGER IF EXISTS reception_qc_write_guard ON public.qc_reviews;
CREATE TRIGGER reception_qc_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.qc_reviews
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DROP TRIGGER IF EXISTS reception_dispatch_write_guard ON public.dispatches;
CREATE TRIGGER reception_dispatch_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.dispatches
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DROP TRIGGER IF EXISTS reception_dispatch_item_write_guard ON public.dispatch_items;
CREATE TRIGGER reception_dispatch_item_write_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.dispatch_items
  FOR EACH ROW EXECUTE FUNCTION public.reject_reception_workflow_mutation();

DO $policies$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cases' AND policyname = 'reception_case_insert') THEN
    CREATE POLICY reception_case_insert ON public.cases
      FOR INSERT TO authenticated WITH CHECK (public.is_reception_user());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'case_stages' AND policyname = 'reception_case_stage_insert') THEN
    CREATE POLICY reception_case_stage_insert ON public.case_stages
      FOR INSERT TO authenticated WITH CHECK (
        public.is_reception_user()
        AND EXISTS (
          SELECT 1 FROM public.cases c
          WHERE c.id = case_id AND c.created_by = auth.uid()
        )
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cases' AND policyname = 'reception_case_cleanup') THEN
    CREATE POLICY reception_case_cleanup ON public.cases
      FOR DELETE TO authenticated USING (
        public.is_reception_user()
        AND created_by = auth.uid()
        AND NOT EXISTS (SELECT 1 FROM public.case_stages s WHERE s.case_id = cases.id)
      );
  END IF;
END;
$policies$;

REVOKE ALL ON FUNCTION public.validate_reception_delivery_estimate() FROM PUBLIC, anon, authenticated;

COMMIT;
