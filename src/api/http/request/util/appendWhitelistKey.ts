import Constants from "../../../../constants";

/*
 * Writes send the whitelist key in the query string, reads send it as a header.
 *
 * Encoded the way superagent's query() did, so the server sees the very same URLs.
 */
function appendWhitelistKey(url: string, whitelistKey: string) {
  const separator = url.includes("?") ? "&" : "?";
  const name = encodeURI(Constants.WHITELIST_KEY_LABEL);

  return `${url}${separator}${name}=${encodeURIComponent(whitelistKey)}`;
}

export default appendWhitelistKey;
