-- Track inventory quantity changes and receive consumable purchases atomically
-- with the related expense. This migration preserves existing on-hand balances.
BEGIN;

CREATE TABLE public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id uuid NOT NULL REFERENCES public.inventory(id) ON DELETE RESTRICT,
  movement_type text NOT NULL CHECK (movement_type IN (
    'opening_balance', 'purchase', 'manual_adjustment', 'consumption', 'wastage', 'return'
  )),
  quantity_change numeric(10,2) NOT NULL CHECK (quantity_change <> 0),
  unit_cost numeric(12,4) NULL CHECK (unit_cost IS NULL OR unit_cost >= 0),
  source_expense_id uuid NULL UNIQUE REFERENCES public.expenses(id) ON DELETE RESTRICT,
  note text NULL,
  recorded_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_movements_item_time_idx
  ON public.inventory_movements(inventory_id, created_at DESC, id DESC);
CREATE INDEX inventory_movements_expense_idx
  ON public.inventory_movements(source_expense_id) WHERE source_expense_id IS NOT NULL;

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.inventory_movements TO authenticated;
CREATE POLICY inventory_movements_admin_read ON public.inventory_movements
  FOR SELECT TO authenticated USING (public.is_admin());

-- Establish the ledger's starting point without rewriting current stock.
INSERT INTO public.inventory_movements(
  inventory_id, movement_type, quantity_change, note, created_at
)
SELECT id, 'opening_balance', quantity, 'Opening balance when stock movement tracking began', coalesce(updated_at, now())
FROM public.inventory
WHERE quantity <> 0;

CREATE OR REPLACE FUNCTION public.audit_inventory_quantity_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_skip text := current_setting('carnix.inventory_ledger_skip', true);
  v_note text := nullif(current_setting('carnix.inventory_ledger_note', true), '');
BEGIN
  IF NEW.quantity < 0 THEN RAISE EXCEPTION 'Inventory quantity cannot be negative'; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.quantity <> 0 THEN
      INSERT INTO public.inventory_movements(inventory_id, movement_type, quantity_change, note, recorded_by)
      VALUES (NEW.id, 'opening_balance', NEW.quantity, 'Initial stock on item creation', auth.uid());
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.quantity IS DISTINCT FROM OLD.quantity AND coalesce(v_skip, '') <> 'on' THEN
    INSERT INTO public.inventory_movements(inventory_id, movement_type, quantity_change, note, recorded_by)
    VALUES (
      NEW.id, 'manual_adjustment', NEW.quantity - OLD.quantity,
      coalesce(v_note, 'Quantity changed from the inventory screen'), auth.uid()
    );
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER inventory_quantity_audit
  AFTER INSERT OR UPDATE OF quantity ON public.inventory
  FOR EACH ROW EXECUTE FUNCTION public.audit_inventory_quantity_change();

