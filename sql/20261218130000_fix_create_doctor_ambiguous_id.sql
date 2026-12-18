-- The RETURNS TABLE id output column is also a PL/pgSQL variable. Qualify
-- users.id so the auth lookup is unambiguous when creating a doctor.
CREATE OR REPLACE FUNCTION public.create_doctor(p_name text, p_clinic_name text DEFAULT NULL)
RETURNS TABLE(id uuid, doctor_code text, name text, clinic_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE
  v_role text;
  v_name text;
  v_clinic_name text;
BEGIN
  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = auth.uid();

  IF coalesce(v_role, '') NOT IN ('admin', 'management', 'reception') THEN
    RAISE EXCEPTION 'Only Reception, Management, or Admin can add a doctor';
  END IF;

  v_name := regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
  v_clinic_name := nullif(regexp_replace(btrim(coalesce(p_clinic_name, '')), '[[:space:]]+', ' ', 'g'), '');
  IF v_name = '' THEN RAISE EXCEPTION 'Enter a doctor name'; END IF;

  INSERT INTO public.doctors(name, clinic_name, created_by)
  VALUES (v_name, v_clinic_name, auth.uid())
  ON CONFLICT DO NOTHING;

  RETURN QUERY
  SELECT d.id, d.doctor_code, d.name, d.clinic_name
  FROM public.doctors AS d
  WHERE lower(btrim(d.name)) = lower(v_name)
    AND lower(btrim(coalesce(d.clinic_name, ''))) = lower(btrim(coalesce(v_clinic_name, '')))
  LIMIT 1;
END;
$function$;
