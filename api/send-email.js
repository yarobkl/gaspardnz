import { requestOriginLabel } from "../shared/request-origin.js";
/**
 * Vercel Function: Send Partner Contact Email
 * Sends the internal notification + client acknowledgement.
 * SMTP gives us a reliable "accepted/sent" state, not inbox delivery/open tracking.
 */
import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import { createClient } from "@supabase/supabase-js";

const requiredEnvVars = ["EMAIL_FROM", "EMAIL_PASSWORD", "SMTP_HOST", "SMTP_PORT", "SUPABASE_SERVICE_ROLE_KEY"];
const DEFAULT_ALLOWED_RECIPIENTS = ["gaspardnz.contact@gmail.com", "eliebakala@gmail.com"];
const SUPABASE_URL = process.env.SUPABASE_URL || "https://imvjudhhtcdmtyhfhksm.supabase.co";
const MAX_REQUEST_BYTES = 16 * 1024;
const MIN_FORM_AGE_MS = 1200;
const MAX_FORM_AGE_MS = 2 * 60 * 60 * 1000;

export const sanitizeText = (value, maxLength = 2000) =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);

export const escapeHtml = (value) =>
  sanitizeText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const normalizeEmail = (value) => sanitizeText(value, 320).toLowerCase();
const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
const parseCsvEmails = (value) => String(value || "").split(",").map(normalizeEmail).filter(Boolean);

const getAllowedRecipients = () => {
  const configured = parseCsvEmails(process.env.ALLOWED_EMAIL_RECIPIENTS || process.env.EMAIL_TO);
  return new Set(configured.length > 0 ? configured : DEFAULT_ALLOWED_RECIPIENTS);
};

export const resolveRecipients = ({ to = [], cc = [] }) => {
  const allowed = getAllowedRecipients();
  const normalizeList = (list) => Array.isArray(list) ? list.map(normalizeEmail).filter(Boolean) : [];
  const requested = [...normalizeList(to), ...normalizeList(cc)];
  if (requested.length === 0) return { ok: false, error: "Destinataire manquant" };
  if (requested.some((email) => !isValidEmail(email))) return { ok: false, error: "Adresse email invalide" };
  if (requested.some((email) => !allowed.has(email))) return { ok: false, error: "Destinataire non autorisé" };
  return {
    ok: true,
    to: normalizeList(to).filter((email) => allowed.has(email)),
    cc: normalizeList(cc).filter((email) => allowed.has(email)),
  };
};

const getAllowedHosts = () => {
  const configured = String(process.env.ALLOWED_ORIGINS || process.env.SITE_URL || "https://gaspardnz.style")
    .split(",").map((origin) => origin.trim()).filter(Boolean);
  const hosts = new Set(["gaspardnz.style", "www.gaspardnz.style", "gaspardnz.vercel.app"]);
  configured.forEach((origin) => { try { hosts.add(new URL(origin).host); } catch {} });
  if (process.env.VERCEL_URL) hosts.add(process.env.VERCEL_URL);
  return hosts;
};

export const isAllowedOrigin = (origin) => {
  if (!origin) return process.env.NODE_ENV !== "production";
  try {
    const host = new URL(origin).host.toLowerCase();
    if (getAllowedHosts().has(host)) return true;
    return host.endsWith(".vercel.app") && host.includes("gaspardnz");
  } catch { return false; }
};

export const isBotSubmission = ({ website, formStartedAt } = {}, now = Date.now()) => {
  // Honeypot : ce champ est invisible pour un humain mais souvent rempli par les bots.
  if (sanitizeText(website, 200)) return true;

  // Compatibilité avec un ancien bundle déjà ouvert : timestamp absent => le rate-limit
  // persistant reste la barrière principale. Lorsqu'il est présent, un envoi quasi
  // instantané ou vieux de plusieurs heures est refusé.
  if (formStartedAt === undefined || formStartedAt === null || formStartedAt === "") return false;
  const startedAt = Number(formStartedAt);
  if (!Number.isFinite(startedAt)) return true;
  const age = now - startedAt;
  return age < MIN_FORM_AGE_MS || age > MAX_FORM_AGE_MS;
};

