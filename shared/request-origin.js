export const requestOrigins = Object.freeze({ ios: "App iPhone", android: "App Android", web: "Site web" });

export function normalizeRequestOrigin(value) {
  return typeof value === "string" && Object.hasOwn(requestOrigins, value) ? value : null;
}

export function requestOriginLabel(value) {
  return requestOrigins[normalizeRequestOrigin(value)] || null;
}

export function recordOriginLabel(record) {
  if (record?.provider === "calcom" || record?.source === "Cal.com") return "Cal.com";
  if (record?.request_type === "whatsapp_contact" && record?.metadata?.entry_point === "parler_a_gaspard_ios") return "App iPhone";
  return requestOriginLabel(record?.metadata?.submission_origin);
}
