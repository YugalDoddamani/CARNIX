-- Phase 3.2/3.3: immutable payment events and token-scoped invoice sharing.
-- Legacy paid invoice statuses are preserved; no historical payment is invented.
BEGIN;

-- Keep issued invoices as historical records; cancellation is an audited state.
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_status_check CHECK (status IN ('unpaid', 'paid', 'void'));
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS voided_at timestamptz;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES public.users(id);
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS void_reason text;

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  entry_type text NOT NULL CHECK (entry_type IN ('payment', 'refund')),
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'gateway')),
  status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed')),
  provider text,
  provider_reference text,
  provider_event_id text,
  request_key uuid NOT NULL UNIQUE,
  reverses_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT,
  notes text,
  recorded_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CONSTRAINT payments_refund_links_payment CHECK (
    (entry_type = 'refund' AND reverses_payment_id IS NOT NULL)
    OR (entry_type = 'payment' AND reverses_payment_id IS NULL)
  ),
  CONSTRAINT payments_manual_is_confirmed CHECK (
    method = 'gateway' OR status <> 'pending'
  )
);
CREATE INDEX payments_invoice_created_idx ON public.payments(invoice_id, created_at, id);
CREATE INDEX payments_refund_original_idx ON public.payments(reverses_payment_id) WHERE reverses_payment_id IS NOT NULL;
CREATE UNIQUE INDEX payments_provider_reference_unique
  ON public.payments(provider, provider_reference)
  WHERE provider IS NOT NULL AND provider_reference IS NOT NULL;
CREATE UNIQUE INDEX payments_provider_event_unique
  ON public.payments(provider, provider_event_id)
  WHERE provider IS NOT NULL AND provider_event_id IS NOT NULL;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payments TO authenticated;
CREATE POLICY payments_management_read ON public.payments
  FOR SELECT TO authenticated USING (public.can_manage_operations());

CREATE OR REPLACE FUNCTION public.reject_payment_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  RAISE EXCEPTION 'Payment events are immutable; record a refund/reversal instead'
    USING ERRCODE = '42501';
END;
$function$;
REVOKE ALL ON FUNCTION public.reject_payment_event_mutation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER payments_immutable
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.reject_payment_event_mutation();
CREATE TRIGGER activity_audit_payments
  AFTER INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

