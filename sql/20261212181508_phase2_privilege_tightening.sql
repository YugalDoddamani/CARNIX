-- Remove inherited broad table grants from the Phase 2 tables.
-- RLS still controls row access; these grants also enforce least privilege.
BEGIN;

REVOKE ALL ON TABLE public.case_events, public.production_tasks, public.qc_reviews,
  public.dispatches, public.dispatch_items FROM authenticated;

GRANT SELECT ON TABLE public.case_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.production_tasks TO authenticated;
GRANT SELECT, INSERT ON TABLE public.qc_reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dispatches TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dispatch_items TO authenticated;

COMMIT;
