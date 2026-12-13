import { Capacitor } from "@capacitor/core";
import { normalizeRequestOrigin } from "../../shared/request-origin.js";

// Attribution commerciale uniquement, jamais utilisée comme preuve d'identité.
export function currentSubmissionOrigin() {
  const platform = Capacitor.getPlatform?.();
  return Capacitor.isNativePlatform?.() ? normalizeRequestOrigin(platform) : "web";
}