CREATE OR REPLACE FUNCTION public.record_manual_payment(
  p_invoice_id uuid,
  p_amount numeric,
  p_method text,
  p_request_key uuid,
  p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_existing public.payments%ROWTYPE;
  v_paid numeric(10,2);
  v_payment public.payments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to record payments' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_id IS NULL OR p_request_key IS NULL THEN
    RAISE EXCEPTION 'Invoice and request key are required';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'upi', 'bank_transfer') THEN
    RAISE EXCEPTION 'Choose cash, UPI, or bank transfer';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero with no more than two decimal places';
  END IF;
  IF length(coalesce(p_reference, '')) > 160 OR length(coalesce(p_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'Payment reference or note is too long';
  END IF;

  SELECT * INTO v_existing FROM public.payments WHERE request_key = p_request_key;
  IF FOUND THEN
    IF v_existing.invoice_id <> p_invoice_id OR v_existing.amount <> p_amount
      OR v_existing.method <> p_method
      OR v_existing.provider_reference IS DISTINCT FROM nullif(btrim(p_reference), '') THEN
      RAISE EXCEPTION 'This request key was already used for a different payment';
    END IF;
    RETURN v_existing;
  END IF;

  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  SELECT * INTO v_existing FROM public.payments WHERE request_key = p_request_key;
  IF FOUND THEN
    IF v_existing.invoice_id <> p_invoice_id OR v_existing.amount <> p_amount
      OR v_existing.method <> p_method
      OR v_existing.provider_reference IS DISTINCT FROM nullif(btrim(p_reference), '') THEN
      RAISE EXCEPTION 'This request key was already used for a different payment';
    END IF;
    RETURN v_existing;
  END IF;
  IF v_invoice.status = 'void' THEN RAISE EXCEPTION 'Voided invoices cannot accept payments'; END IF;
  IF v_invoice.status = 'paid' THEN
    RAISE EXCEPTION 'This invoice has a legacy paid status and must be reconciled before new payments are recorded';
  END IF;

  SELECT coalesce(sum(CASE WHEN entry_type = 'payment' THEN amount ELSE -amount END), 0)::numeric(10,2)
    INTO v_paid
    FROM public.payments
    WHERE invoice_id = p_invoice_id AND status = 'confirmed';
  IF p_amount > greatest(v_invoice.total - v_paid, 0) THEN
    RAISE EXCEPTION 'Payment exceeds the outstanding invoice balance';
  END IF;

  INSERT INTO public.payments(
    invoice_id, amount, currency, entry_type, method, status,
    provider_reference, request_key, notes, recorded_by, confirmed_at
  ) VALUES (
    p_invoice_id, p_amount, 'INR', 'payment', p_method, 'confirmed',
    nullif(btrim(p_reference), ''), p_request_key, nullif(btrim(p_notes), ''), auth.uid(), now()
  ) RETURNING * INTO v_payment;
  RETURN v_payment;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_manual_payment(uuid, numeric, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_manual_payment(uuid, numeric, text, uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reverse_manual_payment(
  p_payment_id uuid,
  p_amount numeric,
  p_request_key uuid,
  p_reason text
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_original public.payments%ROWTYPE;
  v_existing public.payments%ROWTYPE;
  v_refunded numeric(10,2);
  v_refund public.payments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to reverse payments' USING ERRCODE = '42501';
  END IF;
  IF p_payment_id IS NULL OR p_request_key IS NULL OR nullif(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Select a payment and provide a reason';
  END IF;
  IF length(p_reason) > 1000 OR p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Refund amount or reason is invalid';
  END IF;

  SELECT * INTO v_existing FROM public.payments WHERE request_key = p_request_key;
  IF FOUND THEN
    IF v_existing.entry_type <> 'refund' OR v_existing.reverses_payment_id <> p_payment_id OR v_existing.amount <> p_amount THEN
      RAISE EXCEPTION 'This request key was already used for a different refund';
    END IF;
    RETURN v_existing;
  END IF;

  SELECT * INTO v_original FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_original.entry_type <> 'payment' OR v_original.status <> 'confirmed' OR v_original.method = 'gateway' THEN
    RAISE EXCEPTION 'Only confirmed manual payments can be reversed here';
  END IF;
  PERFORM 1 FROM public.invoices WHERE id = v_original.invoice_id FOR UPDATE;
  SELECT * INTO v_existing FROM public.payments WHERE request_key = p_request_key;
  IF FOUND THEN
    IF v_existing.entry_type <> 'refund' OR v_existing.reverses_payment_id <> p_payment_id OR v_existing.amount <> p_amount THEN
      RAISE EXCEPTION 'This request key was already used for a different refund';
    END IF;
    RETURN v_existing;
  END IF;
  SELECT coalesce(sum(amount), 0)::numeric(10,2) INTO v_refunded
    FROM public.payments
    WHERE reverses_payment_id = p_payment_id AND entry_type = 'refund' AND status = 'confirmed';
  IF p_amount > v_original.amount - v_refunded THEN
    RAISE EXCEPTION 'Refund exceeds the remaining amount of the original payment';
  END IF;

  INSERT INTO public.payments(
    invoice_id, amount, currency, entry_type, method, status,
    request_key, reverses_payment_id, notes, recorded_by, confirmed_at
  ) VALUES (
    v_original.invoice_id, p_amount, v_original.currency, 'refund', v_original.method, 'confirmed',
    p_request_key, p_payment_id, btrim(p_reason), auth.uid(), now()
  ) RETURNING * INTO v_refund;
  RETURN v_refund;
END;
$function$;
REVOKE ALL ON FUNCTION public.reverse_manual_payment(uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_manual_payment(uuid, numeric, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.invoice_payment_summaries(p_invoice_ids uuid[])
RETURNS TABLE(invoice_id uuid, paid_amount numeric, outstanding_amount numeric, payment_count bigint, display_status text, is_legacy_paid boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to view payment summaries' USING ERRCODE = '42501';
  END IF;
  IF p_invoice_ids IS NULL OR cardinality(p_invoice_ids) > 2000 THEN
    RAISE EXCEPTION 'Invalid invoice summary request';
  END IF;
  RETURN QUERY
    SELECT i.id,
      CASE WHEN i.status = 'void' THEN 0::numeric
        WHEN i.status = 'paid' AND count(p.id) FILTER (WHERE p.status = 'confirmed') = 0 THEN i.total
        ELSE greatest(coalesce(sum(CASE WHEN p.entry_type = 'payment' THEN p.amount ELSE -p.amount END)
          FILTER (WHERE p.status = 'confirmed'), 0), 0) END::numeric,
      CASE WHEN i.status = 'void' THEN 0::numeric
        WHEN i.status = 'paid' AND count(p.id) FILTER (WHERE p.status = 'confirmed') = 0 THEN 0::numeric
        ELSE greatest(i.total - coalesce(sum(CASE WHEN p.entry_type = 'payment' THEN p.amount ELSE -p.amount END)
          FILTER (WHERE p.status = 'confirmed'), 0), 0)::numeric END,
      count(p.id) FILTER (WHERE p.status = 'confirmed'),
      CASE WHEN i.status = 'void' THEN 'void'
        WHEN i.status = 'paid' AND count(p.id) FILTER (WHERE p.status = 'confirmed') = 0 THEN 'legacy_paid'
        WHEN coalesce(sum(CASE WHEN p.entry_type = 'payment' THEN p.amount ELSE -p.amount END)
          FILTER (WHERE p.status = 'confirmed'), 0) >= i.total THEN 'paid'
        WHEN coalesce(sum(CASE WHEN p.entry_type = 'payment' THEN p.amount ELSE -p.amount END)
          FILTER (WHERE p.status = 'confirmed'), 0) > 0 THEN 'partially_paid'
        ELSE 'unpaid' END,
      (i.status = 'paid' AND count(p.id) FILTER (WHERE p.status = 'confirmed') = 0)
    FROM public.invoices i
    LEFT JOIN public.payments p ON p.invoice_id = i.id
    WHERE i.id = ANY(p_invoice_ids)
    GROUP BY i.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.invoice_payment_summaries(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_payment_summaries(uuid[]) TO authenticated;

CREATE TABLE public.invoice_public_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  issued_by uuid REFERENCES public.users(id),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX invoice_public_links_invoice_idx ON public.invoice_public_links(invoice_id, issued_at DESC);
ALTER TABLE public.invoice_public_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_public_links FROM PUBLIC, anon, authenticated;
CREATE TRIGGER activity_audit_invoice_public_links
  AFTER INSERT OR UPDATE ON public.invoice_public_links
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

CREATE OR REPLACE FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE v_invoice public.invoices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to void invoices' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(p_reason), '') IS NULL OR length(p_reason) > 1000 THEN
    RAISE EXCEPTION 'Provide a void reason (up to 1000 characters)';
  END IF;
  SELECT * INTO v_invoice FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_invoice.status = 'void' THEN RETURN true; END IF;
  IF v_invoice.status = 'paid' OR EXISTS (SELECT 1 FROM public.payments WHERE invoice_id = p_invoice_id) THEN
    RAISE EXCEPTION 'Invoices with payment history cannot be voided; record a refund or reconcile the payment first';
  END IF;
  UPDATE public.invoices SET status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
    WHERE id = p_invoice_id;
  PERFORM set_config('carnix.atomic_invoice_write', 'true', true);
  UPDATE public.cases SET invoice_id = NULL WHERE invoice_id = p_invoice_id;
  UPDATE public.invoice_public_links SET revoked_at = now()
    WHERE invoice_id = p_invoice_id AND revoked_at IS NULL;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.void_invoice(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_invoice(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_invoice_public_link(p_invoice_id uuid, p_expires_at timestamptz DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, extensions
AS $function$
DECLARE
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to share invoices' USING ERRCODE = '42501';
  END IF;
  IF p_expires_at IS NOT NULL AND (p_expires_at <= now() OR p_expires_at > now() + interval '365 days') THEN
    RAISE EXCEPTION 'Link expiry must be in the future and within one year';
  END IF;
  PERFORM 1 FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE id = p_invoice_id AND status = 'void') THEN
    RAISE EXCEPTION 'Voided invoices cannot be shared';
  END IF;
  UPDATE public.invoice_public_links SET revoked_at = now()
    WHERE invoice_id = p_invoice_id AND revoked_at IS NULL;
  INSERT INTO public.invoice_public_links(invoice_id, token_hash, issued_by, expires_at)
    VALUES (p_invoice_id, extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), auth.uid(), p_expires_at);
  RETURN v_token;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_invoice_public_link(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_invoice_public_link(uuid, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_invoice_public_link(p_invoice_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operations() THEN
    RAISE EXCEPTION 'Management access is required to revoke invoice links' USING ERRCODE = '42501';
  END IF;
  UPDATE public.invoice_public_links SET revoked_at = now()
    WHERE invoice_id = p_invoice_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$function$;
REVOKE ALL ON FUNCTION public.revoke_invoice_public_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_invoice_public_link(uuid) TO authenticated;

-- Called only by the rate-limited public Edge Function using its server key.
-- The response intentionally omits invoice IDs, case IDs, patient data, and notes.
CREATE OR REPLACE FUNCTION public.resolve_public_invoice(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, extensions
AS $function$
DECLARE
  v_link public.invoice_public_links%ROWTYPE;
  v_invoice public.invoices%ROWTYPE;
  v_paid numeric(10,2);
  v_item_rows jsonb;
  v_settings jsonb := '{}'::jsonb;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  SELECT * INTO v_link FROM public.invoice_public_links
    WHERE token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256');
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_link.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'revoked'); END IF;
  IF v_link.expires_at IS NOT NULL AND v_link.expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  SELECT * INTO v_invoice FROM public.invoices WHERE id = v_link.invoice_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF v_invoice.status = 'void' THEN RETURN jsonb_build_object('status', 'void'); END IF;
  SELECT coalesce(sum(CASE WHEN entry_type = 'payment' THEN amount ELSE -amount END), 0)::numeric(10,2)
    INTO v_paid FROM public.payments WHERE invoice_id = v_invoice.id AND status = 'confirmed';
  IF v_invoice.status = 'paid' AND NOT EXISTS (SELECT 1 FROM public.payments WHERE invoice_id = v_invoice.id AND status = 'confirmed') THEN
    v_paid := v_invoice.total;
  END IF;
  v_paid := greatest(v_paid, 0);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'description', coalesce(description, 'Item'), 'quantity', quantity,
      'unit_price', unit_price, 'amount', amount
    ) ORDER BY id), '[]'::jsonb)
    INTO v_item_rows FROM public.invoice_items WHERE invoice_id = v_invoice.id;

  SELECT jsonb_build_object(
    'lab_name', coalesce(nullif(bank ->> 'name', ''), 'Creation Lab'),
    'bank_name', nullif(bank ->> 'name', ''),
    'account_name', nullif(bank ->> 'accountName', ''),
    'account_number', nullif(bank ->> 'accountNumber', ''),
    'ifsc', nullif(bank ->> 'ifsc', ''),
    'branch', nullif(bank ->> 'branch', ''),
    'upi_id', nullif(upi ->> 'id', ''),
    'phone', nullif(contact ->> 'phone', ''),
    'email', nullif(contact ->> 'email', ''),
    'address', nullif(contact ->> 'address', '')
  ) INTO v_settings FROM public.settings WHERE id = 1;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_paid >= v_invoice.total THEN 'paid'
      WHEN v_paid > 0 THEN 'partially_paid' ELSE 'unpaid' END,
    'invoice_number', v_invoice.invoice_number,
    'doctor_name', v_invoice.doctor_name,
    'start_date', v_invoice.start_date,
    'end_date', v_invoice.end_date,
    'total', v_invoice.total,
    'paid_amount', v_paid,
    'outstanding_amount', greatest(v_invoice.total - v_paid, 0),
    'items', v_item_rows,
    'lab', coalesce(v_settings, '{}'::jsonb)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.resolve_public_invoice(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_public_invoice(text) TO service_role;

-- Stop clients from toggling the legacy paid flag outside the payment ledger.
DROP POLICY IF EXISTS invoices_management_status_update ON public.invoices;
REVOKE UPDATE ON public.invoices FROM anon, authenticated;
REVOKE UPDATE (status, paid_at) ON public.invoices FROM anon, authenticated;

COMMIT;