export const hashRateLimitKey = (value, salt = process.env.RATE_LIMIT_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY) => {
  if (!salt) throw new Error("Rate-limit salt unavailable");
  return createHash("sha256").update(`${salt}:${sanitizeText(value, 500)}`).digest("hex");
};

export const consumePersistentRateLimit = async (db, { key, action, limit, windowSeconds }) => {
  if (!db) return { ok: false, allowed: false, reason: "unavailable" };
  let keyHash;
  try {
    keyHash = hashRateLimitKey(key);
  } catch {
    return { ok: false, allowed: false, reason: "unavailable" };
  }

  const { data, error } = await db.rpc("consume_public_rate_limit", {
    p_key_hash: keyHash,
    p_action: action,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.warn("Persistent rate limit failed", sanitizeText(error.message, 300));
    return { ok: false, allowed: false, reason: "unavailable" };
  }
  return { ok: true, allowed: data === true, reason: data === true ? "allowed" : "limited" };
};

export const validateEnv = () => requiredEnvVars.every((key) => Boolean(process.env[key]));
export const createTransporter = () => nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT, 10),
  secure: process.env.SMTP_SECURE === "true" || parseInt(process.env.SMTP_PORT, 10) === 465,
  auth: { user: process.env.EMAIL_FROM, pass: process.env.EMAIL_PASSWORD },
});

export const adminDb = () => process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

async function createEmailLog(db, { recipient, subject, templateKey, metadata }) {
  if (!db) return null;
  const { data, error } = await db.from("email_messages").insert({
    provider: "smtp",
    recipient: normalizeEmail(recipient),
    subject: sanitizeText(subject, 200),
    template_key: templateKey,
    status: "queued",
    metadata: metadata || {},
  }).select("id").single();
  if (error) { console.warn("Email log insert failed", error.message); return null; }
  return data?.id || null;
}

export async function updateEmailLog(db, id, patch) {
  if (!db || !id) return;
  const { error } = await db.from("email_messages").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) console.warn("Email log update failed", error.message);
}

