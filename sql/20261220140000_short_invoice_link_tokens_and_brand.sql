-- New invoice links use a compact 96-bit URL token; existing 256-bit links remain valid.
-- Public invoice branding is normalized to the studio's customer-facing name.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_invoice_public_link(p_invoice_id uuid, p_expires_at timestamptz DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, extensions
AS $function$
DECLARE
  v_token text := encode(extensions.gen_random_bytes(12), 'hex');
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

CREATE OR REPLACE FUNCTION public.check_public_invoice_link_rate(p_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $function$
DECLARE
  v_bucket timestamptz := date_trunc('minute', now());
  v_link_id uuid;
BEGIN
  IF p_token IS NULL OR p_token !~ '^([a-f0-9]{24}|[a-f0-9]{64})$' THEN RETURN false; END IF;
  UPDATE public.invoice_public_links
    SET access_count = CASE
      WHEN access_window IS NULL OR access_window < v_bucket THEN 1
      ELSE access_count + 1
    END,
    access_window = v_bucket
    WHERE token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256')
      AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
      AND (access_window IS NULL OR access_window < v_bucket OR access_count < 20)
    RETURNING id INTO v_link_id;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.check_public_invoice_link_rate(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_public_invoice_link_rate(text) TO service_role;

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
  IF p_token IS NULL OR p_token !~ '^([a-f0-9]{24}|[a-f0-9]{64})$' THEN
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
    'lab_name', 'CARNIX Smile Studio',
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

COMMIT;
