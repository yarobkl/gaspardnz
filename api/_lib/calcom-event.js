import { createHmac, timingSafeEqual } from "node:crypto";

export function validCalComSignature(body, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function parseCalComEvent(event, eventType) {
  const { triggerEvent, payload = {}, createdAt } = event ?? {};
  const statuses = { BOOKING_REQUESTED: "requested", BOOKING_CREATED: "confirmed", BOOKING_RESCHEDULED: "confirmed", BOOKING_CANCELLED: "cancelled" };
  if (!Object.hasOwn(statuses, triggerEvent)) return null;
  const match = /^\d+$/.test(eventType || "") ? String(payload.eventTypeId ?? payload.eventType?.id ?? "") : String(payload.type ?? payload.eventType?.slug ?? "");
  if (!eventType || match !== String(eventType)) return null;
  const { uid, startTime, endTime, attendees, rescheduleUid } = payload;
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(uid)) throw new Error("Missing booking identifier");
  const status = statuses[triggerEvent];
  const stamp = Date.parse(createdAt);
  const start = Date.parse(startTime), end = Date.parse(endTime);
  if (!Number.isFinite(stamp) || (status !== "cancelled" && !(Number.isFinite(start) && Number.isFinite(end) && end > start))) throw new Error("Invalid booking dates");
  const attendee = Array.isArray(attendees) ? attendees[0] : null;
  const email = String(attendee?.email ?? "").trim().toLowerCase();
  if (status !== "cancelled" && (!attendee?.name || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error("Invalid attendee");
  return {
    uid, status, eventAt: new Date(stamp).toISOString(),
    start: Number.isFinite(start) ? new Date(start).toISOString() : null,
    end: Number.isFinite(end) ? new Date(end).toISOString() : null,
    name: String(attendee?.name ?? "").trim().slice(0, 160), email,
    priorUid: typeof rescheduleUid === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(rescheduleUid) && rescheduleUid !== uid ? rescheduleUid : null,
  };
}
