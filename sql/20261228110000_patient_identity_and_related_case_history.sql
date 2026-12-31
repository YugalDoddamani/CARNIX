-- Assign stable, reusable ten-digit patient identifiers in the database and
-- require correction/repeat work to be new cases linked to their original.
BEGIN;

CREATE TABLE IF NOT EXISTS public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  patient_code text GENERATED ALWAYS AS (lpad(patient_number::text, 10, '0')) STORED UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patients_number_ten_digits CHECK (patient_number BETWEEN 1 AND 9999999999)
);
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patients FROM PUBLIC, anon, authenticated;

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS patient_id uuid NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS remake_type text NULL,
  ADD COLUMN IF NOT EXISTS remake_reason text NULL;
UPDATE public.cases
SET remake_type = CASE WHEN remake_type IN ('correction','repeat') THEN remake_type ELSE 'correction' END,
    remake_reason = coalesce(nullif(btrim(remake_reason), ''), 'Legacy linked case; original reason was not recorded')
WHERE remake_of_case_id IS NOT NULL
  AND (remake_type IS NULL OR remake_type NOT IN ('correction','repeat') OR nullif(btrim(remake_reason), '') IS NULL);
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_remake_type_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_remake_type_check
  CHECK (remake_type IS NULL OR remake_type IN ('correction','repeat'));
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_remake_reason_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_remake_reason_check
  CHECK (remake_reason IS NULL OR length(btrim(remake_reason)) BETWEEN 1 AND 1000);
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_remake_details_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_remake_details_check
  CHECK (
    (remake_of_case_id IS NULL AND remake_type IS NULL AND remake_reason IS NULL)
    OR (remake_of_case_id IS NOT NULL AND remake_type IS NOT NULL AND remake_reason IS NOT NULL)
  );
ALTER TABLE public.cases DROP CONSTRAINT IF EXISTS cases_remake_not_self_check;
ALTER TABLE public.cases ADD CONSTRAINT cases_remake_not_self_check
  CHECK (remake_of_case_id IS NULL OR remake_of_case_id <> id);
CREATE INDEX IF NOT EXISTS cases_patient_received_idx ON public.cases(patient_id, received_date DESC);

CREATE OR REPLACE FUNCTION public.assign_patient_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_code text := nullif(btrim(coalesce(NEW.patient_identifier, '')), '');
BEGIN
  IF current_setting('carnix.legacy_case_import', true) = 'on'
     AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.patient_id IS NULL)) THEN
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS NOT NULL THEN
    SELECT * INTO v_patient FROM public.patients WHERE id = NEW.patient_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'The selected patient ID is not registered'; END IF;
    IF TG_OP = 'UPDATE' AND NEW.patient_identifier IS DISTINCT FROM OLD.patient_identifier
      AND NEW.patient_identifier IS DISTINCT FROM v_patient.patient_code THEN
      RAISE EXCEPTION 'Patient IDs cannot be changed; create a linked case for corrections or repeats';
    END IF;
    NEW.patient_identifier := v_patient.patient_code;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.patient_id IS NULL THEN
    -- Preserve legacy identifiers until an operator explicitly links the
    -- historical case to a new patient record.
    IF v_code IS NOT DISTINCT FROM nullif(btrim(coalesce(OLD.patient_identifier, '')), '') THEN
      RETURN NEW;
    END IF;
  END IF;

  IF v_code IS NOT NULL THEN
    IF v_code !~ '^[0-9]{10}$' THEN
      RAISE EXCEPTION 'Enter a registered ten-digit Patient ID, or leave it blank to generate one';
    END IF;
    SELECT * INTO v_patient FROM public.patients WHERE patient_code = v_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'Patient ID % was not found. Leave the field blank to create a new patient ID.', v_code; END IF;
  ELSE
    INSERT INTO public.patients DEFAULT VALUES RETURNING * INTO v_patient;
  END IF;

  NEW.patient_id := v_patient.id;
  NEW.patient_identifier := v_patient.patient_code;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_patient_identity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cases_assign_patient_identity ON public.cases;
