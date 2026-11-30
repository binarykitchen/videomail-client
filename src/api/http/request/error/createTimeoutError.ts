/*
 * The server took longer than options.timeouts.connection. Same message, code and
 * fields as superagent's timeout error, so reports and host apps see no change.
 *
 * Never let fetch's own AbortError escape instead: the error map turns that name
 * into "webcam unavailable" (a Firefox camera quirk), which would send a Deaf user
 * looking for a broken camera when the network was just slow. 😬
 */
function createTimeoutError(timeoutMs: number) {
  return Object.assign(new Error(`Timeout of ${timeoutMs}ms exceeded`), {
    timeout: timeoutMs,
    code: "ECONNABORTED",
    errno: "ETIME",
  });
}

export default createTimeoutError;
