const NETWORK_ERROR_MESSAGE =
  "Request has been terminated\nPossible causes: the network is offline, Origin is not allowed by Access-Control-Allow-Origin, the page is being unloaded, etc.";

/*
 * Fetch can't tell a CORS block from an offline or dropped connection. Give users
 * the same explanation across browsers and keep the browser's error as the cause.
 */
function createNetworkError(method: string, url: string, cause: unknown) {
  return Object.assign(new Error(NETWORK_ERROR_MESSAGE, { cause }), {
    method,
    url,
  });
}

export default createNetworkError;
