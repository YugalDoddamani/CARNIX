-- Technicians must send completed work to QC rather than marking it dispatch-ready.
DO $technician_qc_guard$
DECLARE
  v_definition text;
  v_old text;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := ' OR (OLD.status=''in-production'' AND NEW.status=''ready-for-dispatch'')';
  IF position(v_old IN v_definition)>0 THEN
    EXECUTE replace(v_definition,v_old,'');
  ELSIF position('OLD.status=''in-production'' AND NEW.status=''ready-for-dispatch''' IN v_definition)>0 THEN
    RAISE EXCEPTION 'Unexpected Technician dispatch-readiness guard format';
  END IF;
END;
$technician_qc_guard$;
