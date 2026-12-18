-- Versioned, manager-configured QC checklist templates. No clinical checks are
-- seeded here; each lab defines its own checklist terms by case type.
BEGIN;

CREATE TABLE public.qc_checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_type text NOT NULL CHECK (length(btrim(case_type)) BETWEEN 1 AND 100),
  version integer NOT NULL CHECK (version > 0),
  checklist jsonb NOT NULL CHECK (jsonb_typeof(checklist)='array'),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX qc_checklist_templates_type_version_uq
  ON public.qc_checklist_templates(lower(case_type),version);
CREATE UNIQUE INDEX qc_checklist_templates_one_active_type_uq
  ON public.qc_checklist_templates(lower(case_type)) WHERE is_active;
ALTER TABLE public.qc_checklist_templates ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER qc_checklist_templates_activity_audit
  AFTER INSERT OR UPDATE ON public.qc_checklist_templates
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
REVOKE ALL ON TABLE public.qc_checklist_templates FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.list_qc_checklist_templates()
RETURNS TABLE(id uuid,case_type text,version integer,checklist jsonb,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Production management access is required';
  END IF;
  RETURN QUERY SELECT t.id,t.case_type,t.version,t.checklist,t.created_at
    FROM public.qc_checklist_templates t
    WHERE t.is_active
    ORDER BY lower(t.case_type),t.version DESC;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_qc_checklist_templates() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_qc_checklist_templates() TO authenticated;

CREATE OR REPLACE FUNCTION public.save_qc_checklist_template(p_case_type text,p_checklist jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case_type text;
  v_version integer;
  v_item jsonb;
  v_clean_checklist jsonb := '[]'::jsonb;
  v_items text[] := ARRAY[]::text[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Production management access is required';
  END IF;
  v_case_type := nullif(btrim(coalesce(p_case_type,'')),'');
  IF v_case_type IS NULL OR length(v_case_type)>100 THEN
    RAISE EXCEPTION 'Enter a case type up to 100 characters';
  END IF;
  IF p_checklist IS NULL OR jsonb_typeof(p_checklist) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A checklist must be a JSON array';
  END IF;
  IF jsonb_array_length(p_checklist)<1 OR jsonb_array_length(p_checklist)>30 THEN
    RAISE EXCEPTION 'A checklist must contain between 1 and 30 checks';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_checklist)
  LOOP
    IF jsonb_typeof(v_item)<>'string' OR nullif(btrim(v_item#>>'{}'),'') IS NULL OR length(btrim(v_item#>>'{}'))>160 THEN
      RAISE EXCEPTION 'Each check must be a non-empty text item up to 160 characters';
    END IF;
    IF lower(btrim(v_item#>>'{}'))=ANY(v_items) THEN
      RAISE EXCEPTION 'Checklist checks must be unique';
    END IF;
    v_items:=array_append(v_items,lower(btrim(v_item#>>'{}')));
    v_clean_checklist:=v_clean_checklist || jsonb_build_array(btrim(v_item#>>'{}'));
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtext(lower(v_case_type)));
  SELECT coalesce(max(t.version),0)+1 INTO v_version
    FROM public.qc_checklist_templates t WHERE lower(t.case_type)=lower(v_case_type);
  UPDATE public.qc_checklist_templates SET is_active=false
    WHERE lower(case_type)=lower(v_case_type) AND is_active;
  INSERT INTO public.qc_checklist_templates(case_type,version,checklist,is_active,created_by)
    VALUES(v_case_type,v_version,v_clean_checklist,true,auth.uid());
  RETURN v_version;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_qc_checklist_template(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_qc_checklist_template(text,jsonb) TO authenticated;

COMMIT;
