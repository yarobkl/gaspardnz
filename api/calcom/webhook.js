import getRawBody from "raw-body";
import { adminDb, createTransporter } from "../send-email.js";
import { parseCalComEvent, validCalComSignature } from "../_lib/calcom-event.js";
import { notifyBookingTeam } from "../_lib/booking-notifications.js";

export const config = { api: { bodyParser: false } };
const zone = { timeZone: "Europe/Paris" };

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const { CALCOM_WEBHOOK_SECRET: secret, CALCOM_EVENT_TYPE: eventType, EMAIL_FROM: from, GASPARD_BOOKING_EMAIL: to, ADMIN_BOOKING_EMAIL: cc } = process.env;
  const db = adminDb();
  if (!secret || !eventType || !db || !to || !cc) return res.status(503).json({ error: "Booking integration not configured" });
  let raw;
  try { raw = await getRawBody(req, { limit: "256kb" }); }
  catch { return res.status(400).json({ error: "Invalid request body" }); }
  if (!validCalComSignature(raw, req.headers["x-cal-signature-256"], secret)) return res.status(401).json({ error: "Invalid signature" });
  let event;
  try { event = parseCalComEvent(JSON.parse(raw.toString("utf8")), eventType); }
  catch { return res.status(400).json({ error: "Invalid booking event" }); }
  if (!event) return res.status(200).json({ ok: true, ignored: true });
  const { data, error } = await db.rpc("ingest_calcom_booking", {
    p_uid: event.uid, p_status: event.status, p_event_at: event.eventAt, p_starts_at: event.start, p_ends_at: event.end,
    p_name: event.name, p_email: event.email, p_prior_uid: event.priorUid,
  });
  if (error) {
    console.error("Cal.com booking import failed", error.code);
    return res.status(500).json({ error: "Booking import failed" });
  }
  if (!data?.notify) return res.status(200).json({ ok: true });
  const date = new Date(event.start);
  const ready = Boolean(from && process.env.EMAIL_PASSWORD && process.env.SMTP_HOST && process.env.SMTP_PORT);
  let notificationSent = false;
  try {
    const transporter = ready ? createTransporter() : null;
    notificationSent = await notifyBookingTeam({
      booking: { ...event, date: date.toLocaleDateString("fr-FR", zone), time: date.toLocaleTimeString("fr-FR", { ...zone, hour: "2-digit", minute: "2-digit" }) },
      addresses: { from, to, cc },
      send: transporter ? (message) => transporter.sendMail(message) : null,
      record: async (result) => {
        const now = new Date().toISOString();
        const { error: logError } = await db.from("email_messages").insert({
          provider: "smtp", recipient: to, subject: "Rendez-vous showroom Cal.com", template_key: "showroom_calcom_booking",
          metadata: { booking_id: data.booking_id, cc_expected: true },
          sent_at: result.status === "sent" ? now : null, failed_at: result.status === "failed" ? now : null, ...result,
        });
        if (logError) console.error("Cal.com delivery log failed", logError.code);
      },
    });
  } catch {
    console.error("Cal.com notification unavailable");
  }
  return res.status(200).json({ ok: true, notification_sent: notificationSent });
}
