-- Extend the atomic purchase RPC to accept the full inline inventory-item details.
-- Existing installations keep the original receipt RPC; this wrapper delegates to it
-- and updates item metadata in the same transaction.
BEGIN;

CREATE OR REPLACE FUNCTION public.record_material_purchase_with_details(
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
  v_item jsonb;
  v_result jsonb;
  v_inventory_id uuid;
  v_min_quantity numeric;
  v_vendor text;
  v_notes text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN RAISE EXCEPTION 'Administrator access is required'; END IF;

  IF p_new_item IS NULL THEN
    RETURN public.record_material_purchase(p_expense, p_inventory_id, NULL, p_quantity);
  END IF;
  IF p_inventory_id IS NOT NULL THEN
    RAISE EXCEPTION 'Choose an existing item or create a new item, not both';
  END IF;
  IF jsonb_typeof(p_new_item) <> 'object' THEN
    RAISE EXCEPTION 'New inventory item details are required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_new_item) AS k(field_name)
    WHERE field_name NOT IN ('name','category','unit','min_quantity','vendor','notes')
  ) THEN RAISE EXCEPTION 'New inventory item contains an unsupported field'; END IF;

  IF nullif(btrim(p_new_item ->> 'name'), '') IS NULL THEN RAISE EXCEPTION 'New inventory item name is required'; END IF;
  IF char_length(btrim(p_new_item ->> 'name')) > 120 THEN RAISE EXCEPTION 'Inventory item names must be 120 characters or fewer'; END IF;
  IF coalesce(nullif(btrim(p_new_item ->> 'category'), ''), 'Consumables') NOT IN ('Dental Stone','Plaster','Wax','Wire','Teeth','Acrylic','Consumables','Materials','Other') THEN
    RAISE EXCEPTION 'Equipment and tools are not consumable inventory';
  END IF;
  IF nullif(btrim(p_new_item ->> 'unit'), '') IS NULL OR nullif(btrim(p_new_item ->> 'unit'), '') NOT IN ('kg','g','box','pack','piece','roll','litre','set') THEN
    RAISE EXCEPTION 'Choose a supported inventory unit';
  END IF;
  v_min_quantity := coalesce(nullif(p_new_item ->> 'min_quantity', '')::numeric, 0);
  IF v_min_quantity < 0 OR v_min_quantity >= 100000000 OR v_min_quantity <> round(v_min_quantity, 2) THEN
    RAISE EXCEPTION 'Minimum threshold must be non-negative with at most two decimal places';
  END IF;
  v_vendor := nullif(btrim(p_new_item ->> 'vendor'), '');
  v_notes := nullif(btrim(p_new_item ->> 'notes'), '');
  v_item := jsonb_build_object(
    'name', p_new_item ->> 'name',
    'category', p_new_item ->> 'category',
    'unit', p_new_item ->> 'unit'
  );

  v_result := public.record_material_purchase(p_expense, NULL, v_item, p_quantity);
  v_inventory_id := (v_result ->> 'inventory_id')::uuid;
  UPDATE public.inventory
  SET min_quantity = v_min_quantity,
      vendor = coalesce(v_vendor, nullif(btrim(p_expense ->> 'vendor'), '')),
      notes = v_notes
  WHERE id = v_inventory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'New inventory item could not be updated'; END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_material_purchase_with_details(jsonb, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_material_purchase_with_details(jsonb, uuid, jsonb, numeric) TO authenticated;

COMMIT;
