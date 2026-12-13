import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const allowedOrigins = new Set([
  "https://gaspardnz.style",
  "https://www.gaspardnz.style",
  "https://gaspardnz.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (v: unknown, max = 500) => typeof v === "string" ? v.trim().slice(0, max) : "";
const email = (v: unknown) => {
  const value = text(v, 254).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : "";
};
const uuid = (v: unknown) => typeof v === "string" && uuidRe.test(v) ? v : null;

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && isAllowedOrigin(origin) ? origin : "https://gaspardnz.style",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
}

function isAllowedOrigin(origin: string) {
  if (allowedOrigins.has(origin)) return true;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host.endsWith(".vercel.app") && host.includes("gaspardnz");
  } catch {
    return false;
  }
}

async function sha256(value: string) {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function consumeRateLimit(req: Request, action: string, limit: number, windowSeconds: number) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("cf-connecting-ip") || "unknown";
  const salt = SERVICE_ROLE_KEY.slice(-24);
  const keyHash = await sha256(`${salt}:${ip}`);
  const { data, error } = await supabase.rpc("consume_public_rate_limit", {
    p_key_hash: keyHash,
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return Boolean(data);
}

async function ensureTracking(payload: Record<string, unknown>) {
  const visitorId = uuid(payload.visitor_id);
  const sessionId = uuid(payload.session_id);
  const source = text(payload.source, 120) || null;
  const medium = text(payload.medium, 120) || null;
  const campaign = text(payload.campaign, 160) || null;
  const referrer = text(payload.referrer, 500) || null;
  const landingPage = text(payload.landing_page, 500) || null;
  if (visitorId) {
    await supabase.from("visitors").upsert({
      id: visitorId,
      last_seen_at: new Date().toISOString(),
      first_source: source,
      first_medium: medium,
      first_campaign: campaign,
      first_referrer: referrer,
      first_landing_page: landingPage,
    }, { onConflict: "id", ignoreDuplicates: true });
    await supabase.from("visitors").update({ last_seen_at: new Date().toISOString() }).eq("id", visitorId);
  }
  if (sessionId) {
    await supabase.from("sessions").upsert({
      id: sessionId,
      visitor_id: visitorId,
      source,
      medium,
      campaign,
      referrer,
      landing_page: landingPage,
      device_type: text(payload.device_type, 60) || null,
    }, { onConflict: "id", ignoreDuplicates: true });
  }
  return { visitorId, sessionId, source, medium, campaign };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const headers = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
  if (origin && !isAllowedOrigin(origin)) return new Response(JSON.stringify({ error: "Origin not allowed" }), { status: 403, headers });

  try {
    const body = await req.json();
    const type = text(body?.type, 50);
    const payload = (body?.payload && typeof body.payload === "object") ? body.payload as Record<string, unknown> : {};
    const limits: Record<string, [number, number]> = {
      analytics_event: [180, 60],
      lead: [8, 900],
      partner_contact: [8, 900],
      booking_request: [8, 900],
    };
    if (!limits[type]) return new Response(JSON.stringify({ error: "Unsupported event type" }), { status: 400, headers });
    const [limit, windowSeconds] = limits[type];
    if (!(await consumeRateLimit(req, type, limit, windowSeconds))) {
      return new Response(JSON.stringify({ error: "Too many requests" }), { status: 429, headers });
    }

    // Compatibility with already installed iPhones: a navigation click is not a booking.
    if (type === "booking_request" && text(payload.request_type, 120) === "booking_intent") {
      return new Response(JSON.stringify({ ok: true, ignored: true }), { status: 200, headers });
    }

    const tracking = await ensureTracking(payload);

    if (type === "analytics_event") {
      const eventName = text(payload.event_name, 100);
      if (!eventName) return new Response(JSON.stringify({ error: "event_name required" }), { status: 400, headers });
      const { error } = await supabase.from("analytics_events").insert({
        visitor_id: tracking.visitorId,
        session_id: tracking.sessionId,
        event_name: eventName,
        page_path: text(payload.page_path, 500) || null,
        source: tracking.source,
        medium: tracking.medium,
        campaign: tracking.campaign,
        entity_type: text(payload.entity_type, 80) || null,
        entity_id: text(payload.entity_id, 160) || null,
        metadata: (payload.metadata && typeof payload.metadata === "object") ? payload.metadata : {},
      });
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers });
    }

    if (type === "lead") {
      const mail = email(payload.email);
      const phone = text(payload.phone, 40);
      const fullName = text(payload.full_name, 160);
      if (!mail && !phone) return new Response(JSON.stringify({ error: "Email or phone required" }), { status: 400, headers });
      const { data: lead, error } = await supabase.from("leads").insert({
        visitor_id: tracking.visitorId,
        session_id: tracking.sessionId,
        full_name: fullName || null,
        email: mail || null,
        phone: phone || null,
        request_type: text(payload.request_type, 120) || null,
        message: text(payload.message, 3000) || null,
        source: tracking.source || text(payload.source, 120) || "site",
        channel: text(payload.channel, 80) || "form",
        campaign: tracking.campaign,
        metadata: (payload.metadata && typeof payload.metadata === "object") ? payload.metadata : {},
      }).select("id").single();
      if (error) throw error;
      await supabase.from("activity_log").insert({ event_type: "lead_created", entity_type: "lead", entity_id: lead.id, title: "Nouvelle demande reçue", description: fullName || mail || phone });
      return new Response(JSON.stringify({ ok: true, id: lead.id }), { status: 201, headers });
    }

    if (type === "partner_contact") {
      const mail = email(payload.email);
      const phone = text(payload.phone, 40);
      const fullName = text(payload.full_name, 160);
      if (!fullName || (!mail && !phone)) return new Response(JSON.stringify({ error: "Name and contact required" }), { status: 400, headers });
      let partnerId: string | null = uuid(payload.partner_id);
      if (!partnerId && text(payload.partner_slug, 160)) {
        const { data } = await supabase.from("partners").select("id").eq("slug", text(payload.partner_slug, 160)).maybeSingle();
        partnerId = data?.id || null;
      }
      const { data: lead, error: leadError } = await supabase.from("leads").insert({
        visitor_id: tracking.visitorId,
        session_id: tracking.sessionId,
        full_name: fullName,
        email: mail || null,
        phone: phone || null,
        request_type: "partner_contact",
        message: text(payload.message, 3000) || null,
        source: tracking.source || "site",
        channel: "partner",
        campaign: tracking.campaign,
        metadata: {
          partner_id: partnerId, partner_slug: text(payload.partner_slug, 160) || null,
          ...(["ios", "android", "web"].includes(String((payload.metadata as Record<string, unknown> | null)?.submission_origin))
            ? { submission_origin: (payload.metadata as Record<string, unknown>).submission_origin } : {}),
          ...(text((payload.metadata as Record<string, unknown> | null)?.event_type, 120) ? { event_type: text((payload.metadata as Record<string, unknown>).event_type, 120) } : {}),
          ...(text((payload.metadata as Record<string, unknown> | null)?.event_date, 40) ? { event_date: text((payload.metadata as Record<string, unknown>).event_date, 40) } : {}),
        },
      }).select("id").single();
      if (leadError) throw leadError;
      const { data: contact, error } = await supabase.from("partner_contacts").insert({
        partner_id: partnerId,
        visitor_id: tracking.visitorId,
        full_name: fullName,
        email: mail || null,
        phone: phone || null,
        message: text(payload.message, 3000) || null,
        lead_id: lead.id,
      }).select("id").single();
      if (error) throw error;
      await supabase.from("activity_log").insert({ event_type: "partner_contact_created", entity_type: "partner_contact", entity_id: contact.id, title: "Nouvelle demande partenaire", description: fullName });
      return new Response(JSON.stringify({ ok: true, id: contact.id, lead_id: lead.id }), { status: 201, headers });
    }

    const mail = email(payload.email);
    const phone = text(payload.phone, 40);
    const fullName = text(payload.full_name, 160);
    let leadId = uuid(payload.lead_id);
    if (!leadId && (mail || phone)) {
      const { data: lead, error: leadError } = await supabase.from("leads").insert({
        visitor_id: tracking.visitorId,
        session_id: tracking.sessionId,
        full_name: fullName || null,
        email: mail || null,
        phone: phone || null,
        request_type: text(payload.request_type, 120) || "booking",
        source: tracking.source || "site",
        channel: "booking",
        campaign: tracking.campaign,
      }).select("id").single();
      if (leadError) throw leadError;
      leadId = lead.id;
    }
    const { data: booking, error } = await supabase.from("bookings").insert({
      lead_id: leadId,
      visitor_id: tracking.visitorId,
      status: "requested",
      provider: text(payload.provider, 80) || "site",
      title: text(payload.title, 200) || "Demande de rendez-vous",
      source: tracking.source || "site",
      metadata: (payload.metadata && typeof payload.metadata === "object") ? payload.metadata : {},
    }).select("id").single();
    if (error) throw error;
    await supabase.from("activity_log").insert({ event_type: "booking_requested", entity_type: "booking", entity_id: booking.id, title: "Nouvelle demande de rendez-vous", description: fullName || mail || phone || null });
    return new Response(JSON.stringify({ ok: true, id: booking.id, lead_id: leadId }), { status: 201, headers });
  } catch (error) {
    console.error("public-event error", error instanceof Error ? error.message : "unknown");
    return new Response(JSON.stringify({ error: "Unable to process request" }), { status: 500, headers });
  }
});
