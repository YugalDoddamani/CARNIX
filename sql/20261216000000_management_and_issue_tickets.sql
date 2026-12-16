-- Add a non-admin Management role and a private issue-ticket center.
BEGIN;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin','management','tech','reception','dispatcher'));

CREATE OR REPLACE FUNCTION public.can_manage_operations()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid() AND role IN ('admin','management')
  );
$function$;
REVOKE ALL ON FUNCTION public.can_manage_operations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_operations() TO authenticated;

-- Operational/financial access for Management. Keep users, settings, price list,
-- import/export, and other Control Panel functions admin-only.
DROP POLICY IF EXISTS expenses_admin ON public.expenses;
DROP POLICY IF EXISTS "expenses admin" ON public.expenses;
CREATE POLICY expenses_management_all ON public.expenses
  FOR ALL TO authenticated USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());

DROP POLICY IF EXISTS inventory_admin_write ON public.inventory;
DROP POLICY IF EXISTS "inventory admin write" ON public.inventory;
CREATE POLICY inventory_management_write ON public.inventory
  FOR ALL TO authenticated USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());

DROP POLICY IF EXISTS invoices_admin ON public.invoices;
DROP POLICY IF EXISTS "invoices admin" ON public.invoices;
CREATE POLICY invoices_management_all ON public.invoices
  FOR ALL TO authenticated USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());

DROP POLICY IF EXISTS invoice_items_admin ON public.invoice_items;
DROP POLICY IF EXISTS "invoice_items admin" ON public.invoice_items;
CREATE POLICY invoice_items_management_all ON public.invoice_items
  FOR ALL TO authenticated USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());

DROP POLICY IF EXISTS activity_audit_log_admin_read ON public.activity_audit_log;
CREATE POLICY activity_audit_log_admin_read ON public.activity_audit_log
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS inventory_movements_admin_read ON public.inventory_movements;
CREATE POLICY inventory_movements_management_read ON public.inventory_movements
  FOR SELECT TO authenticated USING (public.can_manage_operations());

DROP POLICY IF EXISTS production_tasks_admin_delete ON public.production_tasks;
CREATE POLICY production_tasks_management_delete ON public.production_tasks
  FOR DELETE TO authenticated USING (public.can_manage_operations());

DROP POLICY IF EXISTS "cases delete" ON public.cases;
CREATE POLICY cases_management_delete ON public.cases
  FOR DELETE TO authenticated USING (public.can_manage_operations());

-- Make the operational role explicit for existing, permission-checked RPCs.
-- The database already has hardened implementations of these functions; change
-- only their role predicate while keeping their transactional logic untouched.
DO $permissions$
DECLARE
  v_definition text;
  v_oid oid;
  v_name text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef('public.reject_reception_workflow_mutation()'::regprocedure);
  v_old := 'IF v_role=''admin'' THEN';
  v_new := 'IF v_role IN (''admin'',''management'') THEN';
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find role guard in reception workflow function'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);

  FOREACH v_name IN ARRAY ARRAY['register_dispatch_tray','create_tray_dispatch'] LOOP
    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=v_name ORDER BY p.oid LIMIT 1;
    IF v_oid IS NULL THEN RAISE EXCEPTION 'Required dispatch RPC % is missing',v_name; END IF;
    v_definition := pg_get_functiondef(v_oid);
    v_old := 'NOT IN (''admin'',''reception'',''dispatcher'')';
    v_new := 'NOT IN (''admin'',''management'',''reception'',''dispatcher'')';
    IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find role guard in %',v_name; END IF;
    EXECUTE replace(v_definition,v_old,v_new);
  END LOOP;

  -- Permit Managers to use the same safe stock-receipt/expense workflows as Admin.
  FOREACH v_name IN ARRAY ARRAY[
    'record_material_purchase','adjust_inventory_stock','protect_inventory_receipt_expense',
    'record_material_purchase_with_details','update_material_purchase_expense','delete_material_purchase_expense'
  ] LOOP
    SELECT p.oid INTO v_oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=v_name ORDER BY p.oid LIMIT 1;
    IF v_oid IS NULL THEN RAISE EXCEPTION 'Required finance/inventory routine % is missing',v_name; END IF;
    v_definition := pg_get_functiondef(v_oid);
    v_definition := replace(v_definition,'role = ''admin''','role IN (''admin'',''management'')');
    v_definition := replace(v_definition,'role=''admin''','role IN (''admin'',''management'')');
    v_definition := replace(v_definition,'Administrator access is required','Management access is required');
    EXECUTE v_definition;
  END LOOP;

  -- Managers may create doctor records as part of their case-management remit.
  v_definition := pg_get_functiondef('public.create_doctor(text,text)'::regprocedure);
  v_old := 'NOT IN (''admin'', ''reception'')';
  v_new := 'NOT IN (''admin'', ''management'', ''reception'')';
  IF position(v_old IN v_definition)=0 THEN RAISE EXCEPTION 'Could not find role guard in create_doctor'; END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END;
$permissions$;

