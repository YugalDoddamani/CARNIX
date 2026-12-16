-- Structured doctor directory with stable, readable doctor IDs.
-- Preserve existing case display names and backfill a directory reference
-- without changing historical billing or case text.
BEGIN;

CREATE TABLE IF NOT EXISTS public.doctors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  doctor_code text GENERATED ALWAYS AS ('DOC-' || lpad(doctor_number::text, 6, '0')) STORED UNIQUE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  clinic_name text NULL CHECK (clinic_name IS NULL OR length(btrim(clinic_name)) > 0),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS doctors_normalized_name_clinic_key
  ON public.doctors (lower(btrim(name)), lower(btrim(coalesce(clinic_name, ''))));
CREATE INDEX IF NOT EXISTS doctors_active_name_idx
  ON public.doctors (active, lower(name));

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS doctor_id uuid NULL REFERENCES public.doctors(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS cases_doctor_id_idx ON public.cases(doctor_id);

-- Backfill one directory entry for each distinct existing doctor name. Names
-- are normalized for whitespace/case matching, but existing case text stays as-is.
INSERT INTO public.doctors(name)
SELECT min(regexp_replace(btrim(c.doctor_name), '\s+', ' ', 'g'))
FROM public.cases c
WHERE nullif(btrim(c.doctor_name), '') IS NOT NULL
GROUP BY lower(regexp_replace(btrim(c.doctor_name), '\s+', ' ', 'g'))
ON CONFLICT DO NOTHING;

-- The case-write guard rejects untrusted/system updates. This migration runs
-- atomically as schema owner, so suspend only that guard for the deterministic
-- FK backfill and immediately restore it.
ALTER TABLE public.cases DISABLE TRIGGER reception_cases_update_guard;
UPDATE public.cases c
SET doctor_id = d.id
FROM public.doctors d
WHERE c.doctor_id IS NULL
  AND lower(regexp_replace(btrim(c.doctor_name), '\s+', ' ', 'g')) = lower(d.name)
  AND d.clinic_name IS NULL;
ALTER TABLE public.cases ENABLE TRIGGER reception_cases_update_guard;

ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.doctors FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.doctors TO authenticated;
DROP POLICY IF EXISTS doctors_authenticated_read ON public.doctors;
CREATE POLICY doctors_authenticated_read ON public.doctors
  FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.create_doctor(p_name text, p_clinic_name text DEFAULT NULL)
RETURNS TABLE(id uuid, doctor_code text, name text, clinic_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE
  v_role text;
  v_name text;
  v_clinic_name text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF coalesce(v_role, '') NOT IN ('admin', 'reception') THEN
    RAISE EXCEPTION 'Only Reception or Admin can add a doctor';
  END IF;

  v_name := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_clinic_name := nullif(regexp_replace(btrim(coalesce(p_clinic_name, '')), '\s+', ' ', 'g'), '');
  IF v_name = '' THEN RAISE EXCEPTION 'Enter a doctor name'; END IF;

  INSERT INTO public.doctors(name, clinic_name, created_by)
  VALUES (v_name, v_clinic_name, auth.uid())
  ON CONFLICT DO NOTHING;

  RETURN QUERY
  SELECT d.id, d.doctor_code, d.name, d.clinic_name
  FROM public.doctors d
  WHERE lower(btrim(d.name)) = lower(v_name)
    AND lower(btrim(coalesce(d.clinic_name, ''))) = lower(btrim(coalesce(v_clinic_name, '')))
  LIMIT 1;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_doctor(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_doctor(text, text) TO authenticated;

DROP TRIGGER IF EXISTS activity_audit_doctors ON public.doctors;
CREATE TRIGGER activity_audit_doctors
  AFTER INSERT OR UPDATE OR DELETE ON public.doctors
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

COMMIT;
