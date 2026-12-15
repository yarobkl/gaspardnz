import nodemailer from "nodemailer";
import { createHash, timingSafeEqual } from "node:crypto";
import getRawBody from "raw-body";
import calcomWebhook from "./_lib/calcom-webhook.js";
import { createClient } from "@supabase/supabase-js";
import { consumePersistentRateLimit, createTransporter, validateEnv } from "./send-email.js";
import { attemptShowroomNotice } from "./_lib/booking-notifications.js";
import { contactMailTransport } from "./_lib/contact-mail-transport.js";
import { processContactOutbox } from "./_lib/contact-mail-worker.js";
import { brandContactNotice } from "./_lib/customer-contact-receipt.js";
import { confirmFromLink, makeShowroomLink, readShowroomToken, showConfirmationPage } from "./_lib/showroom-confirmation-link.js";
import { readBookingMailStatus, readClientRequestMailStatus } from "./_lib/read-booking-mail-status.js";

import { normalizeRequestOrigin } from "../shared/request-origin.js";

export const config = { api: { bodyParser: false } };

const SUPABASE_URL = process.env.SUPABASE_URL || "https://imvjudhhtcdmtyhfhksm.supabase.co";
const clean = (value, max = 2000) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const json = (res, status, payload) => res.status(status).setHeader("Cache-Control", "no-store").json(payload);
const db = () => createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
const linkLaunch = () => Date.parse(process.env.GNZ_SHOWROOM_CONFIRM_LINK_FROM || "");
const linkSigningKey = () => linkLaunch() <= Date.now() ? process.env.GNZ_CLIENT_REQUEST_MAIL_TOKEN : null;

const showroomRecipients = () => ({
  from: process.env.EMAIL_FROM,
  to: process.env.GASPARD_BOOKING_EMAIL || "gaspardnz.contact@gmail.com",
  cc: process.env.ADMIN_BOOKING_EMAIL || "eliebakala@gmail.com",
});

async function logShowroomNotification(client, job, outcome) {
  if (!["sent", "failed", "uncertain"].includes(outcome.state)) return;
  const now = new Date().toISOString();
  const { error } = await client.from("email_messages").insert({
    provider: "smtp", recipient: showroomRecipients().to, subject: "Nouvelle demande showroom",
    template_key: "showroom_booking_request", booking_id: job.booking_id,
    status: outcome.state === "sent" ? "sent" : "failed",
    metadata: { cc_expected: true, attempts: job.attempts, outcome: outcome.state },
    provider_message_id: outcome.provider_message_id || null,
    sent_at: outcome.state === "sent" ? now : null,
    failed_at: outcome.state === "sent" ? null : now,
    error_message: outcome.last_error || null,
  });
  if (error) console.error("Booking email journal unavailable", error.code);
}

async function finishShowroomNotification(client, job, outcome) {
  const now = new Date();
  const { data, error } = await client.from("showroom_notification_outbox").update({
    ...outcome, claim_token: null, lease_until: null, updated_at: now.toISOString(),
    ...(outcome.state === "retry" ? { next_attempt_at: new Date(now.getTime() + 15 * 60 * 1000).toISOString() } : {}),
  }).eq("booking_id", job.booking_id).eq("state", "sending").eq("claim_token", job.claim_token)
    .select("booking_id").maybeSingle();
  if (error) throw error;
  if (data) await logShowroomNotification(client, job, outcome);
  return Boolean(data && outcome.state === "sent");
}

