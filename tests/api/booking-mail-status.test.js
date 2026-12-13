import { describe, expect, it, vi } from "vitest";
import { readBookingMailStatus } from "../../api/_lib/read-booking-mail-status.js";

const bookingId = "4ea1b847-3837-43cb-96e4-04cd5e0e4b7f";
function setup(data = null, error = null) {
  const maybeSingle = vi.fn(async () => ({ data, error }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const client = { from: vi.fn(() => ({ select })) };
  const res = {
    status: vi.fn(() => res), setHeader: vi.fn(() => res), json: vi.fn(),
  };
  return { client, res, select, eq };
}
const makeReq = (booking_id = bookingId, method = "GET") => ({ method, query: { booking_id } });
const admin = async () => ({ role: "admin" });

describe("mail status on a booking", () => {
  it.each(["POST", "PUT"])("does not accept %s", async (method) => {
    const { client, res } = setup();
    await readBookingMailStatus(makeReq(bookingId, method), res, client, admin);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(client.from).not.toHaveBeenCalled();
  });
  it("does not read the outbox when administrator access is missing", async () => {
    const { client, res } = setup();
    await readBookingMailStatus(makeReq(), res, client, async () => null);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(client.from).not.toHaveBeenCalled();
  });
  it.each([["invalid"], [[bookingId]]])("rejects malformed or repeated IDs", async (id) => {
    const { client, res } = setup();
    await readBookingMailStatus(makeReq(id), res, client, admin);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(client.from).not.toHaveBeenCalled();
  });
  it("limits the read to the requested booking and returns only safe tracking fields", async () => {
    const { client, res, select, eq } = setup({ state: "sent", attempts: 2, updated_at: "2026-12-13T10:00:00Z", next_attempt_at: "ignored", last_error: "internal" });
    await readBookingMailStatus(makeReq(), res, client, admin);
    expect(eq).toHaveBeenCalledWith("booking_id", bookingId);
    expect(select).toHaveBeenCalledWith("state,attempts,updated_at,next_attempt_at,pending_targets,failed_targets");
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(res.json).toHaveBeenCalledWith({ notification: { state: "sent", attempts: 2, recipients: { primary: "accepted", copy: "accepted" }, updated_at: "2026-12-13T10:00:00Z", next_attempt_at: null } });
  });
  it("returns no trace separately from an unavailable service", async () => {
    const a = setup();
    await readBookingMailStatus(makeReq(), a.res, a.client, admin);
    expect(a.res.json).toHaveBeenCalledWith({ notification: null });
    const b = setup(null, { message: "private details" });
    await readBookingMailStatus(makeReq(), b.res, b.client, admin);
    expect(b.res.status).toHaveBeenCalledWith(503);
    expect(b.res.json).toHaveBeenCalledWith({ error: "Suivi email indisponible" });
  });
  it("returns the earliest next attempt only on a retry", async () => {
    const { client, res } = setup({ state: "retry", attempts: 1, pending_targets: ["copy"], failed_targets: [], updated_at: null, next_attempt_at: "2026-12-13T11:00:00Z" });
    await readBookingMailStatus(makeReq(), res, client, admin);
    expect(res.json).toHaveBeenCalledWith({ notification: { state:"retry", attempts:1, recipients: { primary: "accepted", copy: "pending" }, updated_at: null, next_attempt_at:"2026-12-13T11:00:00Z" }});
  });
  it("distinguishes rejection of the copy from acceptance for Gaspard", async () => {
    const { client, res } = setup({ state: "failed", attempts: 2, pending_targets: [], failed_targets: ["copy"] });
    await readBookingMailStatus(makeReq(), res, client, admin);
    expect(res.json).toHaveBeenCalledWith({ notification: expect.objectContaining({ recipients: { primary: "accepted", copy: "failed" } }) });
  });
});
