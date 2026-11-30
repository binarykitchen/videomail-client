import superagent from "superagent";

import Constants from "../../../constants";
import type { VideomailClientOptions } from "../../../types/options";
import getTimezoneId from "./getTimezoneId";

/*
 * Reads JSON from the Videomail API.
 *
 * Reads send the whitelist key as a header, while writes put it in the query string.
 * Keep it that way: both are what the server receives today.
 */
function getFromApi(url: string, options: VideomailClientOptions) {
  return superagent("get", url)
    .type("json")
    .set("Accept", "application/json")
    .withCredentials()
    .set("Timezone-Id", getTimezoneId())
    .set(Constants.WHITELIST_KEY_LABEL, options.whitelistKey)
    .timeout(options.timeouts.connection);
}

export default getFromApi;
