import { test } from "node:test";
import assert from "node:assert/strict";
import { brandContactNotice, sendCustomerContactReceipt, processCustomerContactReceipts } from "../../api/_lib/customer-contact-receipt.js";
import { processContactOutbox } from "../../api/_lib/contact-mail-worker.js";
const job = { lead_id:"fake-request-test", recipient:"customer@example.test" };
test("only the customer receives the exact approved acknowledgment", async () => {
  const calls = [];
  const response = async (_url, input) => {
    calls.push(input);
    return {ok:true,json:async()=>({id:"test-send-id"})};
  };
  assert.deepEqual(await sendCustomerContactReceipt(job,"fake-test-key",response), {state:"accepted",provider_message_id:"test-send-id"});
  await sendCustomerContactReceipt(job,"fake-test-key",response);
  assert.equal(calls[0].headers["Idempotency-Key"],calls[1].headers["Idempotency-Key"]);
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(body.to,[job.recipient]);
  assert.equal(body.from,"GaspardNZ <no-reply@gaspardnz.style>");
  assert.equal(body.subject,"GaspardNZ a bien reçu votre demande");
  assert.match(body.text,/Votre demande a bien été enregistrée/);
  assert.match(body.text,/si besoin, convenir d’un rendez-vous/);
  assert.ok(!body.cc && !body.bcc);
});
test("missing recipient is skipped, permanent failures are not retried, temporary failures are", async () => {
  assert.deepEqual(await sendCustomerContactReceipt({...job,recipient:null},"test",()=>assert.fail()),{state:"skipped"});
  for(const [status,state] of [[400,"failed"],[403,"failed"],[429,"retry"],[503,"retry"]]) {
    assert.deepEqual(await sendCustomerContactReceipt(job,"test",async()=>({ok:false,status})),{state});
  }
});
test("no key means no attempt and unauthorized HTTP does not access the queue", async () => {
  const client={rpc:()=>assert.fail("Unexpected RPC")};
  await processCustomerContactReceipts(client, null, null);
  const res={status(code){assert.equal(code,401);return this;},setHeader(){return this;},json(){}};
  await processContactOutbox({method:"POST",headers:{}},res,client,{webhookSecret:"a".repeat(32),customerReceiptKey:"test"});
});

test("receipt uses the entered given name in HTML and text, otherwise uses neutral greeting", async () => {
  for (const [first_name,expected] of [
    ["Camille", "Bonjour Camille,"],
    ["  Anne-Marie  ", "Bonjour Anne-Marie,"],
    ["Maël", "Bonjour Maël,"],
    ["李玲", "Bonjour 李玲,"],
    [null, "Bonjour,"],
    ["  ", "Bonjour,"],
    ["<img src=x>", "Bonjour,"],
    ["Éva\r\nBcc: extra@example.test", "Bonjour,"],
  ]) {
    let payload;
    const result = await sendCustomerContactReceipt({...job,first_name},"test",async(_url,input)=>{
      payload=JSON.parse(input.body);
      return {ok:true,json:async()=>({id:"mock"})};
    });
    assert.equal(result.state,"accepted");
    assert.equal(payload.text.split("\n")[0],expected);
    assert.ok(payload.html.includes(`<p>${expected}</p>`));
    assert.deepEqual(payload.to,[job.recipient]);
    assert.ok(payload.html.includes("gaspardnz-cravate"));
  }
});

test("team alert adds the branded inline signature without visible copy headers and escapes user markup",()=>{
  const base={to:"gaspard@example.test", replyTo:"client@example.test",text:"Origine : App iPhone\n<unsafe>"};
  const notice=brandContactNotice(base);
  assert.equal(notice.to,base.to);
  assert.equal(notice.replyTo,base.replyTo);
  assert.equal(notice.cc,undefined);
  assert.equal(notice.bcc,undefined);
  assert.match(notice.html,/Origine : App iPhone/);
  assert.match(notice.html,/&lt;unsafe&gt;/);
  assert.match(notice.html,/cid:gaspardnz-cravate/);
  assert.equal(notice.attachments[0].cid,"gaspardnz-cravate");
  assert.match(notice.text,/S’habiller autrement/);
});
