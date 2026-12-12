-- Allow admins to edit the expense details of a stock receipt without breaking
-- the inventory ledger. Receipt quantity/item stay fixed; amount updates unit cost.
BEGIN;

CREATE OR REPLACE FUNCTION public.protect_inventory_receipt_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.inventory_movements WHERE source_expense_id = OLD.id
  ) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'A stock receipt expense cannot be deleted; correct stock with an adjustment instead';
    END IF;

    IF current_setting('carnix.inventory_receipt_edit', true) = 'on' THEN
      IF NEW.category NOT IN ('Consumables', 'Materials') OR NEW.is_asset IS DISTINCT FROM false OR NEW.amount <= 0 THEN
        RAISE EXCEPTION 'A linked stock receipt must remain a positive consumables/materials expense';
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM public.inventory_movements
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
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_material_purchase_expense(
  p_expense_id uuid,
  p_expense jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_date date;
  v_category text;
  v_amount numeric;
  v_quantity numeric;
  v_unit_cost numeric(12,4);
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN RAISE EXCEPTION 'Administrator access is required'; END IF;
  IF p_expense_id IS NULL OR p_expense IS NULL OR jsonb_typeof(p_expense) <> 'object' THEN
    RAISE EXCEPTION 'Expense details are required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_expense) AS k(field_name)
    WHERE field_name NOT IN ('date','category','vendor','description','amount','payment_type','status','notes')
  ) THEN RAISE EXCEPTION 'Expense contains an unsupported field'; END IF;

  IF nullif(p_expense ->> 'date', '') IS NULL THEN RAISE EXCEPTION 'Expense date is required'; END IF;
  v_date := (p_expense ->> 'date')::date;
  v_category := p_expense ->> 'category';
  IF v_category NOT IN ('Consumables', 'Materials') THEN
    RAISE EXCEPTION 'A linked stock receipt must remain a consumables/materials expense';
  END IF;
  v_amount := nullif(p_expense ->> 'amount', '')::numeric;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount >= 100000000 OR v_amount <> round(v_amount, 2) THEN
    RAISE EXCEPTION 'Expense amount must be positive and fit within two decimal places';
  END IF;
  IF p_expense ? 'payment_type' AND nullif(p_expense ->> 'payment_type', '') IS NOT NULL
     AND p_expense ->> 'payment_type' NOT IN ('One time', 'EMI') THEN
    RAISE EXCEPTION 'Choose a supported payment type';
  END IF;
  IF p_expense ? 'status' AND nullif(p_expense ->> 'status', '') NOT IN ('Paid', 'Pending') THEN
    RAISE EXCEPTION 'Choose a supported expense status';
  END IF;

  PERFORM 1 FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense not found'; END IF;
  SELECT quantity_change INTO v_quantity
  FROM public.inventory_movements
  WHERE source_expense_id = p_expense_id AND movement_type = 'purchase'
  FOR UPDATE;
  IF NOT FOUND OR v_quantity IS NULL OR v_quantity <= 0 THEN
    RAISE EXCEPTION 'This expense is not linked to a valid inventory purchase';
  END IF;

  IF round(v_amount / v_quantity, 4) >= 100000000 THEN
    RAISE EXCEPTION 'Unit cost is too large to record';
  END IF;
  v_unit_cost := round(v_amount / v_quantity, 4);
  UPDATE public.inventory_movements
  SET unit_cost = v_unit_cost
  WHERE source_expense_id = p_expense_id AND movement_type = 'purchase';

  PERFORM set_config('carnix.inventory_receipt_edit', 'on', true);
  UPDATE public.expenses
  SET date = v_date,
      category = v_category,
      vendor = CASE WHEN p_expense ? 'vendor' THEN nullif(btrim(p_expense ->> 'vendor'), '') ELSE vendor END,
      description = CASE WHEN p_expense ? 'description' THEN nullif(btrim(p_expense ->> 'description'), '') ELSE description END,
      amount = v_amount,
      payment_type = CASE WHEN p_expense ? 'payment_type' THEN nullif(p_expense ->> 'payment_type', '') ELSE payment_type END,
      status = CASE WHEN p_expense ? 'status' THEN p_expense ->> 'status' ELSE status END,
      notes = CASE WHEN p_expense ? 'notes' THEN nullif(btrim(p_expense ->> 'notes'), '') ELSE notes END
  WHERE id = p_expense_id;
  PERFORM set_config('carnix.inventory_receipt_edit', 'off', true);

  RETURN jsonb_build_object('expense_id', p_expense_id, 'unit_cost', v_unit_cost);
END;
$function$;

REVOKE ALL ON FUNCTION public.update_material_purchase_expense(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_material_purchase_expense(uuid, jsonb) TO authenticated;

COMMIT;
