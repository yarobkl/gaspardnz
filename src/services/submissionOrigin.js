import { Capacitor } from "@capacitor/core";

// Attribution hints only: validate on the server and never use this as authorization.
export function currentSubmissionOrigin() {
  const platform = Capacitor.getPlatform();
  return platform === "ios" || platform === "android" ? platform : "web";
}
