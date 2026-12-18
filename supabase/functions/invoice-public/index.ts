import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store, private",
  "Referrer-Policy": "no-referrer",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json", ...extra },
});

// Per-isolate rate limits are a best-effort abuse layer; Supabase's edge/API
// limits remain the outer boundary. Never log tokens or invoice payloads.
const windows = new Map<string, { start: number; count: number }>();
function allow(key: string, limit: number, now = Date.now()) {
  const entry = windows.get(key);
  if (!entry || now - entry.start >= 60_000) {
    if (!entry && windows.size >= 4000) return false;
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
function trimWindows(now = Date.now()) {
  if (windows.size < 4000) return;
  for (const [key, value] of windows) if (now - value.start >= 60_000) windows.delete(key);
  // When the map is saturated, unseen keys are denied by allow() until entries expire.
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST, OPTIONS" });
  const now = Date.now();
  trimWindows(now);
  const ip = request.headers.get("cf-connecting-ip")
    || request.headers.get("x-real-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "unknown";
  if (!allow(`ip:${ip}`, 30, now)) return json({ error: "Too many requests. Try again shortly." }, 429, { "Retry-After": "60" });
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 2048) return json({ error: "Request is too large" }, 413);

  let body: { token?: unknown };
  try { body = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const token = typeof body.token === "string" ? body.token : "";
  if (!/^(?:[a-f0-9]{24}|[a-f0-9]{64})$/.test(token)) return json({ status: "invalid" }, 404);
  const fingerprint = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenKey = [...new Uint8Array(fingerprint)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (!allow(`token:${tokenKey}`, 12, now)) return json({ error: "This link has received too many requests. Try again shortly." }, 429, { "Retry-After": "60" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Invoice sharing is temporarily unavailable" }, 503);
  const service = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: allowed, error: rateError } = await service.rpc("check_public_invoice_link_rate", { p_token: token });
  if (rateError) return json({ error: "Invoice sharing is temporarily unavailable" }, 503);
  if (!allowed) {
    const { data: state, error: stateError } = await service.rpc("resolve_public_invoice", { p_token: token });
    if (stateError) return json({ error: "Invoice sharing is temporarily unavailable" }, 503);
    if (state?.status === "invalid") return json({ status: "invalid" }, 404);
    if (["expired", "revoked", "void"].includes(state?.status)) return json({ status: state.status }, 410);
    return json({ error: "This link has reached its request limit. Try again shortly." }, 429, { "Retry-After": "60" });
  }
  const { data, error } = await service.rpc("resolve_public_invoice", { p_token: token });
  if (error) return json({ error: "Invoice sharing is temporarily unavailable" }, 503);
  const status = data?.status;
  if (status === "invalid") return json({ status: "invalid" }, 404);
  if (status === "expired" || status === "revoked" || status === "void") return json({ status }, 410);
  if (!data || !["paid", "partially_paid", "unpaid"].includes(status)) return json({ status: "invalid" }, 404);
  data.lab = { ...(data.lab || {}), lab_name: "CARNIX Smile Studio" };
  return json(data, 200);
});
