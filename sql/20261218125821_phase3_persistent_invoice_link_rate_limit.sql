-- Persist per-link public access throttles so Edge Function cold starts do not reset them.
BEGIN;

ALTER TABLE public.invoice_public_links
  ADD COLUMN access_window timestamptz,
  ADD COLUMN access_count integer NOT NULL DEFAULT 0 CHECK (access_count >= 0);

DROP TRIGGER IF EXISTS activity_audit_invoice_public_links ON public.invoice_public_links;
CREATE TRIGGER activity_audit_invoice_public_links_insert
  AFTER INSERT ON public.invoice_public_links
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();
CREATE TRIGGER activity_audit_invoice_public_links_state
  AFTER UPDATE OF revoked_at, expires_at ON public.invoice_public_links
  FOR EACH ROW EXECUTE FUNCTION public.capture_activity_audit();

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
  IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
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

COMMIT;
