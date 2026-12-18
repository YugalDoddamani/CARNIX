-- The reception tray-assignment exception uses case-only trigger fields.
-- Nest it behind the table check so the shared trigger function remains safe
-- when it runs on production_tasks, QC, or dispatch rows.
BEGIN;

DO $nest_case_tray_guard$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := $old$  IF TG_TABLE_NAME='cases' AND TG_OP='UPDATE' AND v_role='reception'
       AND (to_jsonb(NEW)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier') IS NOT DISTINCT FROM
           (to_jsonb(OLD)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier')
       AND NEW.tray_id IS DISTINCT FROM OLD.tray_id
       AND OLD.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
       AND NOT EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
                       WHERE di.case_id=OLD.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')) THEN
      RETURN NEW;
    END IF;$old$;
  v_new := $new$  IF TG_TABLE_NAME='cases' THEN
    IF TG_OP='UPDATE' AND v_role='reception'
       AND (to_jsonb(NEW)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier') IS NOT DISTINCT FROM
           (to_jsonb(OLD)-'tray_id'-'updated_at'-'received_date'-'delivery_date'-'doctor_id'-'doctor_name'-'patient_identifier')
       AND NEW.tray_id IS DISTINCT FROM OLD.tray_id
       AND OLD.status IN ('in-queue','received','in-production','quality-check','ready-for-dispatch')
       AND NOT EXISTS (SELECT 1 FROM public.dispatch_items di JOIN public.dispatches d ON d.id=di.dispatch_id
                       WHERE di.case_id=OLD.id AND d.status IN ('preparing','dispatched','in-transit','delivery-failed')) THEN
      RETURN NEW;
    END IF;
  END IF;$new$;
  IF position(v_new IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN
      RAISE EXCEPTION 'Could not locate the case-only Reception tray guard';
    END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;
END;
$nest_case_tray_guard$;

COMMIT;
