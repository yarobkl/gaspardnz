import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AdminBookings from "../../src/components/Admin/AdminBookings.jsx";
import { listBookings } from "../../src/services/adminData.js";
import { classifyBooking, parisDayStart, summarizeBookings } from "../../src/services/adminBookingFacts.js";

const mock = vi.hoisted(() => ({ updateBooking: vi.fn() }));
vi.mock("../../src/services/adminData.js", () => ({
  listBookings: vi.fn(async () => [
    { id:"a", status:"requested", provider:"site", title:"Ancien clic", metadata:{ href:"#reserver", page_path:"/" } },
    { id:"b", status:"confirmed", provider:"calendly", title:"Ancienne confirmation", metadata:{ href:"", page_path:"/" } },
    { id:"c", status:"requested", provider:"site", title:"Demande réelle", starts_at:"2031-01-02T10:00Z", leads:{ email:"contact@example.test" } },
    { id:"d", status:"requested", provider:"site", title:"Fiche incomplète", lead_id:"lead-1" },
  ]),
  getIntegrationSettings: vi.fn(async () => []),
  updateBooking: mock.updateBooking,
  getBookingById: vi.fn(),
}));

it("sépare demandes actionnables, anciennes traces et fiches incomplètes, sans modifier l’historique", async () => {
  render(<AdminBookings user={{role:"owner"}} />);
  expect(await screen.findByText("Demande réelle")).toBeTruthy();
  expect(screen.queryByText("Ancien clic")).toBeNull();
  const view = screen.getByLabelText("Période des rendez-vous");
  fireEvent.change(view, {target:{value:"trace"}});
  fireEvent.click(await screen.findByText("Ancienne confirmation"));
  expect(within(screen.getByRole("complementary")).getByLabelText("Statut")).toBeDisabled();
  fireEvent.change(view, {target:{value:"review"}});
  expect(await screen.findByText("Fiche incomplète")).toBeTruthy();
  expect(mock.updateBooking).not.toHaveBeenCalled();
});

it("ne compte pas une trace ou un test comme rendez-vous et respecte minuit à Paris", () => {
  const genuine = {provider:"calendly",external_id:"booking-1",status:"confirmed",starts_at:"2026-12-17T10:00:00Z"};
  expect(classifyBooking(genuine)).toBe("booking");
  expect(classifyBooking({ ...genuine, leads:{metadata:{is_test:true}} })).toBe("test");
  const traces = Array.from({length:177},()=>({provider:"site",status:"requested",metadata:{href:"",page_path:"/"}}));
  const stats = summarizeBookings([genuine,...traces], Date.parse("2026-12-16T11:00:00Z"));
  expect(stats).toMatchObject({pending:0,upcoming:1,confirmed:1,trace:177});
  expect(parisDayStart(new Date("2026-12-16T12:00:00Z"))).toBe("2026-12-15T23:00:00.000Z");
  expect(parisDayStart(new Date("2026-03-29T12:00:00Z"))).toBe("2026-03-28T23:00:00.000Z");
  expect(parisDayStart(new Date("2026-10-25T12:00:00Z"))).toBe("2026-10-24T22:00:00.000Z");
});

it("recharge les réservations après 30 secondes et affiche la demande entrante", async () => {
  vi.useFakeTimers();
  try {
    listBookings.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id:"new", provider:"gaspardnz", status:"requested", starts_at:"2031-02-02T10:00Z", title:"Nouvelle demande réelle", leads:{ phone:"0600000001" } },
    ]);
    const result = render(<AdminBookings user={{role:"owner"}} />);
    await act(async () => {});
    expect(screen.queryByText("Nouvelle demande réelle")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(screen.getByText("Nouvelle demande réelle")).toBeTruthy();
    result.unmount();
  } finally { vi.useRealTimers(); }
});