CREATE TABLE public.issue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  ticket_code text GENERATED ALWAYS AS ('TKT-' || lpad(ticket_number::text, 6, '0')) STORED UNIQUE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 4000),
  category text NOT NULL CHECK (category IN ('stock','case','equipment','application','other')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in-progress','resolved','closed')),
  resolution_note text NULL CHECK (resolution_note IS NULL OR length(resolution_note) <= 4000),
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  creator_name text NOT NULL,
  creator_role text NOT NULL,
  related_case_id uuid NULL REFERENCES public.cases(id) ON DELETE SET NULL,
  related_inventory_id uuid NULL REFERENCES public.inventory(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz NULL,
  CHECK (related_case_id IS NULL OR related_inventory_id IS NULL)
);
CREATE INDEX issue_tickets_status_updated_idx ON public.issue_tickets(status,updated_at DESC);
CREATE INDEX issue_tickets_creator_updated_idx ON public.issue_tickets(created_by,updated_at DESC);

CREATE TABLE public.issue_ticket_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.issue_tickets(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  author_name text NOT NULL,
  author_role text NOT NULL,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issue_ticket_comments_ticket_time_idx ON public.issue_ticket_comments(ticket_id,created_at);

ALTER TABLE public.issue_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_ticket_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.issue_tickets, public.issue_ticket_comments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.issue_tickets, public.issue_ticket_comments TO authenticated;
GRANT UPDATE(status,resolution_note) ON TABLE public.issue_tickets TO authenticated;

CREATE POLICY issue_tickets_owner_or_management_read ON public.issue_tickets
  FOR SELECT TO authenticated
  USING (created_by=auth.uid() OR public.can_manage_operations());
CREATE POLICY issue_tickets_management_update ON public.issue_tickets
  FOR UPDATE TO authenticated
  USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());
CREATE POLICY issue_ticket_comments_visible_ticket_read ON public.issue_ticket_comments
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.issue_tickets t
    WHERE t.id=issue_ticket_comments.ticket_id
      AND (t.created_by=auth.uid() OR public.can_manage_operations())
  ));

CREATE OR REPLACE FUNCTION public.create_issue_ticket(
  p_title text,p_description text,p_category text,p_priority text DEFAULT 'normal',
  p_related_case_id uuid DEFAULT NULL,p_related_inventory_id uuid DEFAULT NULL
) RETURNS TABLE(id uuid,ticket_code text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_user_id uuid:=auth.uid(); v_name text; v_role text; v_ticket_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Sign in to raise an issue'; END IF;
  SELECT name,role INTO v_name,v_role FROM public.users WHERE users.id=v_user_id;
  IF v_role IS NULL THEN RAISE EXCEPTION 'A lab user profile is required'; END IF;
  IF length(btrim(coalesce(p_title,''))) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Title must be 1 to 160 characters'; END IF;
  IF length(btrim(coalesce(p_description,''))) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Description must be 1 to 4000 characters'; END IF;
  IF p_category NOT IN ('stock','case','equipment','application','other') THEN RAISE EXCEPTION 'Choose a valid issue category'; END IF;
  IF coalesce(p_priority,'normal') NOT IN ('low','normal','high') THEN RAISE EXCEPTION 'Choose a valid priority'; END IF;
  IF p_related_case_id IS NOT NULL AND p_related_inventory_id IS NOT NULL THEN RAISE EXCEPTION 'Link a ticket to a case or an inventory item, not both'; END IF;
  INSERT INTO public.issue_tickets(title,description,category,priority,created_by,creator_name,creator_role,related_case_id,related_inventory_id)
  VALUES (btrim(p_title),btrim(p_description),p_category,coalesce(p_priority,'normal'),v_user_id,coalesce(v_name,'Lab user'),v_role,p_related_case_id,p_related_inventory_id)
  RETURNING issue_tickets.id INTO v_ticket_id;
  RETURN QUERY SELECT t.id,t.ticket_code FROM public.issue_tickets t WHERE t.id=v_ticket_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_issue_ticket(text,text,text,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_issue_ticket(text,text,text,text,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_issue_ticket_comment(p_ticket_id uuid,p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, auth AS $function$
DECLARE v_user_id uuid:=auth.uid(); v_owner uuid; v_status text; v_name text; v_role text; v_comment_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Sign in to reply'; END IF;
  IF length(btrim(coalesce(p_body,''))) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Reply must be 1 to 4000 characters'; END IF;
  SELECT created_by,status INTO v_owner,v_status FROM public.issue_tickets WHERE issue_tickets.id=p_ticket_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket not found'; END IF;
  IF v_status='closed' THEN RAISE EXCEPTION 'This ticket is closed'; END IF;
  IF v_owner<>v_user_id AND NOT public.can_manage_operations() THEN RAISE EXCEPTION 'You can only reply to your own tickets'; END IF;
  SELECT name,role INTO v_name,v_role FROM public.users WHERE users.id=v_user_id;
  INSERT INTO public.issue_ticket_comments(ticket_id,author_id,author_name,author_role,body)
  VALUES (p_ticket_id,v_user_id,coalesce(v_name,'Lab user'),v_role,btrim(p_body))
  RETURNING id INTO v_comment_id;
  UPDATE public.issue_tickets SET updated_at=now() WHERE issue_tickets.id=p_ticket_id;
  RETURN v_comment_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.add_issue_ticket_comment(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.add_issue_ticket_comment(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.touch_issue_ticket()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
  IF NEW.status IN ('resolved','closed') AND nullif(btrim(NEW.resolution_note),'') IS NULL THEN
    RAISE EXCEPTION 'Add a resolution note before resolving or closing this ticket';
  END IF;
  NEW.updated_at:=now();
  IF NEW.status IN ('resolved','closed') THEN NEW.resolved_at:=coalesce(NEW.resolved_at,now());
  ELSE NEW.resolved_at:=NULL; END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER issue_tickets_touch_updated_at BEFORE UPDATE ON public.issue_tickets
  FOR EACH ROW EXECUTE FUNCTION public.touch_issue_ticket();

COMMIT;
