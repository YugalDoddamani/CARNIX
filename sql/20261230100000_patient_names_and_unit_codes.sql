-- Store a patient name with the reusable patient identity, and issue a distinct
-- unit/case code for every received lab note. The patient barcode stays stable;
-- the visible unit code distinguishes multiple cases for the same person.
BEGIN;

ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS full_name text NULL;
ALTER TABLE public.patients
  DROP CONSTRAINT IF EXISTS patients_full_name_length_check;
ALTER TABLE public.patients
  ADD CONSTRAINT patients_full_name_length_check
  CHECK (full_name IS NULL OR length(btrim(full_name)) BETWEEN 1 AND 160);

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS patient_name text NULL;
ALTER TABLE public.cases
  DROP CONSTRAINT IF EXISTS cases_patient_name_length_check;
ALTER TABLE public.cases
  ADD CONSTRAINT cases_patient_name_length_check
  CHECK (patient_name IS NULL OR length(btrim(patient_name)) BETWEEN 1 AND 160);
ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS unit_number bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS unit_code text
  GENERATED ALWAYS AS ('UNIT-' || lpad(unit_number::text, 10, '0')) STORED;
CREATE UNIQUE INDEX IF NOT EXISTS cases_unit_code_unique_idx ON public.cases(unit_code);

CREATE TABLE IF NOT EXISTS public.patient_name_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  previous_name text NULL,
  new_name text NOT NULL,
  changed_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patient_name_history_names_check
    CHECK (length(btrim(new_name)) BETWEEN 1 AND 160)
);
ALTER TABLE public.patient_name_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_name_history FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_patient_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_code text := nullif(btrim(coalesce(NEW.patient_identifier, '')), '');
  v_name text := nullif(btrim(coalesce(NEW.patient_name, '')), '');
BEGIN
  IF current_setting('carnix.legacy_case_import', true) = 'on'
     AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.patient_id IS NULL)) THEN
    RETURN NEW;
  END IF;

  IF NEW.patient_id IS NOT NULL THEN
    SELECT * INTO v_patient FROM public.patients WHERE id = NEW.patient_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'The selected patient ID is not registered'; END IF;
  ELSIF v_code IS NOT NULL THEN
    IF v_code !~ '^[0-9]{10}$' THEN
      RAISE EXCEPTION 'Enter a registered ten-digit Patient ID, or leave it blank to generate one';
    END IF;
    SELECT * INTO v_patient FROM public.patients WHERE patient_code = v_code FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Patient ID % was not found. Leave it blank to create a new patient.', v_code; END IF;
  ELSE
    IF v_name IS NULL THEN RAISE EXCEPTION 'Enter the patient name before creating a Patient ID'; END IF;
    INSERT INTO public.patients(full_name) VALUES (v_name) RETURNING * INTO v_patient;
  END IF;

  IF v_name IS NULL THEN v_name := nullif(btrim(v_patient.full_name), ''); END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Enter the patient name for this case'; END IF;
  IF v_patient.full_name IS DISTINCT FROM v_name THEN
    IF v_patient.full_name IS NOT NULL THEN
      INSERT INTO public.patient_name_history(patient_id, previous_name, new_name, changed_by)
      VALUES (v_patient.id, v_patient.full_name, v_name, auth.uid());
    END IF;
    UPDATE public.patients SET full_name = v_name WHERE id = v_patient.id;
  END IF;
  NEW.patient_id := v_patient.id;
  NEW.patient_identifier := v_patient.patient_code;
  NEW.patient_name := v_name;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_patient_identity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cases_assign_patient_identity ON public.cases;
CREATE TRIGGER cases_assign_patient_identity
  BEFORE INSERT OR UPDATE OF patient_id, patient_identifier ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.assign_patient_identity();

-- Extend the transactional case-intake RPC so the patient name participates in
-- the same insert transaction as the generated patient and unit identifiers.
DO $case_intake_patient_name$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.create_case_with_stages(jsonb,jsonb)'::regprocedure);
  v_old := E'received_date, delivery_date, doctor_id, doctor_name, patient_identifier,\n    tray_id';
  v_new := E'received_date, delivery_date, doctor_id, doctor_name, patient_identifier, patient_name,\n    tray_id';
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find case insert columns for patient name';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := $old$nullif(btrim(coalesce(p_case->>'patient_identifier', '')), ''),
    nullif(btrim(coalesce(p_case->>'tray_id', '')), '')::uuid,$old$;
  v_new := $new$nullif(btrim(coalesce(p_case->>'patient_identifier', '')), ''),
    nullif(btrim(coalesce(p_case->>'patient_name', '')), ''),
    nullif(btrim(coalesce(p_case->>'tray_id', '')), '')::uuid,$new$;
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find case insert values for patient name';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$case_intake_patient_name$;

-- A correction/repeat always inherits the original patient's registered name
-- when one is available, rather than accidentally renaming them as a side effect.
DO $related_case_patient_name$
DECLARE
  v_definition text;
  v_old text := $old$jsonb_set(p_case, '{patient_identifier}', to_jsonb(v_parent.patient_identifier), true), p_stages$old$;
  v_new text := $new$jsonb_set(
      jsonb_set(p_case, '{patient_identifier}', to_jsonb(v_parent.patient_identifier), true),
      '{patient_name}', to_jsonb(coalesce((SELECT p.full_name FROM public.patients p WHERE p.id = v_parent.patient_id), v_parent.patient_name, p_case->>'patient_name')), true
    ), p_stages$new$;
BEGIN
  v_definition := pg_get_functiondef('public.create_related_case_with_stages(jsonb,jsonb,uuid,text,text)'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find linked-case identity inheritance point';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$related_case_patient_name$;

COMMIT;
