import { timingSafeEqual } from "node:crypto";
import { brandContactNotice, processCustomerContactReceipts } from "./customer-contact-receipt.js";
import { attemptTeamNotice } from "./booking-notifications.js";
import { recordOriginLabel } from "../../shared/request-origin.js";

const SAFE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean = (value, limit=200) => String(value ?? "").replace(/[\x00-\x1f]+/g, " ").trim().slice(0,limit);
const email = (value) => /^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/.test(value);
export const contactWebhookAuthorized = (header, expected) => {
  if (typeof header !== "string" || typeof expected !== "string" || expected.length < 32) return false;
  const actual = Buffer.from(header), wanted = Buffer.from(`Bearer ${expected}`);
  return actual.length === wanted.length && timingSafeEqual(actual,wanted);
};

export function crmContactNotice(lead, { from, to }) {
  const cat = lead.request_type === "partner_contact" ? "Demande via un partenaire"
    : lead.request_type === "partner_application" ? "Candidature partenaire" : "Nouvelle demande de contact";
  const name = clean(lead.full_name, 160);
  const replyTo = clean(lead.email, 254);
  const phone = clean(lead.phone, 80);
  const label = recordOriginLabel(lead) || (lead.metadata?.entry_point === "parler_a_gaspard" ? "Site web" : "Non précisée");
  const project = clean(lead.metadata?.project_label || lead.metadata?.partner_slug, 200);
  const date = new Date(lead.created_at);
  return { from, to, ...(email(replyTo) ? { replyTo } : {}),
    subject: `${cat} · ${label} : ${name || "Nom non renseigné"}`,
    text: [`Nom et prénom : ${name || "Non renseigné"}`,`Origine : ${label}`,`Téléphone : ${phone || "Non renseigné"}`,
      `E-mail : ${email(replyTo) ? replyTo : "Non renseigné"}`,
      ...(Number.isNaN(date.getTime()) ? [] : [`Reçue le : ${date.toLocaleString("fr-FR",{timeZone:"Europe/Paris"})} (Paris)`]),
      ...(project ? [`Projet : ${project}`] : []),
      ...(lead.message ? [`Message : ${clean(lead.message, 3000)}`] : []),
      "", phone ? "Vous pouvez appeler la personne pour donner suite à cette demande." : "Répondez au contact pour donner suite à cette demande.",
      "Retrouver la demande dans le CRM : https://gaspardnz.style/admin/crm",
    ].join("\n"),
  };
}

export async function processContactOutbox(req, res, client, { addresses, send, webhookSecret, customerReceiptKey }) {
  const reply = (code, body) => res.status(code).setHeader("Cache-Control", "no-store").json(body);
  if (req.method !== "POST") return reply(405,{error:"Méthode non autorisée"});
  if (!contactWebhookAuthorized(req.headers.authorization,webhookSecret)) return reply(401,{error:"Accès non autorisé"});
  const leadId = req.body?.lead_id ?? null;
  if (leadId !== null && (typeof leadId !== "string" || !SAFE_ID.test(leadId))) return reply(400,{error:"Identifiant invalide"});
  const receipt = processCustomerContactReceipts(client,leadId,customerReceiptKey).then(() => true, () => false);
  const {data: jobs,error} = await client.rpc("claim_client_request_mails",{p_lead_id:leadId});
  if (error) { await receipt; return reply(503,{error:"Suivi indisponible"}); }
  const outcomes = await Promise.allSettled((jobs || []).map(async (job) => {
    const { data: lead, error: readError } = await client.from("leads")
      .select("id,request_type,full_name,email,phone,message,source,metadata,created_at").eq("id",job.lead_id).maybeSingle();
    const outcome = readError ? {state:"retry",last_error:"Lecture de la demande indisponible."}
      : lead && lead.metadata?.internal_test !== true
        ? await attemptTeamNotice({ notice:brandContactNotice(crmContactNotice(lead,addresses)),job,addresses,send,messageId:`<contact-${job.lead_id}@gaspardnz.style>` })
        : {state:"skipped"};
    if (outcome.state === "retry" && job.attempts >= 3) {
      outcome.state = "failed";
      outcome.failed_targets = [...new Set([...(job.failed_targets || []),...job.pending_targets])];
      outcome.pending_targets = [];
    }
    const now = new Date();
    const { error: saveError } = await client.from("client_request_mail_outbox").update({
      ...outcome,claim_token:null,lease_until:null,updated_at:now.toISOString(),
      ...(outcome.state === "retry" ? {next_attempt_at:new Date(now.getTime()+15*60*1000).toISOString()} : {}),
    }).eq("lead_id",job.lead_id).eq("state","sending").eq("claim_token",job.claim_token);
    if (saveError) throw new Error("État non persisté");
    return outcome.state;
  }));
  return reply(!(await receipt) || outcomes.some(x=>x.status==="rejected")?503:200,{processed:outcomes.filter(x=>x.status==="fulfilled").length});
}