async function deliverShowroomNotification(client, job, bookingDetails) {
  const { data: row, error } = await client.from("bookings")
    .select("id,provider,status,starts_at,created_at,notes,metadata,leads(full_name,email,phone)")
    .eq("id", job.booking_id).maybeSingle();
  if (error) throw error;
  if (!row || row.provider !== "gaspardnz" || row.status !== "requested" || row.metadata?.internal_test === true) {
    return await finishShowroomNotification(client, job, { state: "skipped" });
  }
  const start = new Date(row.starts_at);
  const date = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long" }).format(start);
  const time = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(start);
  const ready = Boolean(process.env.EMAIL_FROM && process.env.EMAIL_PASSWORD && process.env.SMTP_HOST && process.env.SMTP_PORT);
  const transporter = ready ? nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT),
    secure: process.env.SMTP_SECURE === "true" || Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.EMAIL_FROM, pass: process.env.EMAIL_PASSWORD },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
  }) : null;
  const addresses = showroomRecipients();
  const transport = contactMailTransport(addresses.from, transporter ? () => transporter : null);
  const outcome = await attemptShowroomNotice({
    booking: { id: row.id, name: row.leads?.full_name, email: row.leads?.email, phone: row.leads?.phone,
      date, time, status: row.status, origin: row.metadata?.submission_origin, project: bookingDetails?.project, need: bookingDetails?.need || row.notes },
    job, addresses: { ...addresses, from: transport.from }, send: transport.send,
    confirmationLink: process.env.GNZ_CONTACT_RESEND_SMTP_KEY && Date.parse(row.created_at) >= linkLaunch()
      ? makeShowroomLink(row, linkSigningKey()) : null,
    brand: process.env.GNZ_CONTACT_RESEND_SMTP_KEY ? brandContactNotice : undefined,
  });
  return await finishShowroomNotification(client, job, outcome);
}

async function drainShowroomNotifications(client, bookingId = null, bookingDetails) {
  const { data: jobs, error } = await client.rpc("claim_showroom_notifications", { p_booking_id: bookingId, p_limit: bookingId ? 1 : 3 });
  if (error) throw error;
  const outcomes = await Promise.allSettled((jobs || []).map((job) => deliverShowroomNotification(client, job, bookingDetails)));
  if (outcomes.some((result) => result.status === "rejected")) console.error("Booking notification outbox unavailable");
  return { processed: outcomes.length, sent: outcomes.filter((result) => result.status === "fulfilled" && result.value).length };
}

async function runShowroomNotificationCron(req, res, client) {
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });
  const secret = process.env.CRON_SECRET;
  const digest = (value) => createHash("sha256").update(value).digest();
  const header = req.headers.authorization;
  if (!secret || typeof header !== "string" || !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
    return json(res, 401, { error: "Relance planifiée non autorisée" });
  }
  // An expired lease may have passed DATA before the function stopped.
  // Never resend an indeterminate delivery automatically.
  const expired = { state: "uncertain", last_error: "Envoi interrompu ; état à vérifier avant toute relance." };
  const { data, error } = await client.from("showroom_notification_outbox")
    .update({ ...expired, claim_token: null, lease_until: null, updated_at: new Date().toISOString() })
    .eq("state", "sending").lt("lease_until", new Date().toISOString())
    .select("booking_id,attempts");
  if (error) throw error;
  await Promise.all((data || []).map((job) => logShowroomNotification(client, job, expired)));
  return json(res, 200, await drainShowroomNotifications(client));
}

async function getAdmin(req, client) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data } = await client.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (!email) return null;
  const { data: access } = await client.from("admin_access").select("email,role,active").eq("email", email).eq("active", true).maybeSingle();
  return access && ["owner", "admin"].includes(access.role) ? access : null;
}

