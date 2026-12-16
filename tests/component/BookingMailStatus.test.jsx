import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import BookingMailStatus from "../../src/components/Admin/BookingMailStatus.jsx";
import AdminBookings from "../../src/components/Admin/AdminBookings.jsx";

const id = "4ea1b847-3837-43cb-96e4-04cd5e0e4b7f";
vi.mock("../../src/services/supabaseClient.js", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) } },
}));
vi.mock("../../src/services/adminData.js", () => ({
  listBookings: vi.fn(async () => [{ id, provider: "gaspardnz", status: "requested", starts_at: "2031-12-15T12:00:00Z", title: "Demande Démo", leads: { email: "demo@example.test" } }]),
  getIntegrationSettings: vi.fn(async () => []),
  getBookingById: vi.fn(),
  updateBooking: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());

it("distinguishes SMTP acceptance from delivery, then shows an uncertain result on refresh", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ ok:true, json:async () => ({ notification: { state:"sent", updated_at:"2026-12-13T11:00:00Z" } }) })
    .mockResolvedValueOnce({ ok:true, json:async () => ({ notification: { state:"uncertain" } }) });
  vi.stubGlobal("fetch", fetchMock);
  render(<BookingMailStatus bookingId={id} />);
  expect(await screen.findByText("Accepté par le serveur mail")).toBeVisible();
  expect(screen.getByText(/boîte de réception n’est pas confirmée/)).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(id), expect.objectContaining({ headers: { Authorization:"Bearer test-token" } }));
  fireEvent.click(screen.getByRole("button", { name:"Actualiser le statut" }));
  expect(await screen.findByText("Envoi à vérifier")).toBeVisible();
  expect(screen.getByText(/Aucun renvoi automatique/)).toBeVisible();
});
it("does not look up mail tracking for a read-only account", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<AdminBookings user={{ role:"viewer" }} />);
  fireEvent.click(await screen.findByText("Demande Démo"));
  expect(within(screen.getByRole("complementary")).queryByText("Mail à l’équipe")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
