import { version as videomailClientVersion } from "../../../../package.json";
import type { VideomailClientOptions } from "../../../types/options";
import type { PartialVideomail } from "../../../types/Videomail";
import getBrowser from "../../../util/browser/getBrowser";
import sanitizeUrl from "../../../util/url/sanitizeUrl";
import createApiError from "../error/createApiError";
import { FormMethod } from "../FormMethod";
import applyDefaultValues from "./applyDefaultValues";
import writeVideomail from "./writeVideomail";

/*
 * Sends a freshly recorded videomail to the server.
 *
 * Fills in the host's defaults first and adds what support needs for troubleshooting.
 * Then the host gets one last chance to adjust it.
 */
async function postVideomail(
  videomail: PartialVideomail,
  options: VideomailClientOptions,
) {
  const newVideomail: PartialVideomail = applyDefaultValues(videomail, options.defaults);

  if (!newVideomail.versions) {
    newVideomail.versions = {};
  }

  // Keep the client version and recording page for troubleshooting.
  newVideomail.versions.videomailClient = videomailClientVersion;

  // The page path is all support needs. Credentials, query strings and fragments
  // can carry tokens or personal data, and this value is stored with the video.
  newVideomail.recordLocation = sanitizeUrl(window.location.href);

  const browser = getBrowser(options);
  newVideomail.browserStats = browser.getUsefulData();

  // A throwing host callback ends up as a VideomailError, too.
  try {
    const { callbacks } = options;

    // Called as a method, so the host's callback keeps its `this`.
    const finalVideomail = callbacks.adjustFormDataBeforePosting
      ? callbacks.adjustFormDataBeforePosting(newVideomail)
      : newVideomail;

    return await writeVideomail(FormMethod.POST, finalVideomail, options);
  } catch (exc) {
    throw createApiError(exc, options);
  }
}

export default postVideomail;
