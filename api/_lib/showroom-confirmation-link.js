import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ROOT = "/api/booking?route=showroom-confirm-link";
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_AGE = 48 * 60 * 60 * 1000;
const enabled = (key) => typeof key === "string" && key.length >= 32;
const sign = (key, payload) => createHmac("sha256", key).update("gaspardnz:showroom-confirm:v1:").update(payload).digest();

export function makeShowroomLink({ id, starts_at, status, provider }, key, now = Date.now()) {
  const start = Date.parse(starts_at);
  if (!enabled(key) || !UUID.test(id) || status !== "requested" || provider !== "gaspardnz" || !(start > now)) return null;
  const body = Buffer.from(JSON.stringify([id, start, Math.min(start, now + MAX_AGE)])).toString("base64url");
  return "https://gaspardnz.style" + ROOT + "#" + body + "." + sign(key, body).toString("base64url");
}

export function readShowroomToken(token, key, now = Date.now()) {
  if (!enabled(key) || typeof token !== "string" || !/^[A-Za-z0-9_-]{1,250}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [body, signature] = token.split(".");
  const expected = sign(key, body).toString("base64url");
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const [id, start, expiry] = JSON.parse(Buffer.from(body, "base64url"));
    if (!UUID.test(id) || !Number.isSafeInteger(start) || !Number.isSafeInteger(expiry) ||
      expiry <= now || start < expiry || expiry > now + MAX_AGE) return null;
    return { id, start };
  } catch { return null; }
}

export function showConfirmationPage(res) {
  const nonce = randomBytes(18).toString("base64");
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.status(200).send('<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Confirmer un rendez-vous | GaspardNZ</title><style nonce="' + nonce + '">body{margin:0;background:#f8f2ed;color:#2a2525;font:16px/1.55 system-ui}main{box-sizing:border-box;max-width:620px;margin:9vh auto;padding:32px}button{background:#6f233d;color:white;border:0;border-radius:8px;font:inherit;font-weight:600;min-height:48px;padding:8px 20px}button:disabled{opacity:.55}small{letter-spacing:.13em;text-transform:uppercase}</style></head><body><main><small>GaspardNZ · Showroom</small><h1>Confirmer ce rendez-vous ?</h1><p>Vérifiez le créneau dans le mail. Le client ne sera prévenu qu’après votre validation ci-dessous.</p><button id="confirm" type="button" disabled>Confirmer le rendez-vous</button><p id="status" role="status"></p><noscript>Activez JavaScript pour valider depuis ce lien.</noscript></main><script nonce="' + nonce + '">' +
    'const t=location.hash.slice(1),b=document.getElementById("confirm"),s=document.getElementById("status");history.replaceState(null,"",location.pathname+location.search);if(!t){s.textContent="Ouvrez à nouveau le lien personnel reçu par e-mail."}else{b.disabled=false;b.addEventListener("click",async()=>{b.disabled=true;s.textContent="Confirmation en cours…";try{const r=await fetch(' + JSON.stringify(ROOT) +
    ',{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:t})});const j=await r.json();s.textContent=j.message||j.error||"Confirmation indisponible.";if(r.status>=500)b.disabled=false}catch{s.textContent="Connexion interrompue. Vérifiez le statut avant de réessayer.";b.disabled=false}})}</script></body></html>');
}

export async function confirmFromLink(client, claims, notify, now = Date.now()) {
  const { data: row, error } = await client.from("bookings").select("id,provider,status,starts_at,ends_at,lead_id,leads(full_name,email)").eq("id", claims.id).maybeSingle();
  if (error) return { status: 503, error: "La réservation est temporairement inaccessible." };
  if (!row || row.provider !== "gaspardnz" || Date.parse(row.starts_at) !== claims.start || claims.start <= now) {
    return { status: 409, error: "Ce créneau n’est plus confirmable avec ce lien." };
  }
  if (row.status === "confirmed") return { status: 200, message: "Ce rendez-vous est déjà confirmé. Aucun e-mail supplémentaire n’a été envoyé." };
  if (row.status !== "requested") return { status: 409, error: "Ce rendez-vous n’est plus en attente." };
  if (!/^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(row.leads?.email || "")) return { status: 409, error: "Le client n’a pas d’adresse e-mail valide. Contactez-le directement." };
  const result = await client.from("bookings").update({ status: "confirmed", updated_at: new Date(now).toISOString() })
    .eq("id", row.id).eq("provider", "gaspardnz").eq("status", "requested").eq("starts_at", row.starts_at)
    .select("id").maybeSingle();
  if (result.error) return { status: 503, error: "La confirmation n’a pas pu être enregistrée." };
  if (!result.data) return { status: 409, error: "La demande vient de changer. Aucun e-mail n’a été envoyé par ce clic." };
  const accepted = await notify(row).catch(() => false);
  return { status: 200, message: accepted ? "Rendez-vous confirmé. L’e-mail de confirmation a été accepté pour envoi." : "Rendez-vous confirmé. L’envoi de l’e-mail n’a pas pu être vérifié. Prévenez le client directement." };
}
