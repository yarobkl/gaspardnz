import { describe, expect, it, vi } from "vitest";
import { attemptShowroomNotice, bookingNotice } from "../../api/_lib/booking-notifications.js";

const id = "4ea1b847-3837-43cb-96e4-04cd5e0e4b7f";
const booking = { id, name: "Test", status: "requested", date: "11 janvier", time: "15:00" };
const addresses = { from: "showroom@example.com", to: "team@example.com", cc: "copy@example.com" };
const makeJob = (overrides = {}) => ({ booking_id: id, attempts: 1, pending_targets: ["primary", "copy"], ...overrides });
const step = (send, job = makeJob()) => attemptShowroomNotice({ booking, job, addresses, send });

describe("showroom booking notifications outbox", () => {
  it("includes the source and explicit contact details without promising a confirmation", () => {
    const mail = bookingNotice({ ...booking, origin: "ios", name: "Alma Démo", phone: "+33100000000", email: "alma@example.com" }, addresses);
    expect(mail.to).toBe(addresses.to);
    expect(mail.replyTo).toBe("alma@example.com");
    expect(mail.text).toContain("Nom et prénom : Alma Démo");
    expect(mail.text).toContain("Origine : App iPhone");
    expect(mail.text).toContain("E-mail : alma@example.com");
    expect(mail.text).toContain("Téléphone : +33100000000");
    expect(mail.text).toContain("Appelez le client pour confirmer le rendez-vous.");
    expect(bookingNotice({ ...booking, origin: "web" }, addresses).text).toContain("Origine : Site web");
    expect(bookingNotice(booking, addresses).text).toContain("Téléphone : Non renseigné");
    expect(bookingNotice(booking, addresses).text).toContain("Origine : Non précisée");
  });
  it("uses the existing authenticated admin deep link only for valid pending bookings", () => {
    expect(bookingNotice(booking, addresses).text).toContain(`https://gaspardnz.style/admin/bookings?booking=${id}`);
    expect(bookingNotice({ ...booking, id: "https://example.net" }, addresses).text).not.toContain("https://");
    expect(bookingNotice({ ...booking, status: "confirmed" }, addresses).text).not.toContain("https://");
  });
  it("keeps the CC header but only retries a temporary rejection in the SMTP envelope", async () => {
    const initial = vi.fn(async () => ({
      accepted: [addresses.to], rejected: [addresses.cc],
      rejectedErrors: [{ recipient: addresses.cc, responseCode: 450 }], messageId: "stable",
    }));
    const first = await step(initial);
    expect(first).toMatchObject({ state: "retry", pending_targets: ["copy"] });
    expect(initial.mock.calls[0][0].envelope.to).toEqual([addresses.to, addresses.cc]);
    const second = vi.fn(async () => ({ accepted: [addresses.cc] }));
    expect(await step(second, makeJob({ ...first, attempts: 2 }))).toMatchObject({ state: "sent", pending_targets: [] });
    expect(second.mock.calls[0][0].envelope.to).toEqual([addresses.cc]);
    expect(second.mock.calls[0][0].cc).toBe(addresses.cc);
    expect(second.mock.calls[0][0].messageId).toBe(initial.mock.calls[0][0].messageId);
  });
  it("does not automatically resend after an ambiguous DATA timeout", async () => {
    const send = async () => { throw Object.assign(new Error("timeout"), { command: "DATA", code: "ETIMEDOUT" }); };
    expect(await step(send)).toMatchObject({ state: "uncertain" });
  });
  it("makes rejected SMTP authentication visible without a retry loop", async () => {
    const send = async () => { throw Object.assign(new Error("sensitive provider text"), { command: "AUTH PLAIN", responseCode: 535 }); };
    expect(await step(send)).toMatchObject({ state: "failed", last_error: "Authentification SMTP refusée.", pending_targets: [] });
  });
  it("caps safe retries and handles a definite pre-DATA network timeout", async () => {
    const send = async () => { throw Object.assign(new Error("timeout"), { command: "CONN", code: "ETIMEDOUT" }); };
    expect(await step(send)).toMatchObject({ state: "retry" });
    expect(await step(send, makeJob({ attempts: 3 }))).toMatchObject({ state: "failed" });
  });
  it("preserves a terminal primary rejection through delivery to the CC", async () => {
    const first = await step(async () => ({
      accepted: [], rejected: [addresses.to, addresses.cc],
      rejectedErrors: [{ recipient: addresses.to, responseCode: 550 }, { recipient: addresses.cc, responseCode: 450 }],
    }));
    expect(first).toMatchObject({ state: "retry", failed_targets: ["primary"], pending_targets: ["copy"] });
    const second = await step(async () => ({ accepted: [addresses.cc] }), makeJob({ ...first, attempts: 2 }));
    expect(second).toMatchObject({ state: "failed", failed_targets: ["primary"], pending_targets: [] });
  });
});
