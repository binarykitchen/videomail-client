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
        // Our previous API client using Superagent sent this even without a body.
        // Kept, so the server and the browser's CORS preflight see exactly the same request as before.
        // TODO Consider whether this header is still necessary with fetch, or if it can be removed like in the future refactor.
        "Content-Type": "application/json",
        Accept: "application/json",
        "Timezone-Id": getTimezoneId(),
        [Constants.WHITELIST_KEY_LABEL]: options.whitelistKey,
      },
      // Cross-origin, so cookies only go along when asked for, like superagent's withCredentials().
      credentials: "include",
    },
    timeoutMs: options.timeouts.connection,
  });
}

export default getFromApi;
