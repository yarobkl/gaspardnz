import { Capacitor, CapacitorHttp } from "@capacitor/core";

import { currentSubmissionOrigin } from "./submissionOrigin.js";

const BOOKING_API_PATH = "/api/booking";
const GNZ_ORIGIN = "https://gaspardnz.style";

function decodeNativeResponse(data) {
  if (typeof data !== "string") return data || {};
  try { return JSON.parse(data); } catch { return {}; }
}

async function callBookingAPI(route, values, unavailableMessage) {
  const path = `${BOOKING_API_PATH}?route=${route}`;
  const method = values ? "POST" : "GET";
  const headers = values ? { "Content-Type": "application/json" } : {};
  let status, payload;
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({ url: `${GNZ_ORIGIN}${path}`, method, headers, ...(values ? { data: values } : {}), connectTimeout: 10000, readTimeout: 20000 });
    status = response.status;
    payload = decodeNativeResponse(response.data);
  } else {
    const response = await fetch(path, { method, headers, ...(values ? { body: JSON.stringify(values) } : {}) });
    status = response.status;
    payload = await response.json().catch(() => ({}));
  }
  if (status < 200 || status >= 300) throw new Error(payload?.error || unavailableMessage);
  return payload;
}

export async function listBookingAvailability() {
  const payload = await callBookingAPI("availability", null, "Disponibilités indisponibles");
  return payload.availability || [];
}

export async function requestBooking(values) {
  return callBookingAPI("request", { ...values, submission_origin: currentSubmissionOrigin() }, "Impossible d’envoyer la demande");
}
