import type { VideomailClientOptions } from "../../../types/options";
import type { FormMethodType } from "../FormMethod";
import getTimezoneId from "./getTimezoneId";
import sendRequest from "./sendRequest";
import appendWhitelistKey from "./util/appendWhitelistKey";
import stringifyJson from "./util/stringifyJson";

// Every write to the Videomail API identifies the site and the user's time zone.
function sendToApi(
  method: FormMethodType,
  url: string,
  body: object,
  options: VideomailClientOptions,
) {
  return sendRequest({
    method,
    url: appendWhitelistKey(url, options.whitelistKey),
    init: {
      headers: {
        "Content-Type": "application/json",
        "Timezone-Id": getTimezoneId(),
      },
      body: stringifyJson(body),
      // Cross-origin, so cookies only go along when asked for, like superagent's withCredentials().
      credentials: "include",
    },
    timeoutMs: options.timeouts.connection,
  });
}

export default sendToApi;
