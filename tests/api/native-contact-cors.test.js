import { it, expect, vi } from "vitest";
import handler from "../../api/notify-whatsapp-contact.js";
const res = () => { const r={status:vi.fn(()=>r),setHeader:vi.fn(()=>r),end:vi.fn(),json:vi.fn()};return r; };
it("answers only the iOS JSON POST preflight without dispatching mail", async () => {
 const r=res();
 await handler({method:"OPTIONS",headers:{origin:"capacitor://localhost","access-control-request-method":"POST"}},r);
 expect(r.status).toHaveBeenCalledWith(204);
 expect(r.setHeader).toHaveBeenCalledWith("Access-Control-Allow-Origin","capacitor://localhost");
});
it("keeps other origins out and rejects a body without a CRM ID", async () => {
 const deny=res(); await handler({method:"OPTIONS",headers:{origin:"https://other.invalid","access-control-request-method":"POST"}},deny);
 expect(deny.status).toHaveBeenCalledWith(403);
 const malformed=res(); await handler({method:"POST",headers:{origin:"capacitor://localhost"},body:{email:"not-allowed@example.com"}},malformed);
 expect(malformed.status).toHaveBeenCalledWith(400);
});
