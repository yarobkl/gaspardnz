import { requestOriginLabel } from "../../shared/request-origin.js";

const safe = (value, limit = 160) => String(value ?? "").replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, limit);

export function bookingNotice(booking, { from, to, cc }) {
  const name = safe(booking.name) || "Non précisé";
  const confirmed = booking.status === "confirmed";
  const bookingLink = !confirmed && booking.status === "requested" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(booking.id || "")
    ? new URL(`/admin/bookings?booking=${encodeURIComponent(booking.id)}`, "https://gaspardnz.style").href : null;
  return {
    from, to, cc,
    ...(booking.email ? { replyTo: safe(booking.email, 320) } : {}),
    subject: `${confirmed ? "Rendez-vous showroom confirmé" : "Nouvelle demande showroom"} : ${name}`,
    text: [
      `Nom et prénom : ${name}`,
      `Origine : ${requestOriginLabel(booking.origin) || "Non précisée"}`,
      `E-mail : ${safe(booking.email, 320) || "Non renseigné"}`,
      `Téléphone : ${safe(booking.phone, 80) || "Non renseigné"}`,
      `Date : ${safe(booking.date)}`,
      `Heure (Paris) : ${safe(booking.time)}`,
      `Statut : ${confirmed ? "confirmé" : "à confirmer"}`,
      ...(booking.project ? [`Projet : ${safe(booking.project)}`] : []),
      ...(booking.need ? [`Besoin : ${safe(booking.need, 1800)}`] : []),
      ...(!confirmed && booking.status === "requested" ? ["", booking.phone ? "Appelez le client pour confirmer le rendez-vous." : "Contactez le client par e-mail pour confirmer le rendez-vous."] : []),
      ...(bookingLink ? ["", `Gérer cette demande (connexion administrateur requise) : ${bookingLink}`] : []),
    ].join("\n"),
  };
}

export async function notifyBookingTeam({ booking, addresses, send, record }) {
  const mail = bookingNotice(booking, addresses);
  let result;
  try {
    if (!send) throw new Error("SMTP non configuré");
    result = await send(mail);
  } catch (error) {
    await record({ status: "failed", error_message: safe(error?.message, 400) || "Envoi SMTP impossible" });
    return false;
  }
  const rejected = new Set((result?.rejected || []).map((email) => String(email).toLowerCase()));
  const accepted = new Set((result?.accepted || []).map((email) => String(email).toLowerCase()));
  const failed = [addresses.to, addresses.cc].filter((email) => email && (rejected.has(email.toLowerCase()) || !accepted.has(email.toLowerCase())));
  const status = failed.length ? "failed" : "sent";
  await record({ status, provider_message_id: result?.messageId || null, ...(failed.length ? { error_message: "SMTP n’a pas accepté tous les destinataires" } : {}) });
  return status === "sent";
}

const emailKey = (value) => String(value ?? "").trim().toLowerCase();
const mailbox = /^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/;
const smtpCode = (error) => Number(error?.responseCode || 0);
const preData = (error) => /^(CONN|EHLO|HELO|AUTH(?: .*)?|MAIL FROM|RCPT TO|STARTTLS)$/i.test(String(error?.command || ""));

