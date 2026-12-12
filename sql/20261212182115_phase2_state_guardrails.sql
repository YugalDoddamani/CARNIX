-- Enforce task and per-case delivery-item state transitions at the database layer.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_production_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'Production tasks must start as pending';
    END IF;
    IF auth.uid() IS NOT NULL THEN NEW.created_by := auth.uid(); END IF;
    NEW.started_at := NULL;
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
CREATE TRIGGER production_tasks_guard
  BEFORE INSERT OR UPDATE ON public.production_tasks
  FOR EACH ROW EXECUTE FUNCTION public.guard_production_task();

CREATE OR REPLACE FUNCTION public.guard_dispatch_item_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.case_id IS DISTINCT FROM OLD.case_id
       OR NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'A dispatch item cannot be moved to another case or run';
    END IF;
    IF OLD.outcome IS DISTINCT FROM NEW.outcome
       AND NOT (
         (OLD.outcome = 'planned' AND NEW.outcome IN ('handed-over', 'delivered', 'delivery-failed', 'returned')) OR
         (OLD.outcome = 'handed-over' AND NEW.outcome IN ('delivered', 'delivery-failed', 'returned')) OR
         (OLD.outcome = 'delivery-failed' AND NEW.outcome = 'returned')
       ) THEN
      RAISE EXCEPTION 'Invalid dispatch item outcome transition: % to %', OLD.outcome, NEW.outcome;
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dispatch_items_guard_update
  BEFORE UPDATE ON public.dispatch_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_dispatch_item_update();

COMMIT;