async function availability(req, res, client) {
  const isAdmin = Boolean(await getAdmin(req, client));
  if (req.method === "GET") {
    const from = clean(req.query?.from || new Date().toISOString().slice(0, 10), 10);
    const select = isAdmin ? "id,service_date,is_open,max_clients,slots,notes" : "id,service_date,is_open,max_clients,slots";
    const { data, error } = await client.from("booking_availability").select(select).gte("service_date", from).order("service_date");
    if (error) throw error;
    const { data: bookings, error: bookingsError } = await client.from("bookings").select("starts_at,status").in("status", ["requested", "confirmed"]).gte("starts_at", `${from}T00:00:00Z`);
    if (bookingsError) throw bookingsError;
    const counts = (bookings || []).reduce((map, booking) => {
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(booking.starts_at));
      map[date] = (map[date] || 0) + 1;
      return map;
    }, {});
    const rows = (data || []).map((item) => ({ ...item, booked_clients: counts[item.service_date] || 0, remaining_clients: Math.max(0, item.max_clients - (counts[item.service_date] || 0)) })).filter((item) => isAdmin || (item.is_open && item.remaining_clients > 0));
    return json(res, 200, { availability: rows });
  }
  if (req.method !== "POST" || !isAdmin) return json(res, 401, { error: "Session administrateur requise" });
  const body = req.body || {};
  const date = clean(body.service_date, 10);
  const maxClients = Number(body.max_clients);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(res, 400, { error: "Date invalide" });
  if (!Number.isInteger(maxClients) || maxClients < 1 || maxClients > 100) return json(res, 400, { error: "Nombre de clients invalide" });
  const slots = Array.isArray(body.slots) ? body.slots.map((slot) => clean(slot, 5)).filter((slot) => /^\d{2}:\d{2}$/.test(slot)).slice(0, 12) : [];
  if (!slots.length) return json(res, 400, { error: "Au moins un créneau est nécessaire" });
  const { data, error } = await client.from("booking_availability").upsert({ service_date: date, is_open: body.is_open !== false, max_clients: maxClients, slots, notes: clean(body.notes, 500) || null, updated_at: new Date().toISOString() }, { onConflict: "service_date" }).select().single();
  if (error) throw error;
  return json(res, 200, { availability: data });
}

async function requestBooking(req, res, client) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  const body = req.body || {};
  const fields = { full_name: clean(body.full_name, 160), email: clean(body.email, 320).toLowerCase(), phone: clean(body.phone, 80), project: clean(body.project, 160), need: clean(body.need, 1800), service_date: clean(body.service_date, 10), slot: clean(body.slot, 5) };
  if (!fields.full_name || !validEmail(fields.email) || !/^\d{4}-\d{2}-\d{2}$/.test(fields.service_date) || !/^\d{2}:\d{2}$/.test(fields.slot)) return json(res, 400, { error: "Merci de compléter les informations demandées" });
  const ip = clean(req.headers["x-forwarded-for"]?.split(",")[0] || req.socket?.remoteAddress || "unknown", 200);
  for (const rule of [{ key: `booking-ip:${ip}`, action: "booking_request_ip", limit: 6, windowSeconds: 600 }, { key: `booking-email:${fields.email}`, action: "booking_request_email", limit: 4, windowSeconds: 3600 }]) {
    const result = await consumePersistentRateLimit(client, rule);
    if (!result.ok) return json(res, 503, { error: "Protection anti-abus temporairement indisponible" });
    if (!result.allowed) return json(res, 429, { error: "Trop de demandes, réessayez plus tard" });
  }
  const origin = normalizeRequestOrigin(body.submission_origin);
  const args = { p_full_name: fields.full_name, p_email: fields.email, p_phone: fields.phone || null,
    p_project: fields.project || null, p_need: fields.need || null, p_service_date: fields.service_date, p_slot: fields.slot };
  let result = origin
    ? await client.rpc("create_attributed_showroom_booking", { ...args, p_origin: origin })
    : await client.rpc("create_showroom_booking_with_notification", args);
  // PGRST202 occurs before executing SQL. Do not retry on timeouts or unknown errors:
  // a booking might already have been saved and must not be duplicated.
  if (origin && result.error?.code === "PGRST202") {
    console.warn("Showroom origin migration unavailable; saving without guessed origin");
    result = await client.rpc("create_showroom_booking_with_notification", args);
  }
  const { data, error } = result;
  if (error) return json(res, 503, { error: "Demandes showroom temporairement indisponibles" });
  if (!data?.ok) return json(res, 409, { error: data?.error || "Ce créneau n’est plus disponible" });
  let notificationSent = false;
  try {
    notificationSent = (await drainShowroomNotifications(client, data.booking_id, fields)).sent === 1;
  } catch {
    // Une demande déjà enregistrée ne doit pas être dupliquée si le mail échoue.
    console.error("Booking notification unavailable");
  }
  return json(res, 200, { ok: true, booking_id: data.booking_id, notification_sent: notificationSent, message: "Votre demande a bien été enregistrée. Elle sera confirmée manuellement." });
}

