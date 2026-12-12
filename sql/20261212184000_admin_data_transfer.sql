-- Admin-only data export and transactional, allow-listed import for CARNIX records.
-- Imports never delete rows, rewrite workflow state, or replay audit/dispatch history.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_export_records(
  p_table text,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 250
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_rows jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator access is required';
  END IF;
  IF p_table NOT IN (
    'cases', 'case_stages', 'inventory', 'expenses', 'price_list',
    'production_tasks', 'qc_reviews', 'dispatches', 'dispatch_items', 'case_events', 'inventory_movements'
  ) THEN
    RAISE EXCEPTION 'Unsupported export table';
  END IF;
  IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'Invalid export page';
  END IF;

  IF p_table = 'cases' THEN
    EXECUTE 'SELECT coalesce(jsonb_agg((to_jsonb(page_row) - ARRAY[''invoice_id'', ''payment_status'']::text[]) ORDER BY page_row.id), ''[]''::jsonb)
       FROM (SELECT * FROM public.cases ORDER BY id LIMIT $1 OFFSET $2) AS page_row'
      INTO v_rows USING p_limit, p_offset;
  ELSE
    EXECUTE format(
      'SELECT coalesce(jsonb_agg(to_jsonb(page_row) ORDER BY page_row.id), ''[]''::jsonb)
         FROM (SELECT * FROM public.%I ORDER BY id LIMIT $1 OFFSET $2) AS page_row',
      p_table
    ) INTO v_rows USING p_limit, p_offset;
  END IF;
  RETURN v_rows;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_import_records(p_tables jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_table text;
  v_row jsonb;
  v_record record;
  v_id uuid;
  v_case_id uuid;
  v_remake_id uuid;
  v_seen_ids text[];
  v_inserted integer;
  v_updated integer;
  v_table_results jsonb := '{}'::jsonb;
  v_remake_refs jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_table_count integer;
  v_count integer;
  v_exists boolean;
  v_now timestamptz := now();
  v_case public.cases%ROWTYPE;
  v_stage public.case_stages%ROWTYPE;
  v_inventory public.inventory%ROWTYPE;
  v_expense public.expenses%ROWTYPE;
  v_price public.price_list%ROWTYPE;
  v_task public.production_tasks%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator access is required';
  END IF;
  IF p_tables IS NULL OR jsonb_typeof(p_tables) <> 'object' THEN
    RAISE EXCEPTION 'Import payload must be an object of table arrays';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_tables) AS k(table_name)
    WHERE table_name NOT IN ('cases', 'case_stages', 'inventory', 'expenses', 'price_list', 'production_tasks')
  ) THEN
    RAISE EXCEPTION 'Import payload contains an unsupported table';
  END IF;

  -- Serialize import jobs so the preview's ID matches and row counts stay deterministic.
  PERFORM pg_advisory_xact_lock(hashtextextended('carnix_admin_data_import', 0));

  IF EXISTS (SELECT 1 FROM jsonb_each(p_tables) WHERE jsonb_typeof(value) <> 'array') THEN
    RAISE EXCEPTION 'Each imported table must contain an array';
  END IF;
  SELECT coalesce(sum(jsonb_array_length(value)), 0)::integer INTO v_total
  FROM jsonb_each(p_tables);
  IF v_total < 1 THEN RAISE EXCEPTION 'Import payload contains no records'; END IF;
  IF v_total > 20000 THEN RAISE EXCEPTION 'Import is limited to 20000 records per request'; END IF;

  -- Parent records first. Workflow fields, billing fields, generated columns,
  -- timestamps, and audit metadata are deliberately outside the import allow-list.
  FOREACH v_table IN ARRAY ARRAY['cases', 'case_stages', 'inventory', 'expenses', 'price_list', 'production_tasks'] LOOP
    IF NOT (p_tables ? v_table) THEN CONTINUE; END IF;
    v_inserted := 0; v_updated := 0; v_seen_ids := ARRAY[]::text[];
    FOR v_row IN SELECT value FROM jsonb_array_elements(p_tables -> v_table) LOOP
      IF jsonb_typeof(v_row) <> 'object' THEN RAISE EXCEPTION '% entries must be objects', v_table; END IF;
      IF v_row ? 'id' AND nullif(v_row ->> 'id', '') IS NOT NULL THEN
        v_id := (v_row ->> 'id')::uuid;
        IF v_id::text = ANY(v_seen_ids) THEN RAISE EXCEPTION 'Duplicate id in % import: %', v_table, v_id; END IF;
        v_seen_ids := array_append(v_seen_ids, v_id::text);
      ELSE
        v_id := gen_random_uuid();
      END IF;

      IF v_table = 'cases' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','received_date','doctor_name','patient_identifier','delivery_date','notes','remake_of_case_id')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in cases import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.cases WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND (nullif(btrim(v_row ->> 'doctor_name'), '') IS NULL
           OR nullif(v_row ->> 'received_date', '') IS NULL) THEN
          RAISE EXCEPTION 'New cases require doctor_name and received_date';
        END IF;
        SELECT * INTO v_case FROM jsonb_populate_record(NULL::public.cases, v_row);
        IF v_exists THEN
          UPDATE public.cases SET
            received_date = CASE WHEN v_row ? 'received_date' THEN v_case.received_date ELSE received_date END,
            doctor_name = CASE WHEN v_row ? 'doctor_name' THEN v_case.doctor_name ELSE doctor_name END,
            patient_identifier = CASE WHEN v_row ? 'patient_identifier' THEN v_case.patient_identifier ELSE patient_identifier END,
            delivery_date = CASE WHEN v_row ? 'delivery_date' THEN v_case.delivery_date ELSE delivery_date END,
            notes = CASE WHEN v_row ? 'notes' THEN v_case.notes ELSE notes END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.cases(id, received_date, doctor_name, patient_identifier, delivery_date, notes, created_by)
          VALUES (v_id, coalesce(v_case.received_date, current_date), v_case.doctor_name, v_case.patient_identifier,
                  v_case.delivery_date, v_case.notes, auth.uid());
          v_inserted := v_inserted + 1;
        END IF;
        IF v_row ? 'remake_of_case_id' THEN
          IF v_case.remake_of_case_id = v_id THEN RAISE EXCEPTION 'A case cannot be its own remake parent'; END IF;
          v_remake_refs := v_remake_refs || jsonb_build_array(jsonb_build_object('id', v_id, 'parent_id', v_case.remake_of_case_id));
        END IF;

      ELSIF v_table = 'case_stages' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','case_id','position','case_type','label','unit_price','quantity')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in case_stages import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.case_stages WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND (nullif(v_row ->> 'case_id', '') IS NULL OR nullif(btrim(v_row ->> 'case_type'), '') IS NULL
           OR nullif(v_row ->> 'unit_price', '') IS NULL) THEN
          RAISE EXCEPTION 'New case stages require case_id, case_type, and unit_price';
        END IF;
        SELECT * INTO v_stage FROM jsonb_populate_record(NULL::public.case_stages, v_row);
        IF v_exists THEN
          IF v_row ? 'case_id' AND EXISTS (SELECT 1 FROM public.case_stages WHERE id = v_id AND case_id <> v_stage.case_id) THEN
            RAISE EXCEPTION 'An existing case stage cannot be moved to another case';
          END IF;
          UPDATE public.case_stages SET position = CASE WHEN v_row ? 'position' THEN v_stage.position ELSE position END,
            case_type = CASE WHEN v_row ? 'case_type' THEN v_stage.case_type ELSE case_type END,
            label = CASE WHEN v_row ? 'label' THEN v_stage.label ELSE label END,
            unit_price = CASE WHEN v_row ? 'unit_price' THEN v_stage.unit_price ELSE unit_price END,
            quantity = CASE WHEN v_row ? 'quantity' THEN v_stage.quantity ELSE quantity END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.case_stages(id, case_id, position, case_type, label, unit_price, quantity)
          VALUES (v_id, v_stage.case_id, coalesce(v_stage.position, 0), v_stage.case_type, v_stage.label,
                  coalesce(v_stage.unit_price, 0), coalesce(v_stage.quantity, 1));
          v_inserted := v_inserted + 1;
        END IF;

      ELSIF v_table = 'inventory' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','name','category','unit','quantity','min_quantity','vendor','notes')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in inventory import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.inventory WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND nullif(btrim(v_row ->> 'name'), '') IS NULL THEN RAISE EXCEPTION 'New inventory items require a name'; END IF;
        SELECT * INTO v_inventory FROM jsonb_populate_record(NULL::public.inventory, v_row);
        IF v_exists THEN
          UPDATE public.inventory SET
            name = CASE WHEN v_row ? 'name' THEN v_inventory.name ELSE name END,
            category = CASE WHEN v_row ? 'category' THEN v_inventory.category ELSE category END,
            unit = CASE WHEN v_row ? 'unit' THEN v_inventory.unit ELSE unit END,
            quantity = CASE WHEN v_row ? 'quantity' THEN v_inventory.quantity ELSE quantity END,
            min_quantity = CASE WHEN v_row ? 'min_quantity' THEN v_inventory.min_quantity ELSE min_quantity END,
            vendor = CASE WHEN v_row ? 'vendor' THEN v_inventory.vendor ELSE vendor END,
            notes = CASE WHEN v_row ? 'notes' THEN v_inventory.notes ELSE notes END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.inventory(id, name, category, unit, quantity, min_quantity, vendor, notes)
          VALUES (v_id, v_inventory.name, v_inventory.category, v_inventory.unit, coalesce(v_inventory.quantity, 0),
                  coalesce(v_inventory.min_quantity, 0), v_inventory.vendor, v_inventory.notes);
          v_inserted := v_inserted + 1;
        END IF;

      ELSIF v_table = 'expenses' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','date','category','vendor','description','amount','payment_type','status','paid_from','frequency','is_asset','notes')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in expenses import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.expenses WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND (nullif(v_row ->> 'date', '') IS NULL OR nullif(btrim(v_row ->> 'category'), '') IS NULL
           OR nullif(v_row ->> 'amount', '') IS NULL) THEN
          RAISE EXCEPTION 'New expenses require date, category, and amount';
        END IF;
        SELECT * INTO v_expense FROM jsonb_populate_record(NULL::public.expenses, v_row);
        IF v_exists THEN
          UPDATE public.expenses SET
            date = CASE WHEN v_row ? 'date' THEN v_expense.date ELSE date END,
            category = CASE WHEN v_row ? 'category' THEN v_expense.category ELSE category END,
            vendor = CASE WHEN v_row ? 'vendor' THEN v_expense.vendor ELSE vendor END,
            description = CASE WHEN v_row ? 'description' THEN v_expense.description ELSE description END,
            amount = CASE WHEN v_row ? 'amount' THEN v_expense.amount ELSE amount END,
            payment_type = CASE WHEN v_row ? 'payment_type' THEN v_expense.payment_type ELSE payment_type END,
            status = CASE WHEN v_row ? 'status' THEN v_expense.status ELSE status END,
            paid_from = CASE WHEN v_row ? 'paid_from' THEN v_expense.paid_from ELSE paid_from END,
            frequency = CASE WHEN v_row ? 'frequency' THEN v_expense.frequency ELSE frequency END,
            is_asset = CASE WHEN v_row ? 'is_asset' THEN v_expense.is_asset ELSE is_asset END,
            notes = CASE WHEN v_row ? 'notes' THEN v_expense.notes ELSE notes END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.expenses(id, date, category, vendor, description, amount, payment_type, status,
                                      paid_from, frequency, is_asset, notes, created_by)
          VALUES (v_id, v_expense.date, v_expense.category, v_expense.vendor, v_expense.description,
                  v_expense.amount, v_expense.payment_type, coalesce(v_expense.status, 'Paid'), v_expense.paid_from,
                  v_expense.frequency, coalesce(v_expense.is_asset, false), v_expense.notes, auth.uid());
          v_inserted := v_inserted + 1;
        END IF;

      ELSIF v_table = 'price_list' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','case_type','label','price','active')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in price_list import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.price_list WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND (nullif(btrim(v_row ->> 'case_type'), '') IS NULL OR nullif(btrim(v_row ->> 'label'), '') IS NULL
           OR nullif(v_row ->> 'price', '') IS NULL) THEN
          RAISE EXCEPTION 'New price list rows require case_type, label, and price';
        END IF;
        SELECT * INTO v_price FROM jsonb_populate_record(NULL::public.price_list, v_row);
        IF v_exists THEN
          UPDATE public.price_list SET
            case_type = CASE WHEN v_row ? 'case_type' THEN v_price.case_type ELSE case_type END,
            label = CASE WHEN v_row ? 'label' THEN v_price.label ELSE label END,
            price = CASE WHEN v_row ? 'price' THEN v_price.price ELSE price END,
            active = CASE WHEN v_row ? 'active' THEN v_price.active ELSE active END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.price_list(id, case_type, label, price, active)
          VALUES (v_id, v_price.case_type, v_price.label, v_price.price, coalesce(v_price.active, true));
          v_inserted := v_inserted + 1;
        END IF;

      ELSIF v_table = 'production_tasks' THEN
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_row) AS k(field_name)
                   WHERE field_name NOT IN ('id','case_id','title','instructions','position')) THEN
          RAISE EXCEPTION 'Unsupported or protected column in production_tasks import';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.production_tasks WHERE id = v_id) INTO v_exists;
        IF NOT v_exists AND (nullif(v_row ->> 'case_id', '') IS NULL OR nullif(btrim(v_row ->> 'title'), '') IS NULL) THEN
          RAISE EXCEPTION 'New production tasks require case_id and title';
        END IF;
        SELECT * INTO v_task FROM jsonb_populate_record(NULL::public.production_tasks, v_row);
        IF v_exists THEN
          IF v_row ? 'case_id' AND EXISTS (SELECT 1 FROM public.production_tasks WHERE id = v_id AND case_id <> v_task.case_id) THEN
            RAISE EXCEPTION 'A production task cannot be moved to a different case';
          END IF;
          UPDATE public.production_tasks SET
            title = CASE WHEN v_row ? 'title' THEN v_task.title ELSE title END,
            instructions = CASE WHEN v_row ? 'instructions' THEN v_task.instructions ELSE instructions END,
            position = CASE WHEN v_row ? 'position' THEN v_task.position ELSE position END
          WHERE id = v_id;
          v_updated := v_updated + 1;
        ELSE
          INSERT INTO public.production_tasks(id, case_id, title, instructions, position, created_by)
          VALUES (v_id, v_task.case_id, v_task.title, v_task.instructions, coalesce(v_task.position, 0), auth.uid());
          v_inserted := v_inserted + 1;
        END IF;
      END IF;
    END LOOP;
    v_table_results := v_table_results || jsonb_build_object(v_table,
      jsonb_build_object('inserted', v_inserted, 'updated', v_updated));
  END LOOP;

  -- Restore optional remake relationships only after all case IDs exist, so a
  -- backup can reference a case that appears later in the input array.
  FOR v_record IN SELECT value FROM jsonb_array_elements(v_remake_refs) LOOP
    UPDATE public.cases
    SET remake_of_case_id = (v_record.value ->> 'parent_id')::uuid
    WHERE id = (v_record.value ->> 'id')::uuid;
  END LOOP;

  RETURN jsonb_build_object('tables', v_table_results, 'total', v_total, 'completed_at', v_now);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_export_records(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_import_records(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_export_records(text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_import_records(jsonb) TO authenticated;

COMMIT;
