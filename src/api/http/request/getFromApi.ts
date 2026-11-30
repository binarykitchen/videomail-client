import Constants from "../../../constants";
import type { VideomailClientOptions } from "../../../types/options";
import getTimezoneId from "./getTimezoneId";
import sendRequest from "./sendRequest";

/*
 * Reads JSON from the Videomail API.
 *
 * Reads send the whitelist key as a header, while writes put it in the query string.
 * Keep it that way: both are what the server receives today.
 */
function getFromApi(url: string, options: VideomailClientOptions) {
  return sendRequest({
    method: "get",
    url,
    init: {
      headers: {
        // Ask for JSON without setting a content type on a bodyless request.
        Accept: "application/json",
        "Timezone-Id": getTimezoneId(),
        [Constants.WHITELIST_KEY_LABEL]: options.whitelistKey,
      },
      // The API can be cross-origin, so send session cookies explicitly.
      credentials: "include",
    },
    timeoutMs: options.timeouts.connection,
  });
}

export default getFromApi;
