import { afterEach, expect, it, vi } from "vitest";
import { postNotification } from "../../src/services/notificationTransport.js";

const fake = vi.hoisted(() => ({ native: vi.fn(), http: vi.fn() }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: fake.native },
  CapacitorHttp: { request: fake.http },
}));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("envoie les coordonnées déjà enregistrées depuis iPhone à l’API GaspardNZ", async () => {
  fake.native.mockReturnValue(true);
  fake.http.mockResolvedValue({ status: 200, data: '{"success":true}' });
  expect(await postNotification("whatsapp", { leadId: "test-id" })).toEqual({ success: true });
  expect(fake.http).toHaveBeenCalledWith(expect.objectContaining({
    url: "https://gaspardnz.style/api/notify-whatsapp-contact",
    method: "POST", data: { leadId: "test-id" },
    headers: expect.objectContaining({ Origin: "https://gaspardnz.style" }),
  }));
});

it("conserve l’URL web et n’annonce pas de réussite sur un rejet SMTP", async () => {
  fake.native.mockReturnValue(false);
  const fetcher = vi.fn(async () => ({ status: 502, json: async () => ({ success: false }) }));
  vi.stubGlobal("fetch", fetcher);
  await expect(postNotification("partner", {})).rejects.toThrow("pas confirmé");
  expect(fetcher).toHaveBeenCalledWith("/api/send-email", expect.objectContaining({ method: "POST" }));
});

it("ne confond pas une page locale ou un succès HTTP avec un envoi serveur", async () => {
  fake.native.mockReturnValue(true);
  fake.http.mockResolvedValue({ status: 200, data: "<html>" });
  await expect(postNotification("whatsapp", {})).rejects.toThrow("pas confirmé");
});
