import { Capacitor, CapacitorHttp } from "@capacitor/core";

const origin = "https://gaspardnz.style";
const paths = {
  whatsapp: "/api/notify-whatsapp-contact",
  partner: "/api/send-email",
};

export const usesNativeNotificationTransport = () => Capacitor.isNativePlatform();

export async function postNotification(kind, body) {
  const path = paths[kind];
  if (!Object.hasOwn(paths, kind)) throw new TypeError("Notification inconnue");
  const headers = { "Content-Type": "application/json" };
  let status, payload;
  if (usesNativeNotificationTransport()) {
    // The app bundle is local; use the same explicitly named first-party API
    // and request origin as the website, without weakening server checks.
    const response = await CapacitorHttp.request({
      url: origin + path, method: "POST", data: body,
      headers: { ...headers, Origin: origin }, connectTimeout: 10000, readTimeout: 20000,
    });
    status = response.status;
    if (typeof response.data === "string") {
      try { payload = JSON.parse(response.data); } catch { payload = null; }
    } else payload = response.data;
  } else {
    const response = await fetch(path, { method: "POST", headers, body: JSON.stringify(body), keepalive: kind === "whatsapp" });
    status = response.status;
    payload = await response.json().catch(() => null);
    if (!status && response.ok) status = 200;
  }
  if (status < 200 || status >= 300 || payload?.success !== true) {
    throw new Error(payload?.error || "Le serveur n’a pas confirmé l’envoi.");
  }
  return payload;
}
