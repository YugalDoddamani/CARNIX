-- Track the departure and arrival times for each agent's delivery run.
BEGIN;

ALTER TABLE public.delivery_runs
  ADD COLUMN IF NOT EXISTS departed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS arrived_at timestamptz NULL;

ALTER TABLE public.delivery_runs
  DROP CONSTRAINT IF EXISTS delivery_runs_arrived_after_departure;
ALTER TABLE public.delivery_runs
  ADD CONSTRAINT delivery_runs_arrived_after_departure
  CHECK (arrived_at IS NULL OR (departed_at IS NOT NULL AND arrived_at >= departed_at));

CREATE OR REPLACE FUNCTION public.set_delivery_run_timestamps(
  p_run_id uuid,
  p_departed_at timestamptz,
  p_arrived_at timestamptz
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public,auth
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_delivery() THEN
    RAISE EXCEPTION 'Delivery planning access is required';
  END IF;
  IF p_run_id IS NULL THEN
    RAISE EXCEPTION 'Choose a delivery route';
  END IF;
  IF p_arrived_at IS NOT NULL AND (p_departed_at IS NULL OR p_arrived_at < p_departed_at) THEN
    RAISE EXCEPTION 'Arrival time must be at or after departure time';
  END IF;

  UPDATE public.delivery_runs
  SET departed_at=p_departed_at, arrived_at=p_arrived_at, updated_at=now()
  WHERE id=p_run_id AND status<>'cancelled';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This delivery route is unavailable';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_delivery_run_timestamps(uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_delivery_run_timestamps(uuid,timestamptz,timestamptz) TO authenticated;

COMMIT;
