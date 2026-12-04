const safe = (value, limit = 160) => String(value ?? "").replace(/[\r\n\x00-\x1f]+/g, " ").trim().slice(0, limit);

export function bookingNotice(booking, { from, to, cc }) {
  const name = safe(booking.name) || "Non précisé";
  const confirmed = booking.status === "confirmed";
  return {
    from, to, cc,
    ...(booking.email ? { replyTo: safe(booking.email, 320) } : {}),
    subject: `${confirmed ? "Rendez-vous showroom confirmé" : "Nouvelle demande showroom"} : ${name}`,
    text: [
      `Client : ${name}`,
      `Date : ${safe(booking.date)}`,
      `Heure (Paris) : ${safe(booking.time)}`,
      `Statut : ${confirmed ? "confirmé" : "à confirmer"}`,
      ...(booking.project ? [`Projet : ${safe(booking.project)}`] : []),
      ...(booking.need ? [`Besoin : ${safe(booking.need, 1800)}`] : []),
      ...(booking.phone ? [`Téléphone : ${safe(booking.phone, 80)}`] : []),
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
