import { it, expect, vi } from "vitest";
import { contactWebhookAuthorized, crmContactNotice, processContactOutbox } from "../../api/_lib/contact-mail-worker.js";
import { recordOriginLabel } from "../../shared/request-origin.js";
import { requestTypeLabel } from "../../src/utils/requestTypes.js";
const token="test-only-secret-at-least-thirty-two-characters";
const leadId="4ea1b847-3837-43cb-96e4-04cd5e0e4b7f";
const contact={ id:leadId, full_name:"Alma Démo", phone:"+33100000000",email:"alma@example.com",request_type:"whatsapp_contact",
 metadata:{entry_point:"parler_a_gaspard_ios"},created_at:"2026-12-13T14:00:00Z"};
const addresses={from:"sender@example.com",to:"team@example.com",cc:"copy@example.com"};

it("classifies an existing native lead as iPhone, without mistaking WhatsApp website visitors for iPhone users", () => {
  expect(recordOriginLabel(contact)).toBe("App iPhone");
  expect(requestTypeLabel(contact.request_type, contact.metadata)).toBe("Contact via l’app iPhone");
  expect(recordOriginLabel({...contact,metadata:{entry_point:"parler_a_gaspard",submission_origin:"web"}})).toBe("Site web");
  expect(recordOriginLabel({ ...contact,metadata:{} })).toBe(null);
  expect(requestTypeLabel("booking_intent")).toContain("pas une demande");
});

it("formats the real contact, with Gaspard as sole visible recipient, not a fictional appointment", () => {
  const mail=crmContactNotice(contact,addresses);
  expect(mail).toMatchObject({from:addresses.from,to:addresses.to,replyTo:"alma@example.com"});
  expect(mail).not.toHaveProperty("cc");
  expect(mail).not.toHaveProperty("bcc");
  expect(mail.text).not.toContain(addresses.cc);
  expect(mail.text).toContain("App iPhone");
  expect(mail.text).toContain("+33100000000");
  expect(mail.text).not.toContain("Date de rendez-vous");
});

it("does not claim rows without a valid server credential", async () => {
  expect(contactWebhookAuthorized(`Bearer ${token}`,token)).toBe(true);
  expect(contactWebhookAuthorized("Bearer no",token)).toBe(false);
  const res={status:vi.fn(()=>res),setHeader:vi.fn(()=>res),json:vi.fn()};
  const client={rpc:vi.fn()};
  await processContactOutbox({method:"POST",headers:{},body:{lead_id:leadId}},res,client,{addresses,webhookSecret:token});
  expect(res.status).toHaveBeenCalledWith(401);
  expect(client.rpc).not.toHaveBeenCalled();
});

it("claims once, uses one SMTP envelope for both, and preserves a rejected copy independently", async () => {
  const res={status:vi.fn(()=>res),setHeader:vi.fn(()=>res),json:vi.fn()};
  const job={lead_id:leadId,state:"sending",attempts:1,pending_targets:["primary","copy"],failed_targets:[],claim_token:"claim"};
  const select={eq:vi.fn(()=>select),maybeSingle:async()=>({data:contact})};
  const result={eq:vi.fn(()=>result)};
  const update=vi.fn(()=>result);
  const client={rpc:vi.fn(async()=>({data:[job]})),from:vi.fn(table=>table==="leads"?{select:()=>select}:{update})};
  const send=vi.fn(async()=>({accepted:[addresses.to],rejected:[addresses.cc],rejectedErrors:[{recipient:addresses.cc,responseCode:450}]}));
  await processContactOutbox({method:"POST",headers:{authorization:`Bearer ${token}`},body:{lead_id:leadId}},res,client,{addresses,webhookSecret:token,send});
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).not.toHaveProperty("cc");
  expect(send.mock.calls[0][0]).not.toHaveProperty("bcc");
  expect(send.mock.calls[0][0].envelope.to).toEqual([addresses.to,addresses.cc]);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({state:"retry",pending_targets:["copy"],failed_targets:[]}));
  expect(res.status).toHaveBeenCalledWith(200);
});
