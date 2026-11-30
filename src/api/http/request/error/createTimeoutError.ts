/*
 * Never let the fetch AbortError escape: the error map turns that name
 * into "webcam unavailable" (a Firefox camera quirk), which would send a Deaf user
 * looking for a broken camera when the network was just slow. 😬
 */
function createTimeoutError(timeoutMs: number) {
  return Object.assign(new Error(`Timeout of ${timeoutMs}ms exceeded`), {
    timeout: timeoutMs,
    name: "TimeoutError",
  });
}

export default createTimeoutError;
