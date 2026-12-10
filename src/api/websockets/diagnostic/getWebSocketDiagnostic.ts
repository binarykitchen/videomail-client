/*
 * Some browser environments reject valid WebSocket URLs during construction.
 *
 * During investigation:
 * - URL parsing succeeded and the page used HTTPS.
 * - Both a bare wss:// URL and a simple query threw SyntaxError on construction.
 * - User agents looked like Chrome, and navigator.webdriver was false.
 *
 * These probes test construction, not connectivity or the visitor's identity.
 *
 * Both probe URLs are valid, and the spec lets the constructor throw a SyntaxError only
 * for a URL it can't parse, a wrong scheme or a fragment:
 * https://websockets.spec.whatwg.org/#dom-websocket-websocket
 *
 * So a SyntaxError from a probe proves this browser's WebSocket isn't the real one 🕵️
 * In Dec 2026, a "Chrome 148" threw "Failed to create a WebSocket: the provided URL is
 * invalid." for wss://videomail.io, while the real Chrome 148 says "The URL '…' is
 * invalid." An extension, security software or a modified browser build swapped it, and
 * no change to our URL or our server can fix that.
 */

import getAutomationSignals from "../../../util/getAutomationSignals";
import getConstructorDetails from "./util/getConstructorDetails";
import getEdgeCodes from "./util/getEdgeCodes";
import getLanguagesValue from "./util/getLanguagesValue";
import hasControlCharacters from "./util/hasControlCharacters";
import probeWebSocketConstructor from "./util/probeWebSocketConstructor";

/*
 * Only SyntaxErrors count. Others can be legitimate: Firefox, for example, throws a
 * SecurityError when the host page's Content Security Policy blocks our server. That's
 * a site setup problem we still want to hear about.
 */
function isRejectedAsInvalid(probeResult: string) {
  return probeResult.startsWith("SyntaxError:");
}

function getWebSocketDiagnostic(url2Connect: string) {
  const constructor = getConstructorDetails();
  let urlParsedProtocol = "invalid";
  let endpoint: string | undefined;

  try {
    const url = new URL(url2Connect);
    urlParsedProtocol = url.protocol;
    endpoint = `${url.origin}${url.pathname}`;
  } catch (_exc) {
    // Keep "invalid" when parsing fails.
  }

  const urlHasWhitespace = /\s/u.test(url2Connect);
  const urlHasControlChars = hasControlCharacters(url2Connect);
  const urlHasReplacementChar = url2Connect.includes("\uFFFD");
  const probeBase = probeWebSocketConstructor("wss://videomail.io");
  const probeWithSimpleQuery = probeWebSocketConstructor("wss://videomail.io/?a=b");
  const rejectsValidUrls = [probeBase, probeWithSimpleQuery].some(isRejectedAsInvalid);
  const automation = getAutomationSignals();

  /*
   * Version 5 moved the last fields of the old one-line text summary in here. That text
   * used to end up in the on-screen explanation, so people saw all of it 🙈 Our reports
   * already carry these details in the error's cause.
   */
  const details = {
    version: 5,
    constructor,
    endpoint,
    urlLength: url2Connect.length,
    urlParsedProtocol,
    urlHasWhitespace,
    urlHasControlChars,
    urlHasReplacementChar,
    urlFirstCodes: getEdgeCodes(url2Connect, 4),
    urlLastCodes: getEdgeCodes(url2Connect, 4, true),
    probeBase,
    probeSimpleQuery: probeWithSimpleQuery,
    rejectsValidUrls,
    locationProtocol: location.protocol,
    secureContext: globalThis.isSecureContext,
    online: navigator.onLine,
    languages: getLanguagesValue(),
    visibilityState: document.visibilityState,
    topLevel: window.top === window,
  };

  return {
    // Socket failures and language settings are diagnostics, not proof of a bot.
    looksAutomated: automation.webdriver || automation.userAgentMatched,
    rejectsValidUrls,
    details,
  };
}

export default getWebSocketDiagnostic;
