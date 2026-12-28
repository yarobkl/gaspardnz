import { Capacitor } from "@capacitor/core";

// The App Store decides whether an automatic prompt actually appears. This app
// sends a request only; it neither records a rating nor creates a custom prompt.
export const APP_STORE_REVIEW_URL = "https://apps.apple.com/app/id6829908641?action=write-review";
export const REVIEW_MIN_ACTIVE_MS = 60_000;
export const REVIEW_SCROLL_DISTANCE = 320;
export const REVIEW_PAUSE_MS = 3_000;
export const REVIEW_IDLE_MS = 30_000;
export const REVIEW_PAGES = new Set(["services", "gallery", "news"]);

export function sendNativeReviewAction(action) {
  if (typeof window === "undefined" || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "ios") return false;
  if (action !== "auto" && action !== "manual") return false;
  const bridge = window.webkit?.messageHandlers?.gnzNativeReview;
  if (typeof bridge?.postMessage !== "function") return false;
  try { bridge.postMessage({ action }); return true; }
  catch { return false; }
}

// In-memory only. Count real foreground browsing; a backgrounded app, a
// suspended timer and a long unattended screen never add usage time.
export function createReviewSession(now = 0) {
  return { activeMs: 0, scrollDistance: 0, lastInteraction: -Infinity,
    lastScroll: -Infinity, lastTick: now, pageSince: now, hasRequested: false };
}

export function advanceReviewSession(state, now, available) {
  const elapsed = now - state.lastTick;
  state.lastTick = now;
  if (available && elapsed > 0 && elapsed <= 2_500 && now - state.lastInteraction <= REVIEW_IDLE_MS)
    state.activeMs += elapsed;
  return available && !state.hasRequested && state.activeMs >= REVIEW_MIN_ACTIVE_MS
    && state.scrollDistance >= REVIEW_SCROLL_DISTANCE
    && now - state.pageSince >= REVIEW_PAUSE_MS
    && now - state.lastInteraction >= REVIEW_PAUSE_MS
    && now - state.lastScroll >= REVIEW_PAUSE_MS
    && now - state.lastInteraction < REVIEW_IDLE_MS;
}