export async function attemptShowroomNotice({ booking, job, addresses, send, confirmationLink, brand }) {
  const legacy = bookingNotice(booking, addresses);
  const { cc, ...base } = legacy;
  if (!confirmationLink || emailKey(addresses.to) === emailKey(addresses.cc)) {
    return attemptTeamNotice({ notice: brand ? brand(base) : legacy, job, addresses, send, messageId: `<showroom-${job.booking_id}@gaspardnz.style>` });
  }
  // The protected action and the hidden monitoring copy use separate MIME messages.
  const outcomes = await Promise.all(job.pending_targets.map((role) => {
    const notice = role === "primary"
      ? { ...base, showroomAction: confirmationLink, text: base.text + "\n\nConfirmer le rendez-vous : " + confirmationLink + "\nLien personnel. Une validation est requise sur la page." }
      : base;
    return attemptTeamNotice({ notice: brand ? brand(notice) : notice, job: { ...job, pending_targets: [role], failed_targets: [] }, addresses, send,
      messageId: `<showroom-${job.booking_id}-${role}@gaspardnz.style>` });
  }));
  const pending_targets = outcomes.flatMap((x) => x.pending_targets);
  const failed_targets = [...new Set([...(job.failed_targets || []), ...outcomes.flatMap((x) => x.failed_targets)])];
  const state = outcomes.some((x) => x.state === "uncertain") ? "uncertain"
    : pending_targets.length ? "retry" : failed_targets.length ? "failed" : "sent";
  return { state, pending_targets, failed_targets, last_error: outcomes.find((x) => x.last_error)?.last_error || null,
    provider_message_id: outcomes.find((x) => x.provider_message_id)?.provider_message_id || job.provider_message_id || null };
}

export async function attemptTeamNotice({ notice, job, addresses, send, messageId }) {
  const roles = { primary: emailKey(addresses.to), copy: emailKey(addresses.cc) };
  const wanted = job.pending_targets;
  const failed = [...(job.failed_targets || [])];
  if (!send || !mailbox.test(emailKey(addresses.from)) || wanted.some((role) => !mailbox.test(roles[role] || ""))) {
    return { state: "failed", pending_targets: [], failed_targets: [...failed, ...wanted],
      last_error: "Expéditeur ou destinataire SMTP non configuré." };
  }
  const envelope = { from: addresses.from, to: [...new Set(wanted.map((role) => roles[role]))] };
  const mail = { ...notice, envelope, messageId };
  let result;
  try {
    result = await send(mail);
  } catch (error) {
    const code = smtpCode(error);
    const transient = code >= 400 && code < 500;
    const unreachable = preData(error) && ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(error?.code);
    if ((transient || unreachable) && job.attempts < 3) {
      return { state: "retry", pending_targets: wanted, failed_targets: failed,
        last_error: transient ? `Refus SMTP temporaire (${code}).` : "Connexion SMTP temporairement indisponible avant envoi." };
    }
    if ((code >= 500 && code < 600) || preData(error) || transient) {
      return { state: "failed", pending_targets: [], failed_targets: [...failed, ...wanted],
        last_error: code === 535 || error?.code === "EAUTH" ? "Authentification SMTP refusée." : "Envoi SMTP refusé." };
    }
    return { state: "uncertain", pending_targets: wanted, failed_targets: failed,
      last_error: "Réponse SMTP indéterminée ; aucun renvoi automatique pour éviter un doublon." };
  }
  const accepted = new Set((result?.accepted || []).map(emailKey));
  const rejected = new Set((result?.rejected || []).map(emailKey));
  const retry = [];
  const unknown = [];
  for (const role of wanted) {
    if (accepted.has(roles[role])) continue;
    if (!rejected.has(roles[role])) { unknown.push(role); continue; }
    const code = smtpCode((result.rejectedErrors || []).find((error) => emailKey(error.recipient) === roles[role]));
    if (code >= 400 && code < 500 && job.attempts < 3) retry.push(role);
    else failed.push(role);
  }
  const state = unknown.length ? "uncertain" : retry.length ? "retry" : failed.length ? "failed" : "sent";
  return {
    state, pending_targets: [...retry, ...unknown], failed_targets: failed,
    last_error: state === "sent" ? null : state === "uncertain" ? "Réponse SMTP indéterminée ; aucun renvoi automatique pour éviter un doublon."
      : state === "retry" ? "Refus SMTP temporaire pour un destinataire." : "SMTP n’a pas accepté tous les destinataires.",
    provider_message_id: result?.messageId || job.provider_message_id || null,
  };
}
