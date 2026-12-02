import { describe, expect, test } from "vitest";

import getAutomationSignals from "../getAutomationSignals";
import isAutomatedUserAgent from "../isAutomatedUserAgent";

describe("isAutomatedUserAgent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)",
    "Mozilla/5.0 HeadlessChrome/152.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) Puppeteer/24.0.0",
  ])("detects %s", (userAgent) => {
    expect(isAutomatedUserAgent(userAgent)).toBe(true);
  });

  // CUBOT phones put their model name, with its "bot", into in-app browser user agents.
  test.each([
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 10; CUBOT X30 Build/QP1A.190711.020; wv) " +
      "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 " +
      "Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/494.0.0.55.73;]",
  ])("allows the regular browser %s", (userAgent) => {
    expect(isAutomatedUserAgent(userAgent)).toBe(false);
  });

  test.each([true, false])(
    "keeps webdriver=%s distinct from user-agent detection",
    (webdriver) => {
      vi.stubGlobal("navigator", {
        userAgent: "Mozilla/5.0 Chrome/156.0.0.0",
        webdriver,
      });

      expect(getAutomationSignals()).toEqual({ webdriver, userAgentMatched: false });
    },
  );
});
