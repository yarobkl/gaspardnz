import { afterEach, expect, it, vi } from "vitest";
import { listBookingAvailability, requestBooking } from "../../src/services/bookingAvailability.js";

const fake = vi.hoisted(() => ({ native: vi.fn(), http: vi.fn() }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: fake.native, getPlatform: () => fake.native() ? "ios" : "web" },
  CapacitorHttp: { request: fake.http },
}));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("récupère les créneaux depuis le domaine réel en mode natif", async () => {
  fake.native.mockReturnValue(true);
  fake.http.mockResolvedValue({ status: 200, data: '{"availability":[{"service_date":"2026-12-10"}]}' });
  expect(await listBookingAvailability()).toHaveLength(1);
  expect(fake.http).toHaveBeenCalledWith(expect.objectContaining({ url: "https://gaspardnz.style/api/booking?route=availability", method: "GET" }));
});

it("transmet le JSON depuis iPhone et remonte les refus sans fausse confirmation", async () => {
  fake.native.mockReturnValue(true);
  fake.http.mockResolvedValue({ status: 409, data: { error: "Créneau indisponible" } });
  const form = { email: "test@example.com", full_name: "Alma démo" };
  await expect(requestBooking(form)).rejects.toThrow("Créneau indisponible");
  expect(fake.http).toHaveBeenCalledWith(expect.objectContaining({ url: "https://gaspardnz.style/api/booking?route=request", method: "POST", data: { ...form, submission_origin: "ios" } }));
});

it("conserve l’appel sur le domaine courant en mode web", async () => {
  fake.native.mockReturnValue(false);
  const fetcher = vi.fn(async () => ({ status: 200, json: async () => ({ availability: [] }) }));
  vi.stubGlobal("fetch", fetcher);
  expect(await listBookingAvailability()).toEqual([]);
  expect(fetcher).toHaveBeenCalledWith("/api/booking?route=availability", expect.objectContaining({ method: "GET" }));
  expect(fake.http).not.toHaveBeenCalled();
});

it("identifie explicitement une demande showroom web même sur Safari iPhone", async () => {
  fake.native.mockReturnValue(false);
  const fetcher = vi.fn(async () => ({ status: 200, json: async () => ({ ok: true }) }));
  vi.stubGlobal("fetch", fetcher);
  await requestBooking({ full_name: "Alma démo", submission_origin: "ios" });
  expect(fetcher).toHaveBeenCalledWith("/api/booking?route=request", expect.objectContaining({
    body: JSON.stringify({ full_name: "Alma démo", submission_origin: "web" }),
  }));
});
