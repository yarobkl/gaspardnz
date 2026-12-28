export const HOME_PHOTO_INTERVAL_MS = 48 * 60 * 60 * 1000;
export const HOME_PHOTO_FALLBACK = "/images/home-photo-gaspardnz.webp";
const HOST = "imvjudhhtcdmtyhfhksm.supabase.co";
export function validHomePhoto(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      ((url.hostname === HOST && url.pathname.startsWith("/storage/v1/object/public/site-media/")) ||
       (url.hostname === "gaspardnz.style" && url.pathname.startsWith("/images/"))) &&
      /\.(webp|jpe?g|png|avif)$/i.test(url.pathname);
  } catch { return false; }
}
export function normalizeHomePhotoSchedule(value) {
  if (!value || !Array.isArray(value.photos)) return null;
  const start = Date.parse(value.start_at);
  if (!Number.isFinite(start)) return null;
  const photos = [...new Set(value.photos.filter(validHomePhoto))].slice(0,12);
  return photos.length ? { start_at: new Date(start).toISOString(), photos } : null;
}
export function pickHomePhoto(value, now = Date.now()) {
  const schedule = normalizeHomePhotoSchedule(value);
  if (!schedule) return HOME_PHOTO_FALLBACK;
  const elapsed = now - Date.parse(schedule.start_at);
  if (!Number.isFinite(elapsed) || elapsed < 0) return HOME_PHOTO_FALLBACK;
  return schedule.photos[Math.floor(elapsed / HOME_PHOTO_INTERVAL_MS) % schedule.photos.length];
}
