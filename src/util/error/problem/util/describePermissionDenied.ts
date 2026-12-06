import { WEBCAM_PROBLEM } from "../../constants";

/*
 * Tells people where to allow their camera again 🎥
 *
 * Apps such as Videomail's iOS app have no browser, so "browser settings" sent people
 * looking for something that isn't there. In apps, camera access is a switch per app in
 * the device's settings.
 */
function describePermissionDenied(isAppWebView: boolean) {
  const whereToAllow = isAppWebView
    ? "Please allow camera access for this app in your device settings."
    : "Please allow camera access in your browser settings.";

  return {
    message: "Permission denied",
    // Notices render as plain text; "\n" becomes a line break (white-space: pre-line).
    explanation: `We cannot access your webcam.\n${whereToAllow} Also check that no other app is using your webcam.`,
    classList: WEBCAM_PROBLEM,
  };
}

export default describePermissionDenied;