async function notifyLinkConfirmation(row, client) {
  const start = new Date(row.starts_at);
  const date = start.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
  const time = start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const address = clean(process.env.SHOWROOM_ADDRESS || "", 500);
  const transport = contactMailTransport(undefined, null);
  const recipient = row.leads.email.trim().toLowerCase();
  const subject = `On vous attend au showroom GaspardNZ le ${date}`;
  const name = clean(row.leads.full_name, 160);
  const text = [
    name ? `Bonjour ${name},` : "Bonjour,",
    `Votre rendez-vous est confirmé. Gaspard vous accueillera au showroom le ${date} à ${time} (heure de Paris)${address ? `, à l’adresse suivante : ${address}.` : ". L’adresse vous sera communiquée directement par GaspardNZ."}`,
    "Ce sera l’occasion de parler de votre projet et de trouver ensemble ce qui vous ressemble.",
    "Un imprévu ou une question avant votre visite ? Écrivez-nous à gaspardnz.contact@gmail.com.",
    "À bientôt au showroom,",
  ].join("\n\n");
  let accepted = false, provider_message_id = null;
  try {
    const notice = brandContactNotice({ from: transport.from, to: recipient, subject, text });
    const disclaimer = "Message automatique. Merci de ne pas y répondre directement.";
    const result = await transport.send?.({ ...notice, text: notice.text + "\n\n" + disclaimer,
      html: notice.html + `<p style="color:#575055;font:13px system-ui">${disclaimer}</p>` });
    accepted = (result?.accepted || []).some((email) => String(email).toLowerCase() === recipient);
    provider_message_id = result?.messageId || null;
  } catch { /* Do not retry an uncertain SMTP transaction from a repeated click. */ }
  await client.from("email_messages").insert({
    provider: "smtp", recipient, subject, template_key: "showroom_booking_confirmed_link",
    booking_id: row.id, status: accepted ? "sent" : "failed", provider_message_id,
    ...(accepted ? { sent_at: new Date().toISOString() } : { failed_at: new Date().toISOString(), error_message: "Envoi de la confirmation non vérifié." }),
  });
  return accepted;
}

async function confirmBooking(req, res, client) {
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  if (!await getAdmin(req, client)) return json(res, 401, { error: "Session administrateur requise" });
  const bookingId = clean(req.body?.booking_id, 80);
  if (!bookingId) return json(res, 400, { error: "Réservation manquante" });
  const { data: booking, error: bookingError } = await client.from("bookings").select("id,status,starts_at,ends_at,title,notes,lead_id,leads(full_name,email,phone)").eq("id", bookingId).single();
  if (bookingError || !booking) return json(res, 404, { error: "Réservation introuvable" });
  const lead = booking.leads;
  if (!lead?.email) return json(res, 400, { error: "Le client n’a pas d’adresse email" });
  if (booking.status === "confirmed") return json(res, 200, { ok: true, booking: { id: booking.id, status: booking.status, starts_at: booking.starts_at, ends_at: booking.ends_at }, email_sent: false, already_confirmed: true });
  const { data: updated, error: updateError } = await client.from("bookings").update({ status: "confirmed", updated_at: new Date().toISOString() }).eq("id", bookingId).eq("status", "requested").select("id,status,starts_at,ends_at").maybeSingle();
  if (updateError) return json(res, 500, { error: "Impossible de confirmer la réservation" });
  if (!updated) return json(res, 409, { error: "Le statut du rendez-vous vient de changer." });
  const configured = Boolean(process.env.EMAIL_FROM && process.env.EMAIL_PASSWORD && process.env.SMTP_HOST && process.env.SMTP_PORT);
  if (configured) {
    try {
      const start = new Date(booking.starts_at);
      const date = start.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
      const time = start.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
      const address = clean(process.env.SHOWROOM_ADDRESS || "L’adresse du showroom vous sera communiquée directement par GaspardNZ.", 500);
      const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT), secure: process.env.SMTP_SECURE === "true" || Number(process.env.SMTP_PORT) === 465, auth: { user: process.env.EMAIL_FROM, pass: process.env.EMAIL_PASSWORD } });
      await transporter.sendMail({ from: process.env.EMAIL_FROM, to: lead.email, subject: "Votre rendez-vous GaspardNZ est confirmé", text: `Bonjour ${clean(lead.full_name, 160)},\n\nVotre rendez-vous avec GaspardNZ est confirmé.\n\nDate : ${date}\nHeure : ${time}\nLieu : ${address}\n\nPour toute question, répondez à cet email.\n\nGaspardNZ\nS’habiller autrement.` });
    } catch (emailError) { console.error("Confirmation email error", emailError); return json(res, 200, { ok: true, booking: updated, warning: "Rendez-vous confirmé, mais l’email n’a pas pu être envoyé.", email_sent: false }); }
  }
  return json(res, 200, { ok: true, booking: updated, email_sent: configured });
}