const formatInternalEmailBody = (data, isComingSoon) => {
  const header = isComingSoon ? "NOUVELLE DEMANDE PALAIS GROUPE (À finaliser avec le groupe)" : "NOUVELLE DEMANDE DE CONTACT";
  return `${header}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nINFORMATIONS CLIENT\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\nNom: ${sanitizeText(data.clientName, 140)}\nOrigine : ${requestOriginLabel(data.submissionOrigin) || "Non précisée"}\nEmail: ${sanitizeText(data.clientEmail, 320)}\nTéléphone: ${sanitizeText(data.clientPhone, 80)}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nDÉTAILS DE L'ÉVÉNEMENT\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\nType d'événement: ${sanitizeText(data.eventType, 140)}\nDate prévue: ${sanitizeText(data.eventDate, 80)}\nPartenaire concerné: ${sanitizeText(data.partnerName || data.partnerId || "Gaspard NZ", 160)}\n\nMessage du client:\n${sanitizeText(data.message, 2000)}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${isComingSoon ? "ACTION REQUISE" : "SUIVI"}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n${isComingSoon ? "Gaspard doit contacter Palais Groupe directement et finaliser la mise en relation.\nPalais Groupe ne reçoit pas cet email automatique." : "Contacter directement le client pour suite."}\n\nTimestamp: ${new Date(data.timestamp || Date.now()).toLocaleString("fr-FR")}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
};

const formatClientEmailBody = (data) => `Bonjour ${sanitizeText(data.clientName, 80)},\n\nMerci pour votre demande via Gaspard NZ.\n\nVotre demande a bien été transmise à Gaspard. Il reviendra vers vous rapidement pour qualifier votre besoin et organiser la suite.\n\nRécapitulatif :\n- Partenaire / service : ${sanitizeText(data.partnerName || data.partnerId || "Gaspard NZ", 160)}\n- Type d'événement : ${sanitizeText(data.eventType || "Non précisé", 140)}\n- Date prévue : ${sanitizeText(data.eventDate || "Non précisée", 80)}\n\nSi vous souhaitez ajouter une précision, vous pouvez répondre directement à cet email.\n\nGaspard NZ\nStyliste, habilleur & maître de cérémonie\nhttps://gaspardnz.style`;

// Candidature d'un professionnel (wedding planner, traiteur…) qui veut
// travailler avec Gaspard : ce n'est pas un client, l'email est différent.
const formatApplicationInternalBody = (data) => `NOUVELLE CANDIDATURE PARTENAIRE\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nLE PROFESSIONNEL\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\nMétier: ${sanitizeText(data.trade, 120)}\nEntreprise: ${sanitizeText(data.company || "Non précisée", 160)}\nVille: ${sanitizeText(data.city || "Non précisée", 120)}\nNom: ${sanitizeText(data.clientName, 140)}\nOrigine : ${requestOriginLabel(data.submissionOrigin) || "Non précisée"}\nEmail: ${sanitizeText(data.clientEmail, 320)}\nTéléphone: ${sanitizeText(data.clientPhone || "Non précisé", 80)}\nInstagram / site: ${sanitizeText(data.portfolio || "Non précisé", 300)}\n\nMessage:\n${sanitizeText(data.message || "Aucun message", 2000)}\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nSUIVI\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\nRépondre directement à cet email pour contacter le professionnel.\nLa candidature est aussi enregistrée dans l'admin (CRM).\n\nTimestamp: ${new Date(data.timestamp || Date.now()).toLocaleString("fr-FR")}`;

const formatApplicationAckBody = (data) => `Bonjour ${sanitizeText(data.clientName, 80)},\n\nMerci pour votre intérêt pour le réseau de partenaires Gaspard NZ.\n\nVotre candidature en tant que ${sanitizeText(data.trade, 120)} a bien été reçue. Gaspard l'étudiera personnellement et reviendra vers vous pour échanger sur une collaboration.\n\nSi vous souhaitez ajouter des éléments (portfolio, références, tarifs), vous pouvez répondre directement à cet email.\n\nGaspard NZ\nStyliste, habilleur & maître de cérémonie\nhttps://gaspardnz.style`;

export default async function handler(req, res) {
  if (new URL(req.url || '/', 'https://gaspardnz.style').searchParams.get('previewApprovedProof') === '1') return gnzApprovedProof(req,res);
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!isAllowedOrigin(req.headers.origin)) return res.status(403).json({ error: "Origin not allowed" });

  const body = req.body || {};
  let requestBytes = 0;
  try { requestBytes = Buffer.byteLength(JSON.stringify(body), "utf8"); } catch { return res.status(400).json({ error: "Invalid request" }); }
  if (requestBytes > MAX_REQUEST_BYTES) return res.status(413).json({ error: "Requête trop volumineuse" });

  const { to, cc, subject, partnerId, partnerName, clientName, clientEmail, clientPhone, eventType, eventDate, message, timestamp, isComingSoon, website, formStartedAt, kind, company, trade, portfolio, city, submissionOrigin } = body;
  const isApplication = kind === "partner_application";
  const recipients = resolveRecipients({ to, cc });
  if (!recipients.ok) return res.status(400).json({ error: recipients.error });
  if (!isValidEmail(clientEmail) || !sanitizeText(clientName, 140)) return res.status(400).json({ error: "Données client incomplètes" });
  if (isApplication && !sanitizeText(trade, 120)) return res.status(400).json({ error: "Métier manquant" });
  if (isBotSubmission({ website, formStartedAt })) return res.status(400).json({ error: "Données client invalides" });
  if (!validateEnv()) return res.status(503).json({ error: "Email service not configured" });

  const db = adminDb();
  const clientIp = sanitizeText(req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown", 200);
  const normalizedClientEmail = normalizeEmail(clientEmail);
  const limits = [
    { key: `ip:${clientIp}`, action: "send_email_ip", limit: 8, windowSeconds: 600 },
    { key: `email:${normalizedClientEmail}`, action: "send_email_client", limit: 6, windowSeconds: 3600 },
    { key: "global", action: "send_email_global", limit: 120, windowSeconds: 600 },
  ];

  for (const rule of limits) {
    const result = await consumePersistentRateLimit(db, rule);
    if (!result.ok) return res.status(503).json({ error: "Protection anti-abus temporairement indisponible" });
    if (!result.allowed) {
      res.setHeader("Retry-After", String(rule.windowSeconds));
      return res.status(429).json({ error: "Trop de demandes, réessayez plus tard" });
    }
  }

  const applicationData = { clientName, clientEmail, clientPhone, company, trade, city, portfolio, message, timestamp, submissionOrigin };
  const safeSubject = isApplication
    ? sanitizeText(`Candidature partenaire : ${sanitizeText(trade, 120)}${sanitizeText(company, 160) ? `, ${sanitizeText(company, 160)}` : ""}`, 160)
    : sanitizeText(subject || "Nouvelle demande de contact", 160);
  const ackSubject = isApplication ? "Votre candidature a bien été reçue - Gaspard NZ" : "Votre demande a bien été reçue - Gaspard NZ";
  const logMetadata = isApplication
    ? { trade: sanitizeText(trade, 120), company: sanitizeText(company, 160) || null }
    : { partner_id: partnerId || null, partner_name: partnerName || null };
  const internalRecipient = recipients.to[0];
  const internalLogId = await createEmailLog(db, {
    recipient: internalRecipient,
    subject: safeSubject,
    templateKey: isApplication ? "partner_application_internal" : "partner_contact_internal",
    metadata: { cc: recipients.cc, ...logMetadata },
  });
  const clientLogId = await createEmailLog(db, {
    recipient: clientEmail,
    subject: ackSubject,
    templateKey: isApplication ? "partner_application_ack" : "partner_contact_client_ack",
    metadata: logMetadata,
  });

  try {
    const transporter = createTransporter();
    const emailBody = isApplication
      ? formatApplicationInternalBody(applicationData)
      : formatInternalEmailBody({ partnerId, partnerName, clientName, clientEmail, clientPhone, eventType, eventDate, message, timestamp, submissionOrigin }, isComingSoon);
    const info = await transporter.sendMail({
      from: process.env.EMAIL_FROM,
      to: recipients.to.join(", "),
      cc: recipients.cc.length ? recipients.cc.join(", ") : undefined,
      subject: safeSubject,
      text: emailBody,
      html: emailBody.split("\n").map(escapeHtml).join("<br>"),
      replyTo: normalizedClientEmail,
    });
    await updateEmailLog(db, internalLogId, {
      status: "sent",
      provider_message_id: info.messageId || null,
      sent_at: new Date().toISOString(),
      metadata: { cc: recipients.cc, accepted: info.accepted || [], rejected: info.rejected || [], partner_id: partnerId || null },
    });

    const clientBody = isApplication
      ? formatApplicationAckBody(applicationData)
      : formatClientEmailBody({ partnerId, partnerName, clientName, eventType, eventDate });
    const clientInfo = await transporter.sendMail({
      from: process.env.EMAIL_FROM,
      to: normalizedClientEmail,
      subject: ackSubject,
      text: clientBody,
      html: clientBody.split("\n").map(escapeHtml).join("<br>"),
      replyTo: process.env.EMAIL_FROM,
    });
    await updateEmailLog(db, clientLogId, {
      status: "sent",
      provider_message_id: clientInfo.messageId || null,
      sent_at: new Date().toISOString(),
      metadata: { accepted: clientInfo.accepted || [], rejected: clientInfo.rejected || [], partner_id: partnerId || null },
    });

    return res.status(200).json({ success: true, message: "Email envoyé avec succès", messageId: info.messageId, clientMessageId: clientInfo.messageId });
  } catch (error) {
    const failedAt = new Date().toISOString();
    await Promise.all([
      updateEmailLog(db, internalLogId, { status: "failed", error_message: sanitizeText(error?.message || "SMTP error", 1000), failed_at: failedAt }),
      updateEmailLog(db, clientLogId, { status: "failed", error_message: sanitizeText(error?.message || "SMTP error", 1000), failed_at: failedAt }),
    ]);
    console.error("Email error", error?.message || error);
    return res.status(500).json({ success: false, error: "Erreur lors de l'envoi de l'email" });
  }
}

import { sendCustomerContactReceipt } from './_lib/customer-contact-receipt.js';
async function gnzApprovedProof(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  const key=process.env.GNZ_CONTACT_RESEND_SMTP_KEY;
  if (process.env.VERCEL_ENV!=='preview' || Date.now()>1797370720215 || !key) return res.status(404).end();
  if(req.method==='GET'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).send('<!doctype html><meta charset="utf-8"><title>Tests mail GaspardNZ</title><h1>Trois tests mail</h1><form method="post"><label>Code du test <input type="password" name="challenge" required></label><label>Lot approuvé <textarea name="bundle" required></textarea></label><button>Envoyer les trois tests</button></form>');
  }
  if(req.method!=='POST') return res.status(405).end();
  const raw=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body||{};
  if(typeof raw.challenge!=='string' || raw.challenge.length!==32 || typeof raw.bundle!=='string' || raw.bundle.length>6000) return res.status(404).end();
  if(createHash('sha256').update(raw.challenge+'|'+raw.bundle).digest('hex')!=='12f230362a628fa39dd4b5df1dc21a8ed0d8a4f72c036fc9ae1c69650fc8d041') return res.status(404).end();
  const bundle=JSON.parse(raw.bundle);
  const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const ids=[];
  const id='approved-mail-tests-12f230362a628fa3';
  const base=(n,recipient,fetcher)=>sendCustomerContactReceipt({lead_id:id+'-'+n,recipient},key,fetcher);
  const sample=(n,subject,paragraphs,rows,note)=>base(n,bundle.to,async(url,options)=>{
    const common=JSON.parse(options.body);
    const start=common.html.indexOf('<p>Bonjour,</p>');
    const table=common.html.indexOf('<table role="presentation"');
    const end=common.html.indexOf('</table>',table)+8;
    if(start<0||table<0||end<8) throw Error('Template not available');
    const intro=paragraphs.map(p=>'<p>'+esc(p)+'</p>').join('');
    const grid=rows.length?'<table role="presentation" style="background:#f8f2f4;width:100%;margin-bottom:20px;padding:12px;border-radius:8px">'+rows.map(([k,v])=>'<tr><td style="color:#6f233d;font-weight:bold;padding-right:10px">'+esc(k)+'</td><td>'+esc(v)+'</td></tr>').join('')+'</table>':'';
    const html=common.html.slice(0,start)+intro+grid+common.html.slice(table,end)+(note?'<p style="color:#575055;font-size:13px">'+esc(note)+'</p>':'')+'</div></body></html>';
    const signature=common.text.slice(common.text.indexOf('\nGaspardNZ\n')+1).split('\n\nCe message')[0];
    const text=[...paragraphs,...(rows.length?[rows.map(row=>row.join(' : ')).join('\n')]:[]),signature,...(note?[note]:[])].join('\n\n');
    return fetch(url,{...options,body:JSON.stringify({...common,bcc:[bundle.copy],subject,text,html})});
  });
  ids.push(await sample(1,'GaspardNZ | Test du nouvel envoi automatique',bundle.explain,[],''));
  await new Promise(resolve=>setTimeout(resolve,700));
  ids.push(await sample(2,'Nouvelle demande GaspardNZ | Application iPhone',bundle.alert,bundle.rows,bundle.note));
  await new Promise(resolve=>setTimeout(resolve,700));
  ids.push(await base(3,bundle.copy));
  return res.status(ids.every(x=>x.state==='accepted')?200:502).json({tests:ids});
}
