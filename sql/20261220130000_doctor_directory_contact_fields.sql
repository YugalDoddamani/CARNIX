-- Optional clinic contact fields and an explicit Google Maps link for directory profiles.
-- Every profile field, including the doctor name, is optional.
BEGIN;

ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS clinic_phone text NULL,
  ADD COLUMN IF NOT EXISTS city text NULL,
  ADD COLUMN IF NOT EXISTS maps_url text NULL,
  ALTER COLUMN name DROP NOT NULL;
ALTER TABLE public.doctors DROP CONSTRAINT IF EXISTS doctors_name_check;

CREATE OR REPLACE FUNCTION public.create_doctor(p_name text, p_clinic_name text DEFAULT NULL)
RETURNS TABLE(id uuid, doctor_code text, name text, clinic_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE
  v_role text;
  v_name text;
  v_clinic_name text;
  v_doctor_id uuid;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF coalesce(v_role, '') NOT IN ('admin', 'management', 'reception') THEN
    RAISE EXCEPTION 'Only Reception, Management, or Admin can add a doctor';
  END IF;

  v_name := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
  v_clinic_name := nullif(regexp_replace(btrim(coalesce(p_clinic_name, '')), '\s+', ' ', 'g'), '');

  -- Reuse a named profile when the normalized name and clinic match. Nameless
  -- profiles are intentionally distinct and can be completed at a later time.
  IF v_name IS NOT NULL THEN
    SELECT d.id INTO v_doctor_id
    FROM public.doctors AS d
    WHERE lower(btrim(d.name)) = lower(v_name)
      AND lower(btrim(coalesce(d.clinic_name, ''))) = lower(btrim(coalesce(v_clinic_name, '')))
    LIMIT 1;
  END IF;

  IF v_doctor_id IS NULL THEN
    INSERT INTO public.doctors AS inserted(name, clinic_name, created_by)
    VALUES (v_name, v_clinic_name, auth.uid())
    RETURNING inserted.id INTO v_doctor_id;
  END IF;

  RETURN QUERY SELECT d.id, d.doctor_code, d.name, d.clinic_name
  FROM public.doctors AS d WHERE d.id = v_doctor_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_doctor(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_doctor(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_doctor_profile(
  p_doctor_id uuid,
  p_name text,
  p_clinic_name text,
  p_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_clinic_phone text,
  p_city text,
  p_maps_url text
)
RETURNS TABLE(id uuid,name text,clinic_name text,address text,latitude double precision,longitude double precision,clinic_phone text,city text,maps_url text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $function$
DECLARE
  v_name text;
  v_clinic text;
  v_address text;
  v_phone text;
  v_city text;
  v_maps_url text;
BEGIN
  IF NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to edit clinic profiles';
  END IF;
  IF (p_latitude IS NULL) IS DISTINCT FROM (p_longitude IS NULL) THEN
    RAISE EXCEPTION 'Enter both map coordinates or leave both blank';
  END IF;
  IF p_latitude IS NOT NULL AND (p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'Map coordinates are outside the valid range';
  END IF;

  v_name := nullif(regexp_replace(btrim(coalesce(p_name,'')),'[[:space:]]+',' ','g'),'');
  v_clinic := nullif(regexp_replace(btrim(coalesce(p_clinic_name,'')),'[[:space:]]+',' ','g'),'');
  v_address := nullif(regexp_replace(btrim(coalesce(p_address,'')),'[[:space:]]+',' ','g'),'');
  v_phone := nullif(regexp_replace(btrim(coalesce(p_clinic_phone,'')),'[[:space:]]+',' ','g'),'');
  v_city := nullif(regexp_replace(btrim(coalesce(p_city,'')),'[[:space:]]+',' ','g'),'');
  v_maps_url := nullif(btrim(coalesce(p_maps_url,'')),'');
  IF v_maps_url IS NOT NULL AND v_maps_url !~* '^https?://([a-z0-9-]+\.)*(google\.(com|co\.[a-z]{2}|[a-z]{2,})|goo\.gl)/' THEN
    RAISE EXCEPTION 'Use a valid Google Maps link';
  END IF;

  RETURN QUERY
  UPDATE public.doctors AS d
  SET name=v_name,
      clinic_name=v_clinic,
      address=v_address,
      latitude=p_latitude,
      longitude=p_longitude,
      clinic_phone=v_phone,
      city=v_city,
      maps_url=v_maps_url
  WHERE d.id=p_doctor_id
  RETURNING d.id,d.name,d.clinic_name,d.address,d.latitude,d.longitude,d.clinic_phone,d.city,d.maps_url;
  IF NOT FOUND THEN RAISE EXCEPTION 'Doctor profile not found'; END IF;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'A doctor profile with this name and clinic already exists';
END;
$function$;
REVOKE ALL ON FUNCTION public.save_doctor_profile(uuid,text,text,text,double precision,double precision,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_doctor_profile(uuid,text,text,text,double precision,double precision,text,text,text) TO authenticated;

COMMIT;
