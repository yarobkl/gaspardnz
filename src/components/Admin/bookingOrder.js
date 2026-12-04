export function orderAdminBookings(rows, view = "upcoming", now = Date.now()) {
  const time = (row) => row.starts_at ? Date.parse(row.starts_at) : NaN;
  const historical = (row) => ["completed", "cancelled", "no_show"].includes(row.status) || (Number.isFinite(time(row)) && time(row) < now);
  const items = view === "all" ? [...rows] : rows.filter((row) => historical(row) === (view === "history"));
  return items.sort((a, b) => {
    if (view === "all" && historical(a) !== historical(b)) return historical(a) ? 1 : -1;
    const ta = time(a), tb = time(b);
    if (!Number.isFinite(ta) || !Number.isFinite(tb)) {
      if (Number.isFinite(ta)) return -1;
      if (Number.isFinite(tb)) return 1;
    } else if (ta !== tb) {
      return (historical(a) ? -1 : 1) * (ta - tb);
    }
    return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
  });
}
