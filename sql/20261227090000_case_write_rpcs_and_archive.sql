-- Case writes become atomic, and cases can be archived instead of deleted.
--
-- Why:
--   * Editing a case used to delete every case_stage and re-insert it from the
--     browser. A failed insert left a case with no priced stages (a Rs 0 case).
--   * Deleting a case is refused by the database whenever any history exists
--     (case_events, production_tasks, qc_reviews, dispatch_items and
--     delivery_stop_cases all reference cases with ON DELETE RESTRICT), so the
--     "delete" action and the create-case rollback both failed with a raw
--     foreign-key error.
--
-- This migration adds one transactional create, one transactional update and an
-- archive/restore pair. Nothing is deleted.
BEGIN;

ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS archived_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS archive_reason text NULL;

CREATE INDEX IF NOT EXISTS cases_active_received_idx
  ON public.cases(received_date DESC)
  WHERE archived_at IS NULL;

-- ---------------------------------------------------------------------------
-- Create a case and its priced stages in one transaction.
-- Allowed roles match the app's "case entry" roles: Admin, Management, Reception.
-- Reception rules still apply because the existing BEFORE INSERT triggers run.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_case_with_stages(p_case jsonb, p_stages jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_case_id uuid;
  v_doctor_id uuid;
  v_doctor_name text;
  v_received date;
  v_delivery date;
  v_stage jsonb;
  v_position integer := 0;
  v_case_type text;
  v_quantity integer;
  v_unit_price numeric;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'A signed-in lab user is required' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('admin', 'management', 'reception') THEN
    RAISE EXCEPTION 'Your role cannot create cases' USING ERRCODE = '42501';
  END IF;
  IF p_case IS NULL OR jsonb_typeof(p_case) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Case details are required';
  END IF;
  IF p_stages IS NULL OR jsonb_typeof(p_stages) IS DISTINCT FROM 'array' OR jsonb_array_length(p_stages) = 0 THEN
    RAISE EXCEPTION 'Add at least one priced stage before saving';
  END IF;
  IF jsonb_array_length(p_stages) > 20 THEN
    RAISE EXCEPTION 'A case can have at most 20 stages';
  END IF;

  v_received := coalesce(nullif(btrim(coalesce(p_case->>'received_date', '')), '')::date, current_date);
  v_delivery := nullif(btrim(coalesce(p_case->>'delivery_date', '')), '')::date;
  IF v_delivery IS NOT NULL AND v_delivery < v_received THEN
    RAISE EXCEPTION 'The estimated delivery date cannot be before the received date';
  END IF;

  v_doctor_id := nullif(btrim(coalesce(p_case->>'doctor_id', '')), '')::uuid;
  IF v_doctor_id IS NOT NULL THEN
    SELECT d.name INTO v_doctor_name FROM public.doctors d WHERE d.id = v_doctor_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose a saved doctor profile';
    END IF;
  ELSE
    v_doctor_name := nullif(btrim(coalesce(p_case->>'doctor_name', '')), '');
    IF v_doctor_name IS NULL THEN
      RAISE EXCEPTION 'Choose a doctor profile';
    END IF;
  END IF;

  INSERT INTO public.cases (
    received_date, delivery_date, doctor_id, doctor_name, patient_identifier,
    tray_id, arch, tooth_units, notes, status, payment_status, created_by
  ) VALUES (
    v_received,
    v_delivery,
    v_doctor_id,
    v_doctor_name,
    nullif(btrim(coalesce(p_case->>'patient_identifier', '')), ''),
    nullif(btrim(coalesce(p_case->>'tray_id', '')), '')::uuid,
    nullif(btrim(coalesce(p_case->>'arch', '')), ''),
    CASE WHEN jsonb_typeof(p_case->'tooth_units') = 'array'
      THEN ARRAY(SELECT jsonb_array_elements_text(p_case->'tooth_units'))
      ELSE NULL END,
    nullif(btrim(coalesce(p_case->>'notes', '')), ''),
    'in-queue',
    false,
    auth.uid()
  ) RETURNING id INTO v_case_id;

  FOR v_stage IN SELECT value FROM jsonb_array_elements(p_stages) LOOP
    v_case_type := nullif(btrim(coalesce(v_stage->>'case_type', '')), '');
    IF v_case_type IS NULL THEN
      RAISE EXCEPTION 'Every stage needs a case type';
    END IF;
    v_quantity := greatest(coalesce((v_stage->>'quantity')::integer, 1), 1);
    v_unit_price := coalesce((v_stage->>'unit_price')::numeric, 0);
    IF v_unit_price < 0 THEN
      RAISE EXCEPTION 'Stage prices cannot be negative';
    END IF;
    INSERT INTO public.case_stages (case_id, position, case_type, label, unit_price, quantity)
    VALUES (
      v_case_id,
      coalesce((v_stage->>'position')::integer, v_position),
      v_case_type,
      nullif(btrim(coalesce(v_stage->>'label', '')), ''),
      v_unit_price,
      v_quantity
    );
    v_position := v_position + 1;
  END LOOP;

  RETURN v_case_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_case_with_stages(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_case_with_stages(jsonb, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- Update a case header and (optionally) replace its stages in one transaction.
-- Pass p_stages = NULL to change the header only. Stages of an already invoiced
-- case are frozen: the released invoice is the record of what was billed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_case_with_stages(p_case_id uuid, p_case jsonb, p_stages jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case public.cases%ROWTYPE;
  v_doctor_id uuid;
  v_doctor_name text;
  v_received date;
  v_delivery date;
  v_stage jsonb;
  v_position integer := 0;
  v_case_type text;
  v_unit_price numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to edit a case' USING ERRCODE = '42501';
  END IF;
  IF p_case IS NULL OR jsonb_typeof(p_case) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Case details are required';
  END IF;

  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Case not found';
  END IF;
  IF v_case.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This case is archived. Restore it before editing';
  END IF;

  v_received := coalesce(nullif(btrim(coalesce(p_case->>'received_date', '')), '')::date, v_case.received_date);
  v_delivery := nullif(btrim(coalesce(p_case->>'delivery_date', '')), '')::date;
  IF v_delivery IS NOT NULL AND v_delivery < v_received THEN
    RAISE EXCEPTION 'The estimated delivery date cannot be before the received date';
  END IF;

  v_doctor_id := nullif(btrim(coalesce(p_case->>'doctor_id', '')), '')::uuid;
  IF v_doctor_id IS NOT NULL THEN
    SELECT d.name INTO v_doctor_name FROM public.doctors d WHERE d.id = v_doctor_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose a saved doctor profile';
    END IF;
  ELSE
    v_doctor_name := coalesce(nullif(btrim(coalesce(p_case->>'doctor_name', '')), ''), v_case.doctor_name);
  END IF;

  UPDATE public.cases SET
    received_date = v_received,
    delivery_date = v_delivery,
    doctor_id = v_doctor_id,
    doctor_name = v_doctor_name,
    patient_identifier = nullif(btrim(coalesce(p_case->>'patient_identifier', '')), ''),
    tray_id = nullif(btrim(coalesce(p_case->>'tray_id', '')), '')::uuid,
    arch = nullif(btrim(coalesce(p_case->>'arch', '')), ''),
    tooth_units = CASE WHEN jsonb_typeof(p_case->'tooth_units') = 'array'
      THEN ARRAY(SELECT jsonb_array_elements_text(p_case->'tooth_units'))
      ELSE NULL END
  WHERE id = p_case_id;

  IF p_stages IS NULL OR jsonb_typeof(p_stages) IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  IF v_case.invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'This case is already on an invoice; its stages cannot be changed. Void or correct the invoice instead.';
  END IF;
  IF jsonb_array_length(p_stages) = 0 THEN
    RAISE EXCEPTION 'Add at least one priced stage before saving';
  END IF;

  DELETE FROM public.case_stages WHERE case_id = p_case_id;
  FOR v_stage IN SELECT value FROM jsonb_array_elements(p_stages) LOOP
    v_case_type := nullif(btrim(coalesce(v_stage->>'case_type', '')), '');
    IF v_case_type IS NULL THEN
      RAISE EXCEPTION 'Every stage needs a case type';
    END IF;
    v_unit_price := coalesce((v_stage->>'unit_price')::numeric, 0);
    IF v_unit_price < 0 THEN
      RAISE EXCEPTION 'Stage prices cannot be negative';
    END IF;
    INSERT INTO public.case_stages (case_id, position, case_type, label, unit_price, quantity)
    VALUES (
      p_case_id,
      coalesce((v_stage->>'position')::integer, v_position),
      v_case_type,
      nullif(btrim(coalesce(v_stage->>'label', '')), ''),
      v_unit_price,
      greatest(coalesce((v_stage->>'quantity')::integer, 1), 1)
    );
    v_position := v_position + 1;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_case_with_stages(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_case_with_stages(uuid, jsonb, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- Archive / restore. History is preserved; archived cases leave the working
-- lists and are excluded from billing.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.archive_case(p_case_id uuid, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to archive a case' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NOT NULL AND length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Keep the archive reason under 300 characters';
  END IF;
  UPDATE public.cases
    SET archived_at = now(), archived_by = auth.uid(), archive_reason = v_reason
    WHERE id = p_case_id AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Case not found or already archived';
  END IF;
  PERFORM public.record_case_event(p_case_id, 'case.archived', jsonb_build_object('reason', v_reason));
END;
$function$;
REVOKE ALL ON FUNCTION public.archive_case(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_case(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_case(p_case_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to restore a case' USING ERRCODE = '42501';
  END IF;
  UPDATE public.cases
    SET archived_at = NULL, archived_by = NULL, archive_reason = NULL
    WHERE id = p_case_id AND archived_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Case not found or not archived';
  END IF;
  PERFORM public.record_case_event(p_case_id, 'case.restored', '{}'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.restore_case(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_case(uuid) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
