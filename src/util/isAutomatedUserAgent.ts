import { isbot } from "isbot";

// isbot leaves out custom "Puppeteer/…" user agents, which our old pattern caught.
const PUPPETEER_PATTERN = /\bpuppeteer\b/iu;

/*
 * Whether the user agent belongs to a crawler or a headless browser 🤖
 *
 * isbot keeps a curated, maintained list. Our own /bot/ pattern also matched phones
 * such as the CUBOT, whose in-app browsers put the model name into their user agent,
 * so those people never got a recorder.
 *
 * Engines without regex lookbehind (Safari before 16.4) get isbot's simpler fallback
 * pattern, which behaves much like our old one.
 */
function isAutomatedUserAgent(userAgent = navigator.userAgent) {
  return isbot(userAgent) || PUPPETEER_PATTERN.test(userAgent);
}

export default isAutomatedUserAgent;
