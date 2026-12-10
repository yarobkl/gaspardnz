import { supabase } from "./supabaseClient.js";
import { actualBookings } from "./bookingRecords.js";

const daysMs = (days) => days * 86_400_000;

export async function getAdminPriorities(client = supabase, now = new Date()) {
  const count = (table) => client.from(table).select("id", { count: "exact", head: true });
  const upcoming = now.toISOString();
  const nextWeek = new Date(now.getTime() + daysMs(7)).toISOString();
  const lastWeek = new Date(now.getTime() - daysMs(7)).toISOString();
  const checks = {
    requests: count("leads").eq("status", "new"),
    pending: actualBookings(count("bookings")).eq("status", "requested").or(`starts_at.is.null,starts_at.gte.${upcoming}`),
    upcoming: actualBookings(count("bookings")).eq("status", "confirmed").gte("starts_at", upcoming).lt("starts_at", nextWeek),
    failed: count("email_messages").is("archived_at", null).in("status", ["failed", "bounced"]).gte("created_at", lastWeek),
  };
  const results = await Promise.allSettled(Object.values(checks));
  return Object.fromEntries(Object.keys(checks).map((key, index) => {
    const result = results[index];
    return [key, result.status === "fulfilled" && !result.value.error ? result.value.count ?? null : null];
  }));
}