export default async function handler(req, res) {
  const queryRoute = clean(req.query?.route, 30);
  if (queryRoute === "showroom-confirm-link" && req.method === "GET") return showConfirmationPage(res);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json(res, 503, { error: "Service indisponible" });
  const client = db();
  try {
    if (queryRoute === "calcom-webhook") return await calcomWebhook(req, res);
    if (queryRoute === "mail-status") return await readBookingMailStatus(req, res, client, getAdmin);
    if (queryRoute === "contact-mail-status") return await readClientRequestMailStatus(req,res,client,getAdmin);
    if (queryRoute === "notifications-cron") return await runShowroomNotificationCron(req, res, client);
    if (req.method === "POST" && !req.body) {
      try {
        const raw = await getRawBody(req, { limit: "256kb" });
        req.body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
      } catch {
        return json(res, 400, { error: "Données de réservation invalides" });
      }
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return json(res, 400, { error: "Données de réservation invalides" });
      }
    }
    const route = queryRoute || clean(req.body?.route, 30);
    if (route === "showroom-confirm-link") {
      if (req.method !== "POST") return json(res, 405, { error: "Méthode non autorisée." });
      if (req.headers.origin !== "https://gaspardnz.style") return json(res, 403, { error: "Ouvrez le lien depuis le site officiel." });
      const claims = readShowroomToken(req.body?.token, linkSigningKey());
      if (!claims) return json(res, 400, { error: "Lien invalide ou expiré." });
      if (!process.env.GNZ_CONTACT_RESEND_SMTP_KEY) return json(res, 503, { error: "L’envoi de la confirmation est temporairement indisponible." });
      const { status, ...payload } = await confirmFromLink(client, claims, (row) => notifyLinkConfirmation(row, client));
      return json(res, status, payload);
    }
    if (route === "contact-mail-worker") {
      const addresses = showroomRecipients();
      const { from, send } = contactMailTransport(addresses.from, validateEnv() ? createTransporter : null);
      return await processContactOutbox(req,res,client,{
        addresses:{ ...addresses, from },webhookSecret:process.env.GNZ_CLIENT_REQUEST_MAIL_TOKEN,
        send,
        customerReceiptKey:process.env.GNZ_CONTACT_RESEND_SMTP_KEY,
      });
    }
    if (route === "availability") return await availability(req, res, client);
    if (route === "request") return await requestBooking(req, res, client);
    if (route === "confirm") return await confirmBooking(req, res, client);
    return json(res, 404, { error: "Route de réservation inconnue" });
  } catch (error) {
    console.error("Booking API error", error);
    return json(res, 500, { error: "Erreur interne du service de réservation" });
  }
}
