-- Assignment starts production in one transaction. Permit that trusted RPC to
-- insert a task directly into in-progress, while all other task inserts remain
-- pending-only. Let the task guard assign started_at rather than setting it from
-- the RPC, because task timestamps are database-maintained.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_production_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_assignment_actor boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.users AS actor
        JOIN public.users AS technician ON technician.id = NEW.assigned_to
        WHERE actor.id = auth.uid()
          AND actor.role IN ('admin', 'management', 'reception')
          AND technician.role = 'tech'
      ) AND current_setting('carnix.production_assignment', true) = 'on'
      INTO v_assignment_actor;

      IF NEW.status <> 'in-progress' OR NOT coalesce(v_assignment_actor, false) THEN
        RAISE EXCEPTION 'Production tasks must start as pending';
      END IF;
    END IF;

    IF auth.uid() IS NOT NULL THEN NEW.created_by := auth.uid(); END IF;
    IF NEW.status = 'in-progress' THEN
      NEW.started_at := coalesce(NEW.started_at, now());
    ELSE
      NEW.started_at := NULL;
    END IF;
    NEW.completed_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.case_id IS DISTINCT FROM OLD.case_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Task case and creator history cannot be rewritten';
  END IF;

  IF NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
    RAISE EXCEPTION 'Task timestamps are maintained by the database';
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('in-progress', 'blocked')) OR
      (OLD.status = 'in-progress' AND NEW.status IN ('blocked', 'completed')) OR
      (OLD.status = 'blocked' AND NEW.status IN ('pending', 'in-progress', 'completed'))
    ) THEN
      RAISE EXCEPTION 'Invalid production task transition: % to %', OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'in-progress' THEN
      NEW.started_at := coalesce(OLD.started_at, now());
      NEW.completed_at := NULL;
    ELSIF NEW.status = 'completed' THEN
      NEW.completed_at := now();
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_production_case(p_case_id uuid, p_technician_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_role text;
  v_case_status text;
  v_position integer;
  v_updated integer;
BEGIN
  SELECT u.role INTO v_role
  FROM public.users AS u
  WHERE u.id = auth.uid();

  IF auth.uid() IS NULL OR coalesce(v_role, '') NOT IN ('admin', 'management', 'reception') THEN
    RAISE EXCEPTION 'Production assignment access is required' USING ERRCODE = '42501';
  END IF;

  SELECT c.status INTO v_case_status
  FROM public.cases AS c
  WHERE c.id = p_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;
  IF v_case_status NOT IN ('in-queue', 'received', 'in-production', 'returned') THEN
    RAISE EXCEPTION 'A technician can only be assigned while production work is open';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users AS technician
    WHERE technician.id = p_technician_id AND technician.role = 'tech'
  ) THEN
    RAISE EXCEPTION 'Choose a technician';
  END IF;

  PERFORM set_config('carnix.production_assignment', 'on', true);
  UPDATE public.production_tasks AS task
  SET assigned_to = p_technician_id,
      status = CASE WHEN task.status = 'blocked' THEN 'blocked' ELSE 'in-progress' END
  WHERE task.case_id = p_case_id AND task.status <> 'completed';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    SELECT coalesce(max(task.position), -1) + 1 INTO v_position
    FROM public.production_tasks AS task
    WHERE task.case_id = p_case_id;

    INSERT INTO public.production_tasks(case_id, title, position, status, assigned_to, created_by)
    VALUES (p_case_id, 'Production work', v_position, 'in-progress', p_technician_id, auth.uid());
    v_updated := 1;
  END IF;

  IF v_case_status <> 'in-production' THEN
    UPDATE public.cases AS c SET status = 'in-production' WHERE c.id = p_case_id;
  END IF;

  PERFORM set_config('carnix.production_assignment', 'off', true);
  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_production_case(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_production_case(uuid, uuid) TO authenticated;

COMMIT;
