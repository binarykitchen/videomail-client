import superagent from "superagent";

import Constants from "../../../constants";
import type { VideomailClientOptions } from "../../../types/options";
import type { FormMethodType } from "../FormMethod";
import getTimezoneId from "./getTimezoneId";

// Every write to the Videomail API identifies the site and the user's time zone.
function sendToApi(
  method: FormMethodType,
  url: string,
  body: object,
  options: VideomailClientOptions,
) {
  return superagent(method, url)
    .query({ [Constants.WHITELIST_KEY_LABEL]: options.whitelistKey })
    .set("Timezone-Id", getTimezoneId())
    .withCredentials()
    .send(body)
    .timeout(options.timeouts.connection);
}

export default sendToApi;
