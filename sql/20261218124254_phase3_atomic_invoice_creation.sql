-- Create invoices, snapshot their current billable stages, and link cases
-- atomically. Clients may not insert invoice rows/items or mutate invoice links.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_case_invoice_link_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.invoice_id IS NULL)
    OR (TG_OP = 'UPDATE' AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id) THEN
    RETURN NEW;
  END IF;

  IF current_setting('carnix.atomic_invoice_write', true) = 'true'
    OR coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invoice links can only be changed through the atomic invoice workflow'
    USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_case_invoice_link_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS cases_guard_invoice_link_write ON public.cases;
CREATE TRIGGER cases_guard_invoice_link_write
  BEFORE INSERT OR UPDATE OF invoice_id ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.guard_case_invoice_link_write();

CREATE OR REPLACE FUNCTION public.create_invoice_atomic(
  p_doctor_name text,
  p_start_date date,
  p_end_date date,
  p_case_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_case_count integer;
  v_locked_count integer;
  v_unique_count integer;
  v_eligible_count integer;
  v_item_count integer;
  v_total numeric(10,2);
  v_invoice_year integer;
  v_invoice_number text;
  v_invoice public.invoices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to create invoices'
      USING ERRCODE = '42501';
  END IF;

  IF p_doctor_name IS NULL OR btrim(p_doctor_name) = '' THEN
    RAISE EXCEPTION 'Select a doctor before creating an invoice';
  END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
    RAISE EXCEPTION 'Choose a valid invoice date range';
  END IF;
  IF p_case_ids IS NULL OR cardinality(p_case_ids) = 0 THEN
    RAISE EXCEPTION 'Select at least one case to invoice';
  END IF;

  SELECT count(DISTINCT selected_id)::integer
    INTO v_unique_count
    FROM unnest(p_case_ids) AS selected(selected_id);
  IF v_unique_count <> cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'The invoice selection contains duplicate cases';
  END IF;
  v_case_count := cardinality(p_case_ids);

  -- Lock selected cases deterministically. A competing invoice request for any
  -- of the same cases waits, then rechecks invoice_id against the committed row.
  PERFORM c.id
    FROM public.cases AS c
    WHERE c.id = ANY (p_case_ids)
    ORDER BY c.id
    FOR UPDATE;
  GET DIAGNOSTICS v_locked_count = ROW_COUNT;
  IF v_locked_count <> v_case_count THEN
    RAISE EXCEPTION 'One or more selected cases no longer exist';
  END IF;

  SELECT count(*)::integer
    INTO v_eligible_count
    FROM public.cases AS c
    WHERE c.id = ANY (p_case_ids)
      AND btrim(c.doctor_name) = btrim(p_doctor_name)
      AND c.received_date >= p_start_date
      AND c.received_date <= p_end_date
      AND c.invoice_id IS NULL;
  IF v_eligible_count <> v_case_count THEN
    RAISE EXCEPTION 'Some selected cases changed or are already invoiced. Refresh the preview and try again.';
  END IF;

  -- Case row locks also prevent new stage rows from passing their FK check.
  -- Lock current stage rows before snapshotting their persisted prices/amounts.
  PERFORM s.id
    FROM public.case_stages AS s
    WHERE s.case_id = ANY (p_case_ids)
    ORDER BY s.case_id, s.position, s.id
    FOR UPDATE;

  SELECT count(*)::integer,
         coalesce(sum(coalesce(s.amount, round(s.unit_price * s.quantity, 2))), 0)::numeric(10,2)
    INTO v_item_count, v_total
    FROM public.case_stages AS s
    WHERE s.case_id = ANY (p_case_ids);
  IF v_item_count = 0 THEN
    RAISE EXCEPTION 'The selected cases have no billable stages';
  END IF;

  -- Match the lab's India-local invoice-number year. Sequence gaps on rollback
  -- are acceptable; invoice rows and case links are still transactional.
  v_invoice_year := extract(year FROM timezone('Asia/Kolkata', transaction_timestamp()))::integer;
  v_invoice_number := public.next_invoice_number(v_invoice_year);

  INSERT INTO public.invoices (
    invoice_number, doctor_name, start_date, end_date, total, status, created_by
  ) VALUES (
    v_invoice_number, btrim(p_doctor_name), p_start_date, p_end_date,
    v_total, 'unpaid', auth.uid()
  )
  RETURNING * INTO v_invoice;

  INSERT INTO public.invoice_items (
    invoice_id, case_id, description, unit_price, quantity, amount
  )
  SELECT v_invoice.id,
         s.case_id,
         CASE
           WHEN nullif(btrim(s.label), '') IS NULL THEN s.case_type
           ELSE s.case_type || ' (' || s.label || ')'
         END,
         s.unit_price,
         s.quantity,
         coalesce(s.amount, round(s.unit_price * s.quantity, 2))
    FROM public.case_stages AS s
    JOIN public.cases AS c ON c.id = s.case_id
    WHERE s.case_id = ANY (p_case_ids)
    ORDER BY c.received_date, c.id, s.position, s.id;

  PERFORM set_config('carnix.atomic_invoice_write', 'true', true);
  UPDATE public.cases
    SET invoice_id = v_invoice.id
    WHERE id = ANY (p_case_ids);

  RETURN jsonb_build_object(
    'id', v_invoice.id,
    'invoice_number', v_invoice.invoice_number,
    'doctor_name', v_invoice.doctor_name,
    'start_date', v_invoice.start_date,
    'end_date', v_invoice.end_date,
    'total', v_invoice.total,
    'item_count', v_item_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_invoice_atomic(text, date, date, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_invoice_atomic(text, date, date, uuid[]) TO authenticated;

-- Keep invoice history readable, permit the current status action, but prevent
-- direct invoice creation/deletion or edits to trusted snapshot fields.
DROP POLICY IF EXISTS invoices_management_all ON public.invoices;
DROP POLICY IF EXISTS invoices_admin ON public.invoices;
DROP POLICY IF EXISTS "invoices admin" ON public.invoices;
CREATE POLICY invoices_management_read ON public.invoices
  FOR SELECT TO authenticated USING (public.can_manage_operations());
CREATE POLICY invoices_management_status_update ON public.invoices
  FOR UPDATE TO authenticated USING (public.can_manage_operations())
  WITH CHECK (public.can_manage_operations());

REVOKE INSERT, UPDATE, DELETE ON public.invoices FROM anon, authenticated;
GRANT SELECT ON public.invoices TO authenticated;
GRANT UPDATE (status, paid_at) ON public.invoices TO authenticated;

-- Invoice items are immutable snapshots through the client API.
DROP POLICY IF EXISTS invoice_items_management_all ON public.invoice_items;
DROP POLICY IF EXISTS invoice_items_admin ON public.invoice_items;
DROP POLICY IF EXISTS "invoice_items admin" ON public.invoice_items;
CREATE POLICY invoice_items_management_read ON public.invoice_items
  FOR SELECT TO authenticated USING (public.can_manage_operations());
REVOKE INSERT, UPDATE, DELETE ON public.invoice_items FROM anon, authenticated;
GRANT SELECT ON public.invoice_items TO authenticated;

COMMIT;
