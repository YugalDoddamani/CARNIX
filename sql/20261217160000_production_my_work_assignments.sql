-- Add scoped technician assignment and task updates for the Production My Work view.
-- Existing case, task, QC, dispatch and audit records are preserved.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_production_technicians()
RETURNS TABLE(id uuid, name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Production management access is required';
  END IF;
  RETURN QUERY
    SELECT u.id, u.name
    FROM public.users u
    WHERE u.role='tech'
    ORDER BY lower(u.name), u.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_production_technicians() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_production_technicians() TO authenticated;

-- Assign all unfinished production tasks for one case atomically. If no open
-- task exists, create a new, auditable Production work task for corrections or
-- cases that have not previously used task-level tracking.
CREATE OR REPLACE FUNCTION public.assign_production_case(p_case_id uuid,p_technician_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case_status text;
  v_position integer;
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Production management access is required';
  END IF;

  SELECT status INTO v_case_status
  FROM public.cases
  WHERE id=p_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
  IF v_case_status NOT IN ('received','in-production','returned') THEN
    RAISE EXCEPTION 'A technician can only be assigned while production work is open';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_technician_id AND role='tech') THEN
    RAISE EXCEPTION 'Choose a technician';
  END IF;

  UPDATE public.production_tasks
  SET assigned_to=p_technician_id
  WHERE case_id=p_case_id AND status<>'completed';
  GET DIAGNOSTICS v_updated=ROW_COUNT;

  IF v_updated=0 THEN
    SELECT coalesce(max(position),-1)+1 INTO v_position
    FROM public.production_tasks WHERE case_id=p_case_id;
    INSERT INTO public.production_tasks(case_id,title,position,status,assigned_to,created_by)
    VALUES(p_case_id,'Production work',v_position,'pending',p_technician_id,auth.uid());
    v_updated:=1;
  END IF;

  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_production_case(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_production_case(uuid,uuid) TO authenticated;

-- Preserve the current role guards but permit a technician to change only
-- status/reason on their own assigned task. The existing task guard validates
-- allowed transitions and manages timestamps; existing audit triggers record it.
DO $task_permission$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := $old$ELSIF TG_TABLE_NAME IN ('production_tasks','qc_reviews') THEN
    RAISE EXCEPTION 'Production is tracked by case status; only Admin can edit legacy task or QC records';$old$;
  v_new := $new$ELSIF TG_TABLE_NAME='production_tasks' THEN
    IF TG_OP='UPDATE' AND v_role='tech' AND OLD.assigned_to=auth.uid()
       AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to
       AND (to_jsonb(NEW)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at')
           IS NOT DISTINCT FROM
           (to_jsonb(OLD)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Technicians may update only the progress of tasks assigned to them';
  ELSIF TG_TABLE_NAME='qc_reviews' THEN
    RAISE EXCEPTION 'Production is tracked by case status; only Admin can edit legacy QC records';$new$;
  IF position('Technicians may update only the progress of tasks assigned to them' IN v_definition)=0 THEN
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find the existing production task role guard'; END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END IF;
END;
$task_permission$;


COMMIT;
