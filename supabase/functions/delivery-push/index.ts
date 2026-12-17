import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer[ ]+/i, "");
  if (!token) return json({ error: "Sign in to continue" }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("DELIVERY_VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("DELIVERY_VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("DELIVERY_VAPID_SUBJECT") || "https://github.com/YugalDoddamani/CARNIX";
  if (!url || !serviceKey || !publicKey || !privateKey) return json({ error: "Delivery push is not configured yet" }, 503);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Your session is invalid" }, 401);
  const userId = authData.user.id;
  const { data: profile, error: profileError } = await admin.from("users").select("role").eq("id", userId).maybeSingle();
  if (profileError || !profile) return json({ error: "User profile was not found" }, 403);

  let input: { action?: string; run_id?: string };
  try { input = await request.json(); } catch { return json({ error: "Invalid request body" }, 400); }
  if (input.action === "config") {
    if (profile.role !== "delivery_agent") return json({ error: "Push setup is for Delivery Agent accounts" }, 403);
    return json({ public_key: publicKey });
  }
  if (!["notify", "notify_pickup"].includes(input.action || "") || !input.run_id) return json({ error: "Unknown push action" }, 400);
  if (!["admin", "management", "dispatcher"].includes(profile.role)) return json({ error: "Delivery management access is required" }, 403);

  const { data: run, error: runError } = await admin.from("delivery_runs")
    .select("id,agent_id,delivery_date,status")
    .eq("id", input.run_id).maybeSingle();
  if (runError || !run) return json({ error: "Delivery run was not found" }, 404);
  const { data: agent, error: agentError } = await admin.from("users").select("role").eq("id", run.agent_id).maybeSingle();
  if (agentError || agent?.role !== "delivery_agent") return json({ error: "Assigned agent is not valid" }, 409);
  const { data: subscriptions, error: subscriptionError } = await admin.from("delivery_push_subscriptions")
    .select("endpoint,p256dh,auth").eq("user_id", run.agent_id);
  if (subscriptionError) return json({ error: "Could not load the agent's push subscriptions" }, 500);
  if (!subscriptions?.length) return json({ sent: 0, message: "The agent has not enabled push notifications on a device yet." });

  webpush.setVapidDetails(subject, publicKey, privateKey);
  const isPickupUpdate = input.action === "notify_pickup";
  const payload = JSON.stringify({
    title: isPickupUpdate ? "New clinic pickup added" : "New route assigned",
    body: isPickupUpdate ? "Your delivery route was updated with a new clinic pickup. Open CARNIX to view the stop." : "Open CARNIX to view your delivery and pickup stops.",
    url: "/app.html#/delivery",
  });
  let sent = 0;
  let failed = 0;
  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload, { TTL: 300 });
      sent += 1;
    } catch (error) {
      failed += 1;
      const statusCode = Number((error as { statusCode?: number }).statusCode);
      if (statusCode === 404 || statusCode === 410) {
        await admin.from("delivery_push_subscriptions").delete().eq("endpoint", subscription.endpoint);
      }
    }
  }));
  return json({ sent, failed, message: sent ? "Push notification sent" : "No device accepted the push notification" });
});