CREATE OR REPLACE FUNCTION public.record_material_purchase(
  p_expense jsonb,
  p_inventory_id uuid DEFAULT NULL,
  p_new_item jsonb DEFAULT NULL,
  p_quantity numeric DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_category text;
  v_name text;
  v_unit text;
  v_inventory_category text;
  v_inventory_id uuid;
  v_expense_id uuid;
  v_expense_date date;
  v_amount numeric;
  v_unit_cost numeric(12,4);
  v_item public.inventory%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = v_user_id AND role = 'admin'
  ) THEN RAISE EXCEPTION 'Administrator access is required'; END IF;
  IF p_expense IS NULL OR jsonb_typeof(p_expense) <> 'object' THEN
    RAISE EXCEPTION 'Expense details are required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_expense) AS k(field_name)
    WHERE field_name NOT IN ('date','category','vendor','description','amount','payment_type','status','paid_from','frequency','notes')
  ) THEN RAISE EXCEPTION 'Expense contains an unsupported field'; END IF;

  v_category := p_expense ->> 'category';
  IF v_category IS NULL OR v_category NOT IN ('Consumables', 'Materials') THEN
    RAISE EXCEPTION 'Inventory receipts are only available for consumables or materials';
  END IF;
  IF nullif(p_expense ->> 'date', '') IS NULL THEN RAISE EXCEPTION 'Purchase date is required'; END IF;
  v_expense_date := (p_expense ->> 'date')::date;
  v_amount := nullif(p_expense ->> 'amount', '')::numeric;
  IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Purchase amount must be greater than zero'; END IF;
  IF v_amount <> round(v_amount, 2) OR v_amount >= 100000000 THEN
    RAISE EXCEPTION 'Purchase amount must fit within two decimal places';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Received quantity must be greater than zero'; END IF;
  IF p_quantity <> round(p_quantity, 2) THEN RAISE EXCEPTION 'Received quantity can have at most two decimal places'; END IF;
  IF p_quantity >= 100000000 THEN RAISE EXCEPTION 'Received quantity is too large'; END IF;

  IF p_inventory_id IS NOT NULL AND p_new_item IS NOT NULL THEN
    RAISE EXCEPTION 'Choose an existing item or create a new item, not both';
  ELSIF p_inventory_id IS NOT NULL THEN
    SELECT * INTO v_item FROM public.inventory WHERE id = p_inventory_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Selected inventory item was not found'; END IF;
    IF lower(coalesce(v_item.category, '')) IN ('equipment', 'tools', 'asset') THEN
      RAISE EXCEPTION 'Equipment and assets cannot be received as consumable stock';
    END IF;
    IF nullif(btrim(v_item.unit), '') IS NULL THEN
      RAISE EXCEPTION 'Set a unit on this inventory item before receiving stock';
    END IF;
    v_inventory_id := v_item.id;
    v_unit := v_item.unit;
    v_name := v_item.name;
  ELSE
    IF p_new_item IS NULL OR jsonb_typeof(p_new_item) <> 'object' THEN
      RAISE EXCEPTION 'Choose an inventory item or provide details for a new item';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(p_new_item) AS k(field_name)
      WHERE field_name NOT IN ('name','category','unit')
    ) THEN RAISE EXCEPTION 'New inventory item contains an unsupported field'; END IF;
    v_name := nullif(btrim(p_new_item ->> 'name'), '');
    v_unit := nullif(btrim(p_new_item ->> 'unit'), '');
    v_inventory_category := coalesce(nullif(btrim(p_new_item ->> 'category'), ''), 'Consumables');
    IF v_name IS NULL THEN RAISE EXCEPTION 'New inventory item name is required'; END IF;
    IF char_length(v_name) > 120 THEN RAISE EXCEPTION 'Inventory item names must be 120 characters or fewer'; END IF;
    IF v_unit NOT IN ('kg','g','box','pack','piece','roll','litre','set') THEN
      RAISE EXCEPTION 'Choose a supported inventory unit';
    END IF;
    IF v_inventory_category NOT IN ('Dental Stone','Plaster','Wax','Wire','Teeth','Acrylic','Consumables','Materials','Other') THEN
      RAISE EXCEPTION 'Equipment and tools are not consumable inventory';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('inventory-item:' || lower(v_name), 0));
    IF EXISTS (SELECT 1 FROM public.inventory WHERE lower(btrim(name)) = lower(v_name)) THEN
      RAISE EXCEPTION 'An inventory item with that name already exists; select it instead';
    END IF;
    INSERT INTO public.inventory(name, category, unit, quantity, min_quantity, vendor, notes)
    VALUES (v_name, v_inventory_category, v_unit, 0, 0, nullif(btrim(p_expense ->> 'vendor'), ''), NULL)
    RETURNING id INTO v_inventory_id;
  END IF;

  v_unit_cost := round(v_amount / p_quantity, 4);
  INSERT INTO public.expenses(
    date, category, vendor, description, amount, payment_type, status,
    paid_from, frequency, is_asset, notes, created_by
  ) VALUES (
    v_expense_date, v_category, nullif(btrim(p_expense ->> 'vendor'), ''),
    nullif(btrim(p_expense ->> 'description'), ''), v_amount,
    nullif(p_expense ->> 'payment_type', ''), coalesce(nullif(p_expense ->> 'status', ''), 'Paid'),
    nullif(p_expense ->> 'paid_from', ''), nullif(p_expense ->> 'frequency', ''), false,
    nullif(btrim(p_expense ->> 'notes'), ''), v_user_id
  ) RETURNING id INTO v_expense_id;

  INSERT INTO public.inventory_movements(
    inventory_id, movement_type, quantity_change, unit_cost, source_expense_id, note, recorded_by
  ) VALUES (
    v_inventory_id, 'purchase', p_quantity, v_unit_cost, v_expense_id,
    format('Received with expense %s', v_expense_id), v_user_id
  );

  PERFORM set_config('carnix.inventory_ledger_skip', 'on', true);
  UPDATE public.inventory SET quantity = quantity + p_quantity, updated_at = now()
  WHERE id = v_inventory_id;
  PERFORM set_config('carnix.inventory_ledger_skip', 'off', true);

  RETURN jsonb_build_object(
    'expense_id', v_expense_id, 'inventory_id', v_inventory_id,
    'item_name', v_name, 'quantity_received', p_quantity, 'unit', v_unit
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_inventory_stock(
  p_inventory_id uuid,
  p_quantity_change numeric,
  p_note text DEFAULT NULL
) RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_quantity numeric(10,2);
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN RAISE EXCEPTION 'Administrator access is required'; END IF;
  IF p_quantity_change IS NULL OR p_quantity_change = 0 THEN
    RAISE EXCEPTION 'Enter a non-zero stock adjustment';
  END IF;
  IF p_quantity_change <> round(p_quantity_change, 2) THEN
    RAISE EXCEPTION 'Stock adjustments can have at most two decimal places';
  END IF;
  PERFORM 1 FROM public.inventory WHERE id = p_inventory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item not found'; END IF;
  PERFORM set_config('carnix.inventory_ledger_note', coalesce(nullif(btrim(p_note), ''), 'Manual stock adjustment'), true);
  UPDATE public.inventory SET quantity = quantity + p_quantity_change, updated_at = now()
  WHERE id = p_inventory_id
  RETURNING quantity INTO v_quantity;
  PERFORM set_config('carnix.inventory_ledger_note', '', true);
  RETURN v_quantity;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_inventory_receipt_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.inventory_movements WHERE source_expense_id = OLD.id
  ) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'A stock receipt expense cannot be deleted; correct stock with an adjustment instead';
    END IF;
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'A stock receipt expense cannot be edited; correct stock with an adjustment instead';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER expenses_protect_inventory_receipts
  BEFORE UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.protect_inventory_receipt_expense();

REVOKE ALL ON FUNCTION public.record_material_purchase(jsonb, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_inventory_stock(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_material_purchase(jsonb, uuid, jsonb, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_stock(uuid, numeric, text) TO authenticated;

COMMIT;
