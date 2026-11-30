// Superagent's wording, kept so error reports and anything matching on it stay the same.
const NETWORK_ERROR_MESSAGE =
  "Request has been terminated\nPossible causes: the network is offline, Origin is not allowed by Access-Control-Allow-Origin, the page is being unloaded, etc.";

/*
 * No reply at all: offline, blocked by CORS, refused or dropped. Browsers word that
 * differently ("Failed to fetch", "Load failed", "NetworkError when …"), so use
 * superagent's single message and keep the browser's own error as the cause.
 */
function createNetworkError(method: string, url: string, cause: unknown) {
  return Object.assign(new Error(NETWORK_ERROR_MESSAGE, { cause }), {
    crossDomain: true,
    method,
    url,
  });
}

export default createNetworkError;