CREATE TRIGGER cases_assign_patient_identity
  BEFORE INSERT OR UPDATE OF patient_id, patient_identifier ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.assign_patient_identity();

-- Existing 10-digit references that are duplicated are linked to one registry
-- entry. Other historical free-text values remain unchanged and are never
-- silently rewritten as if they were generated system IDs.
INSERT INTO public.patients(patient_number)
OVERRIDING SYSTEM VALUE
SELECT DISTINCT c.patient_identifier::bigint
FROM public.cases c
WHERE c.patient_identifier ~ '^[0-9]{10}$'
  AND c.patient_identifier::bigint BETWEEN 1 AND 9999999999
  AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.patient_code = c.patient_identifier);
UPDATE public.cases c
SET patient_id = p.id
FROM public.patients p
WHERE c.patient_id IS NULL AND c.patient_identifier = p.patient_code;
SELECT setval(pg_get_serial_sequence('public.patients','patient_number'),
  greatest(coalesce((SELECT max(patient_number) FROM public.patients), 1), 1),
  EXISTS (SELECT 1 FROM public.patients));

-- Related correction/repeat intake is a single transaction. It always reuses
-- the source case's patient record and leaves the source case untouched.
CREATE OR REPLACE FUNCTION public.create_related_case_with_stages(
  p_case jsonb,
  p_stages jsonb,
  p_parent_case_id uuid,
  p_relationship_type text,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_parent public.cases%ROWTYPE;
  v_case_id uuid;
  v_supplied_patient_code text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF auth.uid() IS NULL OR v_role NOT IN ('admin','management','reception') THEN
    RAISE EXCEPTION 'Your role cannot create related cases' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_relationship_type,'') NOT IN ('correction','repeat') THEN
    RAISE EXCEPTION 'Choose correction or repeat';
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')), '') IS NULL THEN
    RAISE EXCEPTION 'Enter the reason for this correction or repeat';
  END IF;
  IF length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'The correction or repeat reason must be 1000 characters or fewer';
  END IF;
  SELECT * INTO v_parent FROM public.cases WHERE id = p_parent_case_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The original case was not found'; END IF;
  IF v_parent.patient_id IS NULL THEN
    RAISE EXCEPTION 'The original case has a legacy patient reference and no registered ten-digit Patient ID';
  END IF;
  v_supplied_patient_code := nullif(btrim(coalesce(p_case->>'patient_identifier','')), '');
  IF v_supplied_patient_code IS NOT NULL AND v_supplied_patient_code <> v_parent.patient_identifier THEN
    RAISE EXCEPTION 'The selected original case belongs to a different patient';
  END IF;
  v_case_id := public.create_case_with_stages(
    jsonb_set(p_case, '{patient_identifier}', to_jsonb(v_parent.patient_identifier), true), p_stages
  );
  PERFORM set_config('carnix.related_case_write','on',true);
  UPDATE public.cases SET remake_of_case_id = p_parent_case_id,
    remake_type = p_relationship_type,
    remake_reason = btrim(p_reason)
  WHERE id = v_case_id AND patient_id = v_parent.patient_id;
  PERFORM set_config('carnix.related_case_write','off',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'The related case could not be linked to the original patient'; END IF;
  PERFORM public.record_case_event(v_case_id, 'case.related_case_created', jsonb_build_object(
    'parent_case_id', p_parent_case_id, 'relationship_type', p_relationship_type, 'reason', btrim(p_reason)
  ));
  RETURN v_case_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_related_case_with_stages(jsonb,jsonb,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_related_case_with_stages(jsonb,jsonb,uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_related_case_link_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF (OLD.remake_of_case_id, OLD.remake_type, OLD.remake_reason)
     IS DISTINCT FROM (NEW.remake_of_case_id, NEW.remake_type, NEW.remake_reason)
     AND NOT public.is_admin()
     AND current_setting('carnix.related_case_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Create correction and repeat cases through the related-case workflow'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_related_case_link_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cases_guard_related_case_link_write ON public.cases;
CREATE TRIGGER cases_guard_related_case_link_write
  BEFORE UPDATE OF remake_of_case_id, remake_type, remake_reason ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.guard_related_case_link_write();

-- Reception's existing workflow trigger allows only intake/status operations.
-- Add a tightly scoped internal exception for the related-case RPC, requiring
-- that the RPC change only the relationship columns on its newly created case.
DO $reception_guard$
DECLARE
  v_definition text;
  v_old text := '  IF TG_TABLE_NAME=''cases'' THEN';
  v_new text := $insert$
  IF current_setting('carnix.related_case_write', true) = 'on'
     AND v_role = 'reception' AND TG_TABLE_NAME = 'cases' AND TG_OP = 'UPDATE'
     AND OLD.remake_of_case_id IS NULL
     AND NEW.remake_of_case_id IS NOT NULL
     AND NEW.remake_type IN ('correction','repeat')
     AND nullif(btrim(coalesce(NEW.remake_reason,'')), '') IS NOT NULL
     AND (to_jsonb(NEW)-'remake_of_case_id'-'remake_type'-'remake_reason'-'updated_at')
         IS NOT DISTINCT FROM (to_jsonb(OLD)-'remake_of_case_id'-'remake_type'-'remake_reason'-'updated_at') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='cases' THEN$insert$;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find the cases workflow guard insertion point';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$reception_guard$;

-- Admin import remains able to restore older free-text references and linked
-- case metadata. The import RPC is Admin-guarded; this transaction-local flag
-- is not a client-accessible permission bypass.
DO $import_compat$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.admin_import_records(jsonb)'::regprocedure);

  v_old := 'field_name NOT IN (''id'',''received_date'',''doctor_name'',''patient_identifier'',''delivery_date'',''notes'',''remake_of_case_id'')';
  v_new := 'field_name NOT IN (''id'',''received_date'',''doctor_name'',''patient_identifier'',''delivery_date'',''notes'',''remake_of_case_id'',''remake_type'',''remake_reason'')';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Could not find case import field allow-list'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'PERFORM pg_advisory_xact_lock(hashtextextended(''carnix_admin_data_import'', 0));';
  v_new := 'PERFORM pg_advisory_xact_lock(hashtextextended(''carnix_admin_data_import'', 0));' || E'\n  PERFORM set_config(''carnix.legacy_case_import'',''on'',true);';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Could not find admin import transaction guard'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'v_remake_refs := v_remake_refs || jsonb_build_array(jsonb_build_object(''id'', v_id, ''parent_id'', v_case.remake_of_case_id));';
  v_new := 'IF v_case.remake_of_case_id IS NOT NULL THEN v_remake_refs := v_remake_refs || jsonb_build_array(jsonb_build_object(''id'', v_id, ''parent_id'', v_case.remake_of_case_id, ''relationship_type'', coalesce(v_case.remake_type, ''correction''), ''reason'', coalesce(nullif(btrim(v_case.remake_reason), ''''), ''Imported legacy relationship''))); END IF;';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Could not find imported related-case reference collector'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := 'SET remake_of_case_id = (v_record.value ->> ''parent_id'')::uuid';
  v_new := 'SET remake_of_case_id = (v_record.value ->> ''parent_id'')::uuid,' || E'\n        remake_type = v_record.value ->> ''relationship_type'',' || E'\n        remake_reason = v_record.value ->> ''reason''';
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Could not find deferred related-case restore'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := '  RETURN jsonb_build_object(''tables'', v_table_results, ''total'', v_total, ''completed_at'', v_now);';
  v_new := '  PERFORM set_config(''carnix.legacy_case_import'',''off'',true);' || E'\n' || v_old;
  IF position(v_old IN v_definition) = 0 THEN RAISE EXCEPTION 'Could not find admin import completion response'; END IF;
  v_definition := replace(v_definition, v_old, v_new);

  EXECUTE v_definition;
END;
$import_compat$;

COMMIT;
