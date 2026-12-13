import { afterEach, expect, it, vi } from "vitest";
import booking from "../../api/booking.js";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
vi.mock("../../api/send-email.js", () => ({ consumePersistentRateLimit: async () => ({ ok: true, allowed: true }) }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rpc.mockReset(); });

const submit = async (origin) => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "dummy-not-a-secret");
  const res = { status: vi.fn(() => res), setHeader: vi.fn(() => res), json: vi.fn() };
  await booking({ method: "POST", query: { route: "request" }, headers: {}, body: {
    full_name: "Alma Démo", email: "al@example.com", service_date: "2027-01-11", slot: "11:00",
    submission_origin: origin,
  } }, res);
  return res;
};

it.each(["ios", "web"])("saves %s attribution before the immediate notification attempt", async (platform) => {
  rpc.mockResolvedValueOnce({ data: { ok: true, booking_id: "dummy" } }).mockResolvedValueOnce({ data: [] });
  const result = await submit(platform);
  expect(result.status).toHaveBeenCalledWith(200);
  expect(rpc.mock.calls).toEqual([
    ["create_attributed_showroom_booking", expect.objectContaining({ p_origin: platform })],
    ["claim_showroom_notifications", { p_booking_id: "dummy", p_limit: 1 }],
  ]);
});

it("keeps older clients and invalid origins unclassified", async () => {
  rpc.mockResolvedValueOnce({ data: { ok: true, booking_id: "dummy" } }).mockResolvedValueOnce({ data: [] });
  expect((await submit({ platform: "ios" })).status).toHaveBeenCalledWith(200);
  expect(rpc.mock.calls[0][0]).toBe("create_showroom_booking_with_notification");
  expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_origin");
});

it("falls back only if the new SQL function is missing before execution; never retries an unknown error", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  rpc.mockResolvedValueOnce({ error: { code: "PGRST202" } })
    .mockResolvedValueOnce({ data: { ok: true, booking_id: "dummy" } }).mockResolvedValueOnce({ data: [] });
  expect((await submit("ios")).status).toHaveBeenCalledWith(200);
  expect(rpc.mock.calls[1][0]).toBe("create_showroom_booking_with_notification");
  rpc.mockReset().mockResolvedValueOnce({ error: { code: "57014" } });
  expect((await submit("ios")).status).toHaveBeenCalledWith(503);
  expect(rpc).toHaveBeenCalledTimes(1);
});
