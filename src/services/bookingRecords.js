// The old web analytics endpoint stored CTA opens as pending bookings.
// Keep the traffic signal in analytics, but exclude these anonymous rows
// from operational booking lists and counts.
export function actualBookings(query) {
  return query.or("provider.neq.site,provider.is.null,lead_id.not.is.null,starts_at.not.is.null,external_id.not.is.null,and(metadata->>page_path.is.null,metadata->>href.is.null)");
}
