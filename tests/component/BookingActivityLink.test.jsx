import React from "react";
import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdminBookings from "../../src/components/Admin/AdminBookings.jsx";
import { getBookingById, updateBooking } from "../../src/services/adminData.js";

const bookingId = "00000000-0000-4000-8000-000000000001";
vi.mock("../../src/services/adminData.js", () => ({
  listBookings: vi.fn(async () => []),
  getIntegrationSettings: vi.fn(async () => []),
  getBookingById: vi.fn(async (id) => ({
    id, status: "confirmed", starts_at: "2026-09-27T18:45:00.000Z",
    leads: { full_name: "Alma Démo", phone: "0102030405", email: "alma@example.com" },
  })),
  updateBooking: vi.fn(),
}));
afterEach(() => window.history.replaceState({}, "", "/"));

it("ouvre par identifiant une fiche absente de la liste récente, sans la modifier", async () => {
  window.history.replaceState({}, "", `/admin/bookings?booking=${bookingId}`);
  render(<AdminBookings user={{ role: "editor" }} />);
  const detail = screen.getByRole("complementary");
  const name = await within(detail).findByText("Alma Démo");
  expect(getBookingById).toHaveBeenCalledWith(bookingId);
  expect(within(detail).getByText("alma@example.com · 0102030405")).toBeTruthy();
  expect(name).toHaveFocus();
  expect(within(detail).getByLabelText("Statut")).toBeDisabled();
  expect(updateBooking).not.toHaveBeenCalled();
});
