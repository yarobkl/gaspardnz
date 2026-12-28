import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { advanceReviewSession, createReviewSession, REVIEW_PAGES, sendNativeReviewAction } from "../services/nativeReview.js";

const dialogOpen = () => !!document.querySelector('[role="dialog"], dialog[open]');
const textInputFocused = () => document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]');
const readScroll = () => window.scrollY || document.scrollingElement?.scrollTop || 0;

// Only the packaged iOS UI can initiate an automatic request. Safe routes are
// intentional: never overlay a booking, contact, fullscreen photo or article.
export function useNativeReview(page, blocked) {
  const session = useRef(null);
  const stateRef = useRef({ page, blocked });
  stateRef.current = { page, blocked };

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "ios" ||
        typeof window.webkit?.messageHandlers?.gnzNativeReview?.postMessage !== "function") return undefined;
    if (!session.current) session.current = createReviewSession(performance.now());
    const state = session.current;
    let lastPage = stateRef.current.page;
    let lastPosition = readScroll();
    let lastGesture = -Infinity;
    let touching = false;
    let wasAvailable = false;
    const available = () => document.visibilityState === "visible" && REVIEW_PAGES.has(stateRef.current.page)
      && !stateRef.current.blocked && !dialogOpen() && !textInputFocused();
    const synchronizePage = now => {
      if (lastPage !== stateRef.current.page) {
        lastPage = stateRef.current.page;
        state.pageSince = now;
        lastPosition = readScroll();
        // Ignore the programmatic scroll-to-top accompanying tab navigation.
        lastGesture = -Infinity;
      }
    };
    const interact = event => {
      if (!event.isTrusted) return; // never count a synthetic action or an app-generated scroll
      const now = performance.now();
      synchronizePage(now);
      if (!available() || !event.target?.closest?.("#gnz-native-main")) return;
      lastGesture = now;
      state.lastInteraction = now;
    };
    const start = event => { if (event.isTrusted) touching = true; interact(event); };
    const end = event => { touching = false; interact(event); };
    const scroll = () => {
      const now = performance.now();
      synchronizePage(now);
      const position = readScroll();
      const travel = Math.abs(position - lastPosition);
      lastPosition = position;
      if (!available() || now - lastGesture > 2_500 || !travel || now - state.pageSince < 500) return;
      state.scrollDistance += travel;
      state.lastScroll = now;
      state.lastInteraction = now;
      // A genuine momentum scroll extends the gesture window without needing a
      // second touch, but page changes clear this window above.
      lastGesture = now;
    };
    const onVisibilityChange = () => {
      const now = performance.now();
      state.lastTick = state.pageSince = now;
      state.lastInteraction = lastGesture = -Infinity;
      touching = false;
      wasAvailable = false;
    };
    const listeners = [["pointerdown", start], ["pointermove", interact], ["pointerup", end], ["pointercancel", end], ["touchstart", start], ["touchmove", interact], ["touchend", end], ["touchcancel", end], ["wheel", interact], ["keydown", interact]];
    for (const [type, fn] of listeners) document.addEventListener(type, fn, { passive: true });
    window.addEventListener("scroll", scroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    const timer = window.setInterval(() => {
      const now = performance.now();
      synchronizePage(now);
      const safe = available();
      // Transitioning to or from a blocked flow must not create active time
      // retroactively or cause an immediate prompt when the screen closes.
      if (safe !== wasAvailable) {
        state.lastTick = state.pageSince = now;
        lastPosition = readScroll();
        wasAvailable = safe;
      }
      if (advanceReviewSession(state, now, safe) && !touching) {
        // Only one attempt in this app session; Swift also has a persistent
        // 180-day local cooldown, and StoreKit owns its own display quota.
        state.hasRequested = true;
        sendNativeReviewAction("auto");
      }
    }, 1_000);
    return () => {
      for (const [type, fn] of listeners) document.removeEventListener(type, fn);
      window.removeEventListener("scroll", scroll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearInterval(timer);
    };
  }, []);
}
