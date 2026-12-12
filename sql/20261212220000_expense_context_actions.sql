-- Add safe deletion for receipt-linked expenses. Deletion reverses only the stock
-- quantity contributed by that receipt, and keeps both the inventory item and ledger.
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_inventory_receipt_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1 FROM public.inventory_movements WHERE source_expense_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'A stock receipt must be reversed through the inventory receipt workflow before deletion';
    END IF;
    IF current_setting('carnix.inventory_receipt_delete', true) = 'on'
       AND (auth.uid() IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
       )) THEN
      RAISE EXCEPTION 'Administrator access is required';
    END IF;
    RETURN OLD;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inventory_movements WHERE source_expense_id = OLD.id
  ) THEN
    IF current_setting('carnix.inventory_receipt_edit', true) = 'on' THEN
      IF NEW.category NOT IN ('Consumables', 'Materials') OR NEW.is_asset IS DISTINCT FROM false OR NEW.amount <= 0 THEN
        RAISE EXCEPTION 'A linked stock receipt must remain a positive consumables/materials expense';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.inventory_movements
        WHERE source_expense_id = OLD.id
          AND movement_type = 'purchase'
          AND unit_cost IS NOT DISTINCT FROM round(NEW.amount / quantity_change, 4)
      ) THEN
        RAISE EXCEPTION 'The receipt cost must match the updated expense amount';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'A stock receipt expense must be edited through the inventory receipt workflow';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_material_purchase_expense(
  p_expense_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_inventory_id uuid;
  v_quantity numeric;
  v_unit_cost numeric;
  v_on_hand numeric;
  v_item_name text;
  v_unit text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN RAISE EXCEPTION 'Administrator access is required'; END IF;
  IF p_expense_id IS NULL THEN RAISE EXCEPTION 'Expense id is required'; END IF;
  PERFORM 1 FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense not found'; END IF;

  SELECT inventory_id, quantity_change, unit_cost
  INTO v_inventory_id, v_quantity, v_unit_cost
  FROM public.inventory_movements
  WHERE source_expense_id = p_expense_id AND movement_type = 'purchase'
  FOR UPDATE;
  IF NOT FOUND OR v_quantity IS NULL OR v_quantity <= 0 THEN
    RAISE EXCEPTION 'This expense is not linked to a valid inventory purchase';
  END IF;

  SELECT quantity, name, unit INTO v_on_hand, v_item_name, v_unit
  FROM public.inventory WHERE id = v_inventory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The linked inventory item was not found'; END IF;
  IF v_on_hand < v_quantity THEN
    RAISE EXCEPTION 'Cannot delete this receipt: only % % remain, but the receipt added %. Restore stock or adjust inventory first.', v_on_hand, coalesce(v_unit, 'units'), v_quantity;
  END IF;

  -- Detach (do not erase) the original receipt event so the expense can be deleted
  -- while the immutable purchase/reversal history remains in the inventory ledger.
  UPDATE public.inventory_movements
  SET source_expense_id = NULL,
      note = coalesce(note || ' · ', '') || format('Expense %s deleted and receipt reversed', p_expense_id)
  WHERE source_expense_id = p_expense_id AND movement_type = 'purchase';

  INSERT INTO public.inventory_movements(
    inventory_id, movement_type, quantity_change, unit_cost, note, recorded_by
  ) VALUES (
    v_inventory_id, 'return', -v_quantity, v_unit_cost,
    format('Receipt reversed after expense %s was deleted', p_expense_id), auth.uid()
  );

  PERFORM set_config('carnix.inventory_ledger_skip', 'on', true);
  UPDATE public.inventory SET quantity = quantity - v_quantity, updated_at = now()
  WHERE id = v_inventory_id;
  PERFORM set_config('carnix.inventory_ledger_skip', 'off', true);

  PERFORM set_config('carnix.inventory_receipt_delete', 'on', true);
  DELETE FROM public.expenses WHERE id = p_expense_id;
  PERFORM set_config('carnix.inventory_receipt_delete', 'off', true);

  RETURN jsonb_build_object(
    'expense_id', p_expense_id,
    'inventory_id', v_inventory_id,
    'item_name', v_item_name,
    'quantity_reversed', v_quantity,
    'quantity_remaining', v_on_hand - v_quantity
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_material_purchase_expense(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_material_purchase_expense(uuid) TO authenticated;

COMMIT;
