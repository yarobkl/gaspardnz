import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AdminDashboard from "../../src/components/Admin/AdminDashboard.jsx";
import { getDashboardData, subscribeDashboard } from "../../src/services/adminData.js";
import { getAdminPriorities } from "../../src/services/adminPriorities.js";

vi.mock("../../src/services/adminData.js", () => ({
  getDashboardData: vi.fn(async () => ({ current: { visitors: 12 } })),
  subscribeDashboard: vi.fn(() => () => {}),
  listRecentBookingActivity: vi.fn(async () => [{ id: "00000000-0000-4000-8000-000000000001", status: "confirmed", leads: { full_name: "Alma Démo", phone: "0102030405", email: "alma@example.com" } }]),
}));
vi.mock("../../src/services/adminReporting.js", () => ({
  getEmailSummary: vi.fn(async () => ({})),
  getReportingData: vi.fn(async () => ({})),
}));
vi.mock("../../src/services/adminPriorities.js", () => ({
  getAdminPriorities: vi.fn(async () => ({ requests: 34, pending: 2, upcoming: 0, failed: null })),
}));

describe("AdminDashboard priorities", () => {
  it("affiche les urgences avant le trafic, les zéros réels et les données manquantes", async () => {
    const navigate = vi.fn();
    render(<AdminDashboard onNavigate={navigate} />);
    const section = screen.getByRole("region", { name: "À traiter en priorité" });
    const leads = await within(section).findByRole("button", { name: /Nouvelles demandes 34/ });
    expect(within(section).getByRole("button", { name: /Prochains rendez-vous 0/ })).toBeTruthy();
    expect(within(section).getByRole("button", { name: /Mails en échec —/ })).toBeTruthy();
    const bookingLink = await screen.findByRole("link", { name: "Ouvrir le rendez-vous de Alma Démo" });
    expect(bookingLink.getAttribute("href")).toBe("/admin/bookings?booking=00000000-0000-4000-8000-000000000001");
    expect(screen.getByText("0102030405 · alma@example.com")).toBeTruthy();
    expect(getDashboardData).not.toHaveBeenCalled();
    expect(getAdminPriorities).toHaveBeenCalled();
    expect(subscribeDashboard).toHaveBeenCalled();
    fireEvent.click(leads);
    expect(navigate).toHaveBeenCalledWith("crm");
    const detail = screen.getByText("Trafic, acquisition et performance").parentElement;
    expect(detail.open).toBe(false);
    detail.open = true;
    fireEvent(detail, new Event("toggle"));
    await screen.findByText("Visiteurs uniques");
    expect(getDashboardData).toHaveBeenCalledWith(7);
  });
});
