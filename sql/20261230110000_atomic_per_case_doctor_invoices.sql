-- Create one doctor-addressed invoice per case/unit in one transaction. This
-- preserves case-level patient identity on every generated bill and prevents a
-- partially created invoice batch if any selected case is no longer eligible.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_case_invoices_atomic(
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
  v_unique_count integer;
  v_locked_count integer;
  v_eligible_count integer;
  v_case record;
  v_invoice jsonb;
  v_invoices jsonb := '[]'::jsonb;
  v_total numeric(12,2) := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to create invoices' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(p_doctor_name), '') IS NULL OR p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
    RAISE EXCEPTION 'Choose a doctor and a valid case received-date range';
  END IF;
  IF p_case_ids IS NULL OR cardinality(p_case_ids) = 0 THEN
    RAISE EXCEPTION 'There are no cases to invoice';
  END IF;
  IF cardinality(p_case_ids) > 100 THEN
    RAISE EXCEPTION 'Create no more than 100 case invoices in one operation';
  END IF;

  SELECT count(DISTINCT selected_id)::integer INTO v_unique_count
  FROM unnest(p_case_ids) AS selected(selected_id);
  IF v_unique_count <> cardinality(p_case_ids) THEN
    RAISE EXCEPTION 'The invoice selection contains duplicate cases';
  END IF;
  v_case_count := cardinality(p_case_ids);

  PERFORM c.id FROM public.cases c
  WHERE c.id = ANY (p_case_ids)
  ORDER BY c.id FOR UPDATE;
  GET DIAGNOSTICS v_locked_count = ROW_COUNT;
  IF v_locked_count <> v_case_count THEN RAISE EXCEPTION 'One or more selected cases no longer exist'; END IF;

  SELECT count(*)::integer INTO v_eligible_count
  FROM public.cases c
  WHERE c.id = ANY (p_case_ids)
    AND btrim(c.doctor_name) = btrim(p_doctor_name)
    AND c.received_date BETWEEN p_start_date AND p_end_date
    AND c.invoice_id IS NULL
    AND nullif(btrim(c.patient_identifier), '') IS NOT NULL
    AND nullif(btrim(c.unit_code), '') IS NOT NULL;
  IF v_eligible_count <> v_case_count THEN
    RAISE EXCEPTION 'Every selected case must have patient and unit IDs, match the doctor/date filters, and remain uninvoiced';
  END IF;

  FOR v_case IN
    SELECT c.id, c.received_date
    FROM public.cases c
    WHERE c.id = ANY (p_case_ids)
    ORDER BY c.id
  LOOP
    v_invoice := public.create_invoice_atomic(
      btrim(p_doctor_name), v_case.received_date, v_case.received_date, ARRAY[v_case.id]
    );
    v_invoices := v_invoices || jsonb_build_array(v_invoice);
    v_total := v_total + coalesce((v_invoice->>'total')::numeric, 0);
  END LOOP;

  RETURN jsonb_build_object(
    'invoice_count', jsonb_array_length(v_invoices),
    'total', v_total,
    'invoices', v_invoices
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_case_invoices_atomic(text,date,date,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_case_invoices_atomic(text,date,date,uuid[]) TO authenticated;

COMMIT;
