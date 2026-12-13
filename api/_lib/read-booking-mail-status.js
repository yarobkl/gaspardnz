const BOOKING_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function targetState(row, target) {
  if (row.state === "skipped") return "skipped";
  if (row.failed_targets?.includes(target)) return "failed";
  if (row.state === "sent") return "accepted";
  if (!Array.isArray(row.pending_targets) || !Array.isArray(row.failed_targets)) return "unknown";
  if (row.pending_targets.includes(target)) {
    if (row.state === "uncertain") return "unknown";
    if (["queued", "sending", "retry"].includes(row.state)) return "pending";
    return "unknown";
  }
  // The outbox removes confirmed acceptances from pending_targets and retains failures.
  return row.attempts > 0 && ["retry", "sending", "failed", "uncertain"].includes(row.state) ? "accepted" : "unknown";
}

// Read only; the outbox remains inaccessible to browser database clients.
export function readBookingMailStatus(req,res,client,getAdmin) {
  return readStatus(req,res,client,getAdmin,"showroom_notification_outbox","booking_id");
}

export function readClientRequestMailStatus(req,res,client,getAdmin) {
  return readStatus(req,res,client,getAdmin,"client_request_mail_outbox","lead_id");
}

async function readStatus(req, res, client, getAdmin, table, column) {
  const reply = (code, body) => res.status(code).setHeader("Cache-Control", "no-store").json(body);
  if (req.method !== "GET") return reply(405, { error: "Méthode non autorisée" });
  if (!await getAdmin(req, client)) return reply(401, { error: "Session administrateur requise" });
  const id = req.query?.[column];
  if (typeof id !== "string" || !BOOKING_ID.test(id)) return reply(400, { error: "Réservation invalide" });
  const { data, error } = await client.from(table)
    .select("state,attempts,updated_at,next_attempt_at,pending_targets,failed_targets").eq(column, id).maybeSingle();
  if (error) return reply(503, { error: "Suivi email indisponible" });
  return reply(200, {
    notification: data ? {
      state: data.state,
      attempts: data.attempts,
      recipients: { primary: targetState(data, "primary"), copy: targetState(data, "copy") },
      updated_at: data.updated_at,
      next_attempt_at: data.state === "retry" ? data.next_attempt_at : null,
    } : null,
  });
}
