import type { VideomailClientOptions } from "../../../types/options";
import getBrowser from "../../browser/getBrowser";

// Each browser asks for webcam access its own way, so point users to the right place.
function explainNoAccess(options: VideomailClientOptions) {
  const browser = getBrowser(options);

  if (browser.isChromeBased()) {
    return "Click on the allow button to grant access to your webcam";
  }

  if (browser.isFirefox()) {
    return "Please grant Firefox access to your webcam";
  }

  /*
   * No answer came for minutes: an unanswered prompt or a camera that hangs. It used to
   * say the system blocks access, which was wrong for people who simply hadn't answered.
   */
  return "Please allow camera access when asked. If you already did, check that no other app is using your webcam.";
}

export default explainNoAccess;
