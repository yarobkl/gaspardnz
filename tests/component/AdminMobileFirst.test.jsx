import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import AdminBookings from "../../src/components/Admin/AdminBookings.jsx";
import AdminEmails from "../../src/components/Admin/AdminEmails.jsx";

vi.mock("../../src/services/adminData.js", () => ({
  listBookings: vi.fn(async () => [
    { id:"r1", provider:"gaspardnz", status:"requested", starts_at:"2031-02-02T10:00:00Z", leads:{ full_name:"Prospect de démonstration", email:"contact@example.test", phone:"0600000001" } },
  ]),
  getIntegrationSettings: vi.fn(async () => []),
  listEmails: vi.fn(async () => [
    { id:"m1", recipient:"contact@example.test", subject:"Confirmation showroom", status:"sent", sent_at:"2026-12-15T08:00:00Z" },
  ]),
  getBookingById: vi.fn(), updateBooking: vi.fn(),
}));
vi.mock("../../src/services/adminReporting.js", () => ({ getEmailSummary:vi.fn(async () => ({sent:1})) }));

const compact = () => vi.stubGlobal("matchMedia", vi.fn((query) => ({ matches:query.includes("max-width"), addEventListener:vi.fn(), removeEventListener:vi.fn() })));
afterEach(() => vi.unstubAllGlobals());

it("sur iPhone : ouvrir le détail, retrouver les coordonnées et revenir à la liste sans tableau latéral", async () => {
  compact();
  render(<AdminBookings user={{role:"viewer"}} />);
  const title = await screen.findByText("Prospect de démonstration");
  expect(screen.queryByRole("table")).toBeNull();
  const accordion = title.closest("details");
  expect(accordion.open).toBe(false);
  fireEvent.click(title.closest("summary"));
  // jsdom n’implémente pas toujours le comportement par défaut de summary.
  accordion.open = true;
  expect(within(accordion).getByText("0600000001")).toBeTruthy();
  fireEvent.click(within(accordion).getByRole("button",{name:"Ouvrir la fiche"}));
  expect(await screen.findByRole("complementary")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:/Retour aux réservations/}));
  expect(await screen.findByText("Prospect de démonstration")).toBeTruthy();
});

it("le journal e-mail mobile conserve le statut et les détails dans des cartes", async () => {
  compact();
  render(<AdminEmails />);
  const title = await screen.findByText("Confirmation showroom");
  const accordion = title.closest("details");
  expect(accordion.open).toBe(false);
  expect(within(accordion.querySelector("summary")).getByText("Envoyé")).toBeTruthy();
  accordion.open = true;
  expect(within(accordion).getByText("contact@example.test")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

it("sur ordinateur le tableau reste en place", async () => {
  render(<AdminBookings user={{role:"viewer"}} />);
  expect(await within(screen.getByRole("table")).findByText("Prospect de démonstration")).toBeTruthy();
  expect(screen.queryByRole("group",{name:"Liste des réservations"})).toBeNull();
});
