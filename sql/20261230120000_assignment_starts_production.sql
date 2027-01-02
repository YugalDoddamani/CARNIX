-- Assigning work is the start event: reception, management, or admin assigns a
-- registered technician and the case/task enter production in the same RPC.
BEGIN;

DO $assignment_case_start_guard$
DECLARE
  v_definition text;
  v_old text := '  IF TG_TABLE_NAME=''cases'' THEN';
  v_new text := $insert$
  IF current_setting('carnix.production_assignment', true) = 'on'
     AND v_role = 'reception' AND TG_TABLE_NAME = 'cases' AND TG_OP = 'UPDATE'
     AND OLD.status IN ('in-queue','received','in-production','returned')
     AND NEW.status = 'in-production'
     AND (to_jsonb(NEW)-'status'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'status'-'updated_at') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='cases' THEN$insert$;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find the case workflow permission guard';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$assignment_case_start_guard$;

DO $task_assignment_start_guard$
DECLARE
  v_definition text;
  v_old text := $old$(to_jsonb(NEW)-'assigned_to'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'assigned_to'-'updated_at')$old$;
  v_new text := $new$(to_jsonb(NEW)-'assigned_to'-'status'-'started_at'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'assigned_to'-'status'-'started_at'-'updated_at')$new$;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  IF position(v_new IN v_definition) = 0 THEN
    IF position(v_old IN v_definition) = 0 THEN
      RAISE EXCEPTION 'Could not find the production task assignment permission guard';
    END IF;
    v_definition := replace(v_definition, v_old, v_new);
  END IF;
  v_old := 'AND v_role = ''reception'' AND EXISTS (';
  v_new := 'AND v_role IN (''reception'',''management'') AND EXISTS (';
  IF position(v_old IN v_definition) > 0 THEN
    v_definition := replace(v_definition, v_old, v_new);
  END IF;
  v_old := 'NEW.status = ''pending'' AND NEW.created_by = auth.uid()';
  v_new := 'NEW.status = ''in-progress'' AND NEW.created_by = auth.uid()';
  IF position(v_old IN v_definition) > 0 THEN
    v_definition := replace(v_definition, v_old, v_new);
  END IF;
  EXECUTE v_definition;
END;
$task_assignment_start_guard$;

CREATE OR REPLACE FUNCTION public.require_technician_assignment_to_start()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF OLD.status IN ('in-queue','received') AND NEW.status = 'in-production'
     AND current_setting('carnix.production_assignment', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Assign a registered technician to start production';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.require_technician_assignment_to_start() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cases_require_technician_assignment_to_start ON public.cases;
CREATE TRIGGER cases_require_technician_assignment_to_start
  BEFORE UPDATE OF status ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.require_technician_assignment_to_start();

CREATE OR REPLACE FUNCTION public.assign_production_case(p_case_id uuid,p_technician_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_case_status text;
  v_position integer;
  v_updated integer;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF auth.uid() IS NULL OR coalesce(v_role,'') NOT IN ('admin','management','reception') THEN
    RAISE EXCEPTION 'Production assignment access is required' USING ERRCODE = '42501';
  END IF;
  SELECT status INTO v_case_status FROM public.cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
  IF v_case_status NOT IN ('in-queue','received','in-production','returned') THEN
    RAISE EXCEPTION 'A technician can only be assigned while production work is open';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_technician_id AND role = 'tech') THEN
    RAISE EXCEPTION 'Choose a technician';
  END IF;

  PERFORM set_config('carnix.production_assignment','on',true);
  UPDATE public.production_tasks
  SET assigned_to = p_technician_id,
      status = CASE WHEN status = 'blocked' THEN 'blocked' ELSE 'in-progress' END,
      started_at = coalesce(started_at, now())
  WHERE case_id = p_case_id AND status <> 'completed';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    SELECT coalesce(max(position),-1)+1 INTO v_position
    FROM public.production_tasks WHERE case_id = p_case_id;
    INSERT INTO public.production_tasks(case_id,title,position,status,assigned_to,started_at,created_by)
    VALUES(p_case_id,'Production work',v_position,'in-progress',p_technician_id,now(),auth.uid());
    v_updated := 1;
  END IF;

  IF v_case_status <> 'in-production' THEN
    UPDATE public.cases SET status = 'in-production' WHERE id = p_case_id;
  END IF;
  PERFORM set_config('carnix.production_assignment','off',true);
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_production_case(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_production_case(uuid,uuid) TO authenticated;

COMMIT;
