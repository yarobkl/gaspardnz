const parseTime = (value) => value ? Date.parse(value) : NaN;
const hasText = (value) => typeof value === "string" && value.trim().length > 0;
const flagged = (value) => value === true || value === "true";

export function classifyBooking(row) {
  const meta = row?.metadata || {};
  const lead = row?.leads || {};
  if ([meta.internal_test, meta.is_test, lead.metadata?.internal_test, lead.metadata?.is_test].some(flagged)) return "test";
  const customer = row?.customers || {};
  const hasContact = [lead.email, lead.phone, customer.email, customer.phone, meta.invitee_email, meta.invitee_phone, meta.email, meta.phone].some(hasText);
  const hasDate = Number.isFinite(parseTime(row?.starts_at));
  const hasProviderRecord = ["calendly", "calcom", "cal.com"].includes(row?.provider) && hasText(row.external_id);
  if (hasDate && (hasContact || hasProviderRecord)) return "booking";
  if (!hasDate && !hasContact && !row?.lead_id && !row?.customer_id && !row?.external_id &&
      ["site", "calendly"].includes(row?.provider) && Object.hasOwn(meta, "href") && Object.hasOwn(meta, "page_path")) return "trace";
  return "review";
}

export function summarizeBookings(rows, now = Date.now()) {
  const result = { pending: 0, pendingPast: 0, upcoming: 0, confirmed: 0, completed: 0, cancelled: 0, noShow: 0, trace: 0, review: 0 };
  for (const row of rows) {
    const kind = classifyBooking(row);
    if (kind === "test") continue;
    if (kind !== "booking") { result[kind]++; continue; }
    const start = parseTime(row.starts_at);
    if (row.status === "requested") {
      result[start >= now ? "pending" : "pendingPast"]++;
    }
    if (row.status === "confirmed") {
      result.confirmed++;
      if (start >= now && start < now + 7 * 86400000) result.upcoming++;
    }
    if (row.status === "completed") result.completed++;
    if (row.status === "cancelled") result.cancelled++;
    if (row.status === "no_show") result.noShow++;
  }
  return result;
}

export function parisDayStart(now = new Date()) {
  // Resolve local midnight rather than subtracting a fixed 24-hour duration.
  const paris = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const parts = (date) => Object.fromEntries(paris.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  const { year, month, day } = parts(now);
  const target = Date.UTC(year, month - 1, day);
  let candidate = target;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(candidate));
    candidate += target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  }
  return new Date(candidate).toISOString();
}
