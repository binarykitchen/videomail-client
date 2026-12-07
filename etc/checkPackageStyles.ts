import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

import { JSDOM } from "jsdom";

const WITH_INLINE_STYLES = "videomail-client";
const WITHOUT_INLINE_STYLES = "videomail-client/no-inline-styles";
const STYLESHEET = "videomail-client/style.css";

const { window } = new JSDOM("", { url: "http://localhost/" });
globalThis.window = window;
globalThis.document = window.document;
const { head } = window.document;
const require = createRequire(import.meta.url);

try {
  await import(import.meta.resolve(WITHOUT_INLINE_STYLES));
  require(WITHOUT_INLINE_STYLES);
  assert.equal(
    head.querySelector("style"),
    null,
    "The opt-in builds must not inject CSS",
  );

  await import(import.meta.resolve(WITH_INLINE_STYLES));
  const injected = head.querySelector("style")?.textContent.trim();
  assert.ok(injected, "The default ESM build must still inject CSS");

  const stylesheet = await readFile(new URL(import.meta.resolve(STYLESHEET)), "utf8");
  assert.ok(stylesheet.trim() === injected, "The stylesheet must match the default CSS");

  require(WITH_INLINE_STYLES);
  assert.equal(
    head.querySelectorAll("style").length,
    2,
    "The default CommonJS build must still inject CSS",
  );
} finally {
  window.close();
}
