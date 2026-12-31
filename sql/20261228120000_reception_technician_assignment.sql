-- Reception coordinates case intake and may assign open production work to a
-- technician. Technician progress remains private and independently guarded.
BEGIN;

CREATE OR REPLACE FUNCTION public.list_production_technicians()
RETURNS TABLE(id uuid, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  IF auth.uid() IS NULL OR coalesce(v_role,'') NOT IN ('admin','management','reception') THEN
    RAISE EXCEPTION 'Production assignment access is required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT u.id, u.name FROM public.users u
    WHERE u.role = 'tech' ORDER BY lower(u.name), u.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_production_technicians() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_production_technicians() TO authenticated;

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
  IF v_case_status NOT IN ('received','in-production','returned') THEN
    RAISE EXCEPTION 'A technician can only be assigned while production work is open';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_technician_id AND role = 'tech') THEN
    RAISE EXCEPTION 'Choose a technician';
  END IF;

  PERFORM set_config('carnix.production_assignment','on',true);
  UPDATE public.production_tasks SET assigned_to = p_technician_id
  WHERE case_id = p_case_id AND status <> 'completed';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    SELECT coalesce(max(position),-1)+1 INTO v_position
    FROM public.production_tasks WHERE case_id = p_case_id;
    INSERT INTO public.production_tasks(case_id,title,position,status,assigned_to,created_by)
    VALUES(p_case_id,'Production work',v_position,'pending',p_technician_id,auth.uid());
    v_updated := 1;
  END IF;
  PERFORM set_config('carnix.production_assignment','off',true);
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.assign_production_case(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_production_case(uuid,uuid) TO authenticated;

-- The GUC is set only inside the authenticated, role-checked assignment RPC.
-- Reception can update assignment ownership or create a pending assigned task;
-- all unrelated fields continue through the original technician/admin guard.
DO $task_assignment_guard$
DECLARE
  v_definition text;
  v_old text := '  ELSIF TG_TABLE_NAME=''production_tasks'' THEN';
  v_new text := $insert$
  ELSIF TG_TABLE_NAME='production_tasks' THEN
    IF current_setting('carnix.production_assignment', true) = 'on'
       AND v_role = 'reception' AND EXISTS (
         SELECT 1 FROM public.users technician WHERE technician.id = NEW.assigned_to AND technician.role = 'tech'
       ) THEN
      IF TG_OP = 'UPDATE'
         AND (to_jsonb(NEW)-'assigned_to'-'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'assigned_to'-'updated_at') THEN
        RETURN NEW;
      ELSIF TG_OP = 'INSERT' AND NEW.status = 'pending' AND NEW.created_by = auth.uid() THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'Reception may change only technician assignment';
    END IF;
    IF TG_OP='UPDATE' AND v_role='tech' AND OLD.assigned_to=auth.uid()
       AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to
       AND (to_jsonb(NEW)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at')
           IS NOT DISTINCT FROM
           (to_jsonb(OLD)-'status'-'blocked_reason'-'started_at'-'completed_at'-'updated_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Technicians may update only the progress of tasks assigned to them';$insert$;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find production task permission guard';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$task_assignment_guard$;

COMMIT;
