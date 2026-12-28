import { afterEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { APP_STORE_REVIEW_URL, advanceReviewSession, createReviewSession, sendNativeReviewAction } from "../../src/services/nativeReview.js";

afterEach(() => { delete window.webkit; vi.restoreAllMocks(); });

describe("StoreKit review eligibility", () => {
  it("never prompts on launch or after passive waiting", () => {
    const state = createReviewSession();
    for (let t = 1_000; t <= 120_000; t += 1_000) expect(advanceReviewSession(state, t, true)).toBe(false);
    expect(state.activeMs).toBe(0);
  });
  it("requires 60 seconds of engaged foreground use and a real scroll", () => {
    const state = createReviewSession();
    for (let t = 1_000; t <= 60_000; t += 1_000) {
      if (t % 10_000 === 1_000) state.lastInteraction = t;
      expect(advanceReviewSession(state, t, true)).toBe(false);
    }
    state.scrollDistance = 400;
    state.lastInteraction = state.lastScroll = 60_000;
    expect(advanceReviewSession(state, 61_000, true)).toBe(false);
    expect(advanceReviewSession(state, 62_000, true)).toBe(false);
    expect(advanceReviewSession(state, 63_000, true)).toBe(true);
    state.hasRequested = true;
    expect(advanceReviewSession(state, 64_000, true)).toBe(false);
  });
  it("ignores background time, long suspension, and avoids a blocked flow", () => {
    const state = createReviewSession();
    state.lastInteraction = 0;
    advanceReviewSession(state, 1_000, true);
    advanceReviewSession(state, 62_000, false);
    state.lastInteraction = 62_000;
    advanceReviewSession(state, 120_000, true);
    expect(state.activeMs).toBe(1_000);
    Object.assign(state, { activeMs: 65_000, scrollDistance: 500, lastInteraction: 120_000, lastScroll: 120_000, pageSince: 120_000 });
    expect(advanceReviewSession(state, 124_000, false)).toBe(false);
    state.pageSince = 125_000;
    expect(advanceReviewSession(state, 125_000, true)).toBe(false);
    expect(advanceReviewSession(state, 128_000, true)).toBe(true);
  });
  it("never requests on other platforms or unapproved bridge actions", () => {
    const postMessage = vi.fn();
    window.webkit = { messageHandlers: { gnzNativeReview: { postMessage } } };
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const platform = vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    expect(sendNativeReviewAction("auto")).toBe(false);
    platform.mockReturnValue("ios");
    expect(sendNativeReviewAction("rate-5-stars")).toBe(false);
    expect(sendNativeReviewAction("auto")).toBe(true);
    expect(sendNativeReviewAction("manual")).toBe(true);
    expect(postMessage.mock.calls).toEqual([[{ action: "auto" }], [{ action: "manual" }]]);
    expect(APP_STORE_REVIEW_URL).toBe("https://apps.apple.com/app/id6829908641?action=write-review");
  });
  it("falls back safely when the bridge is not available", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");
    expect(sendNativeReviewAction("manual")).toBe(false);
    window.webkit = { messageHandlers: { gnzNativeReview: { postMessage: () => { throw new Error("offline"); } } } };
    expect(sendNativeReviewAction("manual")).toBe(false);
  });
});
