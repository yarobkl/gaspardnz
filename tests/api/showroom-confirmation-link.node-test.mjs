import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmFromLink, makeShowroomLink, readShowroomToken, showConfirmationPage } from "../../api/_lib/showroom-confirmation-link.js";
import { attemptShowroomNotice } from "../../api/_lib/booking-notifications.js";
import { brandContactNotice } from "../../api/_lib/customer-contact-receipt.js";

const now = Date.parse("2030-01-01T10:00:00Z");
const key = "test-key-not-used-in-production-1234567";
const row = { id:"7af19344-794b-48ce-a2c7-b34d954fe00a", status:"requested", provider:"gaspardnz", starts_at:"2030-01-10T10:00:00Z",
  leads:{ full_name:"Test Client", email:"test@example.invalid" } };
const link = makeShowroomLink(row,key,now), token = new URL(link).hash.slice(1);
const claims = readShowroomToken(token,key,now);

test("the signature is scoped to a future pending showroom reservation and expires", () => {
  assert.equal(claims.id,row.id);
  assert.equal(claims.start, Date.parse(row.starts_at));
  assert.equal(new URL(link).searchParams.has("token"),false);
  assert.equal(readShowroomToken(token.slice(0,-1)+(token.at(-1)==="A"?"B":"A"),key,now),null);
  assert.equal(readShowroomToken(token,key,now+49*3600000),null);
  assert.equal(makeShowroomLink({...row,provider:"calcom"},key,now),null);
  assert.equal(makeShowroomLink({...row,status:"confirmed"},key,now),null);
  assert.equal(makeShowroomLink(row,null,now),null);
});

test("the signed URL appears only in Gaspard's mail, with private copy sent separately", async () => {
  const mail=[];
  const outcome = await attemptShowroomNotice({ booking:{...row,name:"Test"},job:{booking_id:row.id,pending_targets:["primary","copy"],attempts:1},
    addresses:{from:"no-reply@gaspardnz.style",to:"g@example.invalid",cc:"r@example.invalid"}, confirmationLink:link,
    brand:brandContactNotice,send:async(m)=>{mail.push(m);return {accepted:m.envelope.to,messageId:m.messageId};} });
  assert.equal(outcome.state,"sent");
  assert.equal(mail.length,2);
  const primary=mail.find(m=>m.envelope.to.includes("g@example.invalid"));
  const copy=mail.find(m=>m.envelope.to.includes("r@example.invalid"));
  assert.ok(primary.html.includes(token));
  assert.ok(primary.html.includes("Confirmer le rendez-vous"));
  assert.ok(!copy.text.includes(token)&&!copy.html.includes(token));
  assert.ok(!primary.cc&&!copy.cc);
  assert.equal(copy.to,"g@example.invalid");
});

function fakeDb(data) {
  const store={row:structuredClone(data),updates:0};
  return {store,from() {
    let update=null;const filters=[];
    return { select(){return this},eq(k,v){filters.push([k,v]);return this},update(fields){update=fields;return this},
      async maybeSingle() {
        await Promise.resolve();
        if (filters.some(([k,v])=>store.row[k]!==v)) return {data:null};
        if (update){Object.assign(store.row,update);store.updates++;}
        return {data:structuredClone(store.row)};
      }
    };
  }};
}

test("concurrent clicks confirm and notify once; subsequent visits do not notify", async () => {
  const db=fakeDb(row);let sent=0;
  const notify=async()=>{sent++;return true};
  const results=await Promise.all([confirmFromLink(db,claims,notify,now),confirmFromLink(db,claims,notify,now)]);
  assert.ok(results.some(x=>x.message?.includes("accepté")));
  assert.equal(db.store.updates,1);
  assert.equal(sent,1);
  assert.match((await confirmFromLink(db,claims,notify,now)).message,/déjà confirmé/);
  assert.equal(sent,1);
});

test("cancelled or moved reservations are not modified; mail failure isn't reported as delivery", async () => {
  for (const data of [{...row,status:"cancelled"},{...row,starts_at:"2030-01-11T10:00:00Z"},{...row,provider:"calcom"}]) {
    const db=fakeDb(data);
    assert.equal((await confirmFromLink(db,claims,async()=>assert.fail(),now)).status,409);
    assert.equal(db.store.updates,0);
  }
  const db=fakeDb(row);
  assert.match((await confirmFromLink(db,claims,async()=>false,now)).message,/pas pu être vérifié/);
});

test("opening the page is read-only and shows explicit confirmation", () => {
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},send(v){return v}};
  const html=showConfirmationPage(res);
  assert.equal(res.code,200);
  assert.equal(res.headers["Cache-Control"],"no-store");
  assert.equal(res.headers["Referrer-Policy"],"no-referrer");
  assert.match(html,/id="confirm" type="button" disabled/);
  assert.match(html,/b.addEventListener\("click"/);
  assert.ok(!html.includes(token));
});
