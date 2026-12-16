import { supabase } from "./supabaseClient.js";
import { listAdminBookingFacts } from "./adminData.js";
import { parisDayStart, summarizeBookings } from "./adminBookingFacts.js";

export async function getAudienceToday(client = supabase, now = new Date()) {
  const visitors = new Set();
  const dayStart = parisDayStart(now);
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from("analytics_events").select("visitor_id")
      .eq("event_name", "page_view").gte("created_at", dayStart).lt("created_at", now.toISOString())
      .order("id").range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const row of data || []) if (row.visitor_id) visitors.add(row.visitor_id);
    if ((data || []).length < pageSize) return visitors.size;
  }
}

export async function getAdminPriorities(client = supabase, now = new Date()) {
  const count = (table) => client.from(table).select("id", { count: "exact", head: true });
  const lastWeek = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const [requests, bookings, failed, audience] = await Promise.allSettled([
    count("leads").eq("status", "new").or("metadata->>internal_test.is.null,metadata->>internal_test.neq.true").or("metadata->>is_test.is.null,metadata->>is_test.neq.true"),
    listAdminBookingFacts({ client }).then((rows) => summarizeBookings(rows, now.getTime())),
    count("email_messages").is("archived_at", null).in("status", ["failed", "bounced"]).gte("created_at", lastWeek),
    getAudienceToday(client, now),
  ]);
  const total = (result) => result.status === "fulfilled" && !result.value.error ? result.value.count ?? null : null;
  const facts = bookings.status === "fulfilled" ? bookings.value : {};
  return { requests: total(requests), pending: facts.pending ?? null, upcoming: facts.upcoming ?? null, failed: total(failed), audience: audience.status === "fulfilled" ? audience.value : null };
}
