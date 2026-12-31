-- Enforce the agreed Management boundary at the database layer:
-- invoice/billing remains available, while expenses, P&L reports, and price-list
-- records are Admin-only. UI route gates are defense in depth, not authority.
BEGIN;

-- Remove the broad Management expense policy introduced with the role.
DROP POLICY IF EXISTS expenses_management_all ON public.expenses;
DROP POLICY IF EXISTS expenses_management_select ON public.expenses;
DROP POLICY IF EXISTS expenses_admin_all ON public.expenses;
DROP POLICY IF EXISTS expenses_admin ON public.expenses;
DROP POLICY IF EXISTS "expenses admin" ON public.expenses;
CREATE POLICY expenses_admin_all ON public.expenses
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Existing policies granted the price list to every authenticated non-tech user.
-- Replace all known read policies so Management cannot query pricing directly.
DROP POLICY IF EXISTS price_list_non_tech_read ON public.price_list;
DROP POLICY IF EXISTS "price_list read" ON public.price_list;
DROP POLICY IF EXISTS price_list_management_boundary_read ON public.price_list;
CREATE POLICY price_list_management_boundary_read ON public.price_list
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
        AND u.role <> 'management'
    )
  );

-- Several material-purchase routines were widened for Management in the initial
-- role migration. Those routines create or mutate expense rows; restore their
-- Admin-only guards while leaving unrelated inventory/case operations intact.
DO $boundary$
DECLARE
  v_name text;
  v_oid oid;
  v_definition text;
  v_before text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'record_material_purchase',
    'record_material_purchase_with_details',
    'adjust_inventory_stock',
    'protect_inventory_receipt_expense',
    'update_material_purchase_expense',
    'delete_material_purchase_expense'
  ] LOOP
    SELECT p.oid INTO v_oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_name
    ORDER BY p.oid LIMIT 1;

    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Required expense/inventory routine % is missing', v_name;
    END IF;

    v_definition := pg_get_functiondef(v_oid);
    v_before := v_definition;
    v_definition := replace(v_definition, 'role IN (''admin'',''management'')', 'role = ''admin''');
    v_definition := replace(v_definition, 'role IN (''admin'', ''management'')', 'role = ''admin''');
    v_definition := replace(v_definition, 'Management access is required', 'Administrator access is required');
    IF v_definition IS DISTINCT FROM v_before THEN
      EXECUTE v_definition;
    END IF;
  END LOOP;
END;
$boundary$;

COMMIT;
