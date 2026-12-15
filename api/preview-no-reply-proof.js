import { createHash } from 'node:crypto';
import { sendCustomerContactReceipt } from './_lib/customer-contact-receipt.js';
const expires = 1797368805671;
const digest = value => createHash('sha256').update(value).digest('hex');
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if (process.env.VERCEL_ENV !== 'preview' || Date.now() > expires || !process.env.GNZ_CONTACT_RESEND_SMTP_KEY) return res.status(404).end();
  if (req.method === 'GET') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).send('<!doctype html><meta charset="utf-8"><title>Premier test no reply</title><h1>Premier test no reply</h1><form method="post"><label>Code du test <input type="password" name="challenge" required></label><label>Adresse de test <input type="email" name="recipient" required></label><button>Envoyer le test</button></form>');
  }
  if (req.method !== 'POST') return res.status(405).end();
  const input = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : req.body || {};
  const challenge = typeof input.challenge === 'string' ? input.challenge : '';
  const recipient = typeof input.recipient === 'string' ? input.recipient.trim().toLowerCase() : '';
  if (challenge.length !== 32 || recipient.length > 254 || digest(challenge) !== '5c2b23a165fec2fd064635a7180eb14a5f25fcb51917523142b10a62285d0162' || digest(challenge+'|'+recipient) !== 'f62f7c4c4c38464964af3cb61b72eeb82a76c76de30d0cb78617b37a562558f2') return res.status(404).end();
  const result = await sendCustomerContactReceipt({lead_id:'test-1-no-reply-5c2b23a165fec2fd',recipient},process.env.GNZ_CONTACT_RESEND_SMTP_KEY,(url,options)=>{
    const original = JSON.parse(options.body);
    original.subject = 'premier test no reply';
    return fetch(url,{...options,body:JSON.stringify(original)});
  });
  return res.status(result.state === 'accepted' ? 200 : 502).json(result);
}
