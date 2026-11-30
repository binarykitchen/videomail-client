import Constants from "../../constants";
import type { VideomailClientOptions } from "../../types/options";

/*
 * The address the recorder streams to, with the site's whitelist key attached.
 *
 * Browser WebSockets cannot send custom headers, so the key travels in the query
 * string instead. See https://github.com/websockets/ws/issues/467.
 *
 * Throws a TypeError when socketUrl isn't a valid URL.
 */
function getSocketUrl({
  socketUrl,
  whitelistKey,
}: Pick<VideomailClientOptions, "socketUrl" | "whitelistKey">) {
  const url = new URL(socketUrl);

  // searchParams takes care of encoding the key.
  url.searchParams.set(Constants.WHITELIST_KEY_LABEL, whitelistKey);

  return url.toString();
}

export default getSocketUrl;
