-- Optional clinic contact fields and an explicit Google Maps link for directory profiles.
BEGIN;

ALTER TABLE public.doctors
  ADD COLUMN IF NOT EXISTS clinic_phone text NULL,
  ADD COLUMN IF NOT EXISTS city text NULL,
  ADD COLUMN IF NOT EXISTS maps_url text NULL;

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
  IF v_name IS NULL THEN RAISE EXCEPTION 'Enter the doctor name'; END IF;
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
