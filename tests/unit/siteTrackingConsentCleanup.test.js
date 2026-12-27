import { beforeEach, describe, expect, it, vi } from "vitest";
const { send } = vi.hoisted(() => ({ send: vi.fn(async () => ({ ok: true })) }));
vi.mock("../../src/services/supabaseClient.js", () => ({ sendPublicEvent: send }));
import { clearSupabaseTrackingData, initializeSupabaseTracking, trackSiteEvent } from "../../src/services/siteTracking.js";
import { saveConsentPreferences } from "../../src/services/consent.js";

describe("Consent cleanup must not prevent public site rendering", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    send.mockClear();
  });

  it("cleans tracking safely on a first visit without consent", async () => {
    expect(() => clearSupabaseTrackingData()).not.toThrow();
    expect(() => initializeSupabaseTracking()()).not.toThrow();
    await trackSiteEvent("page_view");
    expect(send).not.toHaveBeenCalled();
  });

  it("removes existing analytics identifiers including the old booking-intent key after refusal, without deleting consent or unrelated data", async () => {
    saveConsentPreferences({ analytics: false, marketing: false });
    localStorage.setItem("gnz_vid_v2", "old");
    localStorage.setItem("gnz_attribution_v2", "old");
    sessionStorage.setItem("gnz_sid_v2", "old");
    sessionStorage.setItem("gnz_sid_started_v2", "old");
    sessionStorage.setItem("gnz_booking_intents_v2", "old");
    sessionStorage.setItem("unrelated", "keep");
    expect(() => clearSupabaseTrackingData()).not.toThrow();
    expect(localStorage.getItem("gnz_vid_v2")).toBeNull();
    expect(localStorage.getItem("gnz_attribution_v2")).toBeNull();
    expect(sessionStorage.getItem("gnz_sid_v2")).toBeNull();
    expect(sessionStorage.getItem("gnz_sid_started_v2")).toBeNull();
    expect(sessionStorage.getItem("gnz_booking_intents_v2")).toBeNull();
    expect(localStorage.getItem("gnz-consent-v1")).not.toBeNull();
    expect(sessionStorage.getItem("unrelated")).toBe("keep");
    await trackSiteEvent("booking_click");
    expect(send).not.toHaveBeenCalled();
  });
});
