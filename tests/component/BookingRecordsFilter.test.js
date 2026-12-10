import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { actualBookings } from "../../src/services/bookingRecords.js";

it("applies the booking exclusion and the pending window as separate filters before fetching", async () => {
  const fetch = vi.fn(async () => new Response("[]", {
    status: 200, headers: { "Content-Type": "application/json" },
  }));
  const db = createClient("https://example.test", "mock-key", { global: { fetch } });
  await actualBookings(db.from("bookings").select("id"))
    .eq("status", "requested").or("starts_at.is.null,starts_at.gte.2026-12-10");
  const url = new URL(fetch.mock.calls[0][0]);
  const lanes = url.searchParams.getAll("or");
  expect(lanes).toHaveLength(2);
  expect(lanes[0]).toContain("provider.neq.site");
  expect(lanes[0]).toContain("lead_id.not.is.null");
  expect(lanes[0]).toContain("and(metadata->>page_path.is.null,metadata->>href.is.null)");
  expect(lanes[1]).toBe("(starts_at.is.null,starts_at.gte.2026-12-10)");
});
