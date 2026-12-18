-- Store clinical arch and FDI tooth-unit context on each individual case.
BEGIN;

ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS arch text NULL,
  ADD COLUMN IF NOT EXISTS tooth_units text[] NOT NULL DEFAULT '{}'::text[];

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cases'::regclass AND conname='cases_arch_value_check') THEN
    ALTER TABLE public.cases ADD CONSTRAINT cases_arch_value_check
      CHECK (arch IS NULL OR arch IN ('upper','lower','both','not-applicable'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cases'::regclass AND conname='cases_tooth_units_fdi_check') THEN
    ALTER TABLE public.cases ADD CONSTRAINT cases_tooth_units_fdi_check
      CHECK (tooth_units <@ ARRAY[
        '11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28',
        '31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48',
        '51','52','53','54','55','61','62','63','64','65','71','72','73','74','75','81','82','83','84','85'
      ]::text[]);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.cases'::regclass AND conname='cases_arch_tooth_units_consistency_check') THEN
    ALTER TABLE public.cases ADD CONSTRAINT cases_arch_tooth_units_consistency_check CHECK (
      (arch IS NULL AND cardinality(tooth_units)=0)
      OR (arch='not-applicable' AND cardinality(tooth_units)=0)
      OR (arch='upper' AND tooth_units <@ ARRAY[
        '11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28',
        '51','52','53','54','55','61','62','63','64','65'
      ]::text[])
      OR (arch='lower' AND tooth_units <@ ARRAY[
        '31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48',
        '71','72','73','74','75','81','82','83','84','85'
      ]::text[])
      OR (arch='both' AND tooth_units <@ ARRAY[
        '11','12','13','14','15','16','17','18','21','22','23','24','25','26','27','28',
        '31','32','33','34','35','36','37','38','41','42','43','44','45','46','47','48',
        '51','52','53','54','55','61','62','63','64','65','71','72','73','74','75','81','82','83','84','85'
      ]::text[])
    );
  END IF;
END;
$constraints$;

-- Extend the technician-safe projection so assigned lab staff can see the
-- arch/tooth instructions without granting direct cases-table access.
DROP FUNCTION IF EXISTS public.get_my_production_work();
CREATE FUNCTION public.get_my_production_work()
RETURNS TABLE(
  task_id uuid, case_id uuid, title text, instructions text, task_position integer,
  task_status text, assigned_to uuid, blocked_reason text, started_at timestamptz,
  completed_at timestamptz, created_at timestamptz, doctor_name text,
  patient_identifier text, delivery_date date, arch text, tooth_units text[], case_stages jsonb
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,auth AS $function$
BEGIN
  IF NOT public.is_production_technician() THEN
    RAISE EXCEPTION 'Technician production access is required';
  END IF;
  RETURN QUERY
    SELECT pt.id,pt.case_id,pt.title,pt.instructions,pt.position,pt.status,pt.assigned_to,
      pt.blocked_reason,pt.started_at,pt.completed_at,pt.created_at,c.doctor_name,
      c.patient_identifier,c.delivery_date,c.arch,c.tooth_units,
      coalesce((SELECT jsonb_agg(jsonb_build_object('case_type',cs.case_type,'label',cs.label,'quantity',cs.quantity) ORDER BY cs.id)
        FROM public.case_stages cs WHERE cs.case_id=c.id),'[]'::jsonb)
    FROM public.production_tasks pt
    JOIN public.cases c ON c.id=pt.case_id
    WHERE pt.assigned_to=auth.uid() AND pt.status<>'completed'
    ORDER BY pt.position,pt.created_at;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_my_production_work() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_production_work() TO authenticated;

-- Keep admin CSV export/import aligned with the new case intake columns.
DO $import_function$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.admin_import_records(jsonb)') IS NOT NULL THEN
    v_definition := pg_get_functiondef('public.admin_import_records(jsonb)'::regprocedure);

    v_old := $old$WHERE field_name NOT IN ('id','received_date','doctor_name','patient_identifier','delivery_date','notes','remake_of_case_id')) THEN$old$;
  v_new := $new$WHERE field_name NOT IN ('id','received_date','doctor_name','patient_identifier','delivery_date','arch','tooth_units','notes','remake_of_case_id')) THEN$new$;
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate cases import allow-list'; END IF;
  v_definition := replace(v_definition,v_old,v_new);

  v_old := $old$            patient_identifier = CASE WHEN v_row ? 'patient_identifier' THEN v_case.patient_identifier ELSE patient_identifier END,
            delivery_date = CASE WHEN v_row ? 'delivery_date' THEN v_case.delivery_date ELSE delivery_date END,$old$;
  v_new := $new$            patient_identifier = CASE WHEN v_row ? 'patient_identifier' THEN v_case.patient_identifier ELSE patient_identifier END,
            delivery_date = CASE WHEN v_row ? 'delivery_date' THEN v_case.delivery_date ELSE delivery_date END,
            arch = CASE WHEN v_row ? 'arch' THEN v_case.arch ELSE arch END,
            tooth_units = CASE WHEN v_row ? 'tooth_units' THEN v_case.tooth_units ELSE tooth_units END,$new$;
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate cases import update fields'; END IF;
  v_definition := replace(v_definition,v_old,v_new);

  v_old := $old$INSERT INTO public.cases(id, received_date, doctor_name, patient_identifier, delivery_date, notes, created_by)
          VALUES (v_id, coalesce(v_case.received_date, current_date), v_case.doctor_name, v_case.patient_identifier,
                  v_case.delivery_date, v_case.notes, auth.uid());$old$;
  v_new := $new$INSERT INTO public.cases(id, received_date, doctor_name, patient_identifier, delivery_date, arch, tooth_units, notes, created_by)
          VALUES (v_id, coalesce(v_case.received_date, current_date), v_case.doctor_name, v_case.patient_identifier,
                  v_case.delivery_date, v_case.arch, coalesce(v_case.tooth_units, '{}'::text[]), v_case.notes, auth.uid());$new$;
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not locate cases import insert fields'; END IF;
  v_definition := replace(v_definition,v_old,v_new);

    EXECUTE v_definition;
  END IF;
END;
$import_function$;

COMMIT;
