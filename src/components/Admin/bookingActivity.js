const statuses = {
  requested: "Nouvelle demande de rendez-vous",
  confirmed: "Rendez-vous confirmé",
  cancelled: "Rendez-vous annulé",
  completed: "Rendez-vous terminé",
  no_show: "Rendez-vous manqué",
};
const bookingIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function bookingIdFromSearch(search = "") {
  const id = new URLSearchParams(search).get("booking");
  return id && bookingIdPattern.test(id) ? id : null;
}

export function bookingActivityItem(row) {
  const id = row.id && bookingIdPattern.test(row.id) ? row.id : null;
  return {
    id,
    label: statuses[row.status] || "Rendez-vous",
    name: row.leads?.full_name || row.customers?.full_name || row.metadata?.invitee_name || "Nom non renseigné",
    email: row.leads?.email || row.customers?.email || row.metadata?.invitee_email || null,
    phone: row.leads?.phone || row.customers?.phone || row.metadata?.invitee_phone || null,
    start: row.starts_at || null,
    changed: row.updated_at || row.created_at || null,
    href: id ? `/admin/bookings?booking=${encodeURIComponent(id)}` : null,
  };
}
