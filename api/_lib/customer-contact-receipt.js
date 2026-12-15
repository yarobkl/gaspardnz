const subject = "GaspardNZ a bien reçu votre demande";
const text = [
  "Bonjour,", "",
  "Merci d’avoir contacté GaspardNZ. Votre demande a bien été enregistrée. Gaspard vous recontactera pour échanger sur votre projet et, si besoin, convenir d’un rendez-vous.",
  "", "À bientôt,", "GaspardNZ", "",
  "Ce message est envoyé automatiquement. Merci de ne pas y répondre.",
].join("\n");
const mailbox = /^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/;

export async function sendCustomerContactReceipt(job, key, fetcher = fetch) {
  if (typeof job.recipient !== "string" || job.recipient.length > 254 || !mailbox.test(job.recipient)) {
    return { state: "skipped" };
  }
  try {
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json",
        "Idempotency-Key": "gnz-contact-receipt/" + job.lead_id },
      body: JSON.stringify({ from:"GaspardNZ <no-reply@gaspardnz.style>", to:[job.recipient], subject, text }),
      signal: AbortSignal.timeout(6000),
    });
    if (response.ok) {
      const result = await response.json();
      return typeof result.id === "string" && result.id
        ? { state:"accepted", provider_message_id:result.id } : { state:"retry" };
    }
    return { state: [408, 409, 425, 429].includes(response.status) || response.status >= 500 ? "retry" : "failed" };
  } catch {
    return { state:"retry" };
  }
}

export async function processCustomerContactReceipts(client, leadId, key) {
  if (!key) return;
  const { data: jobs, error } = await client.rpc("claim_customer_contact_receipts", {p_lead_id:leadId});
  if (error) throw new Error("Suivi des accusés indisponible.");
  const outcomes = await Promise.allSettled((jobs || []).map(async (job) => {
    const outcome = await sendCustomerContactReceipt(job, key);
    if (outcome.state === "retry" && job.attempts >= 3) outcome.state = "uncertain";
    const now = new Date();
    const { error: saveError } = await client.from("customer_contact_receipt_outbox").update({
      ...outcome, recipient: outcome.state === "retry" ? job.recipient : null, claim_token:null,
      lease_until:null, updated_at:now.toISOString(),
      ...(outcome.state === "retry" ? {next_attempt_at:new Date(now.getTime()+15*60*1000).toISOString()} : {}),
    }).eq("lead_id",job.lead_id).eq("state","sending").eq("claim_token",job.claim_token);
    if (saveError) throw new Error("État de l’accusé non persisté.");
  }));
  if (outcomes.some(x=>x.status==="rejected")) throw new Error("Suivi des accusés indisponible.");
}
