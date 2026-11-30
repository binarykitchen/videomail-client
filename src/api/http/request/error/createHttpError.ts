import type { VideomailResponse } from "../../VideomailResponse";

/*
 * The server answered, but not with a 2xx status. fetch resolves those, superagent
 * rejected them, and the rest of the client still expects a rejection.
 *
 * Shaped like superagent's error, with the same message and fields: findOriginalExc()
 * reads `response.body.error`, and error reports keep the status.
 */
function createHttpError(response: VideomailResponse) {
  const message = response.statusText || response.text || "Unsuccessful HTTP response";

  return Object.assign(new Error(message), {
    status: response.status,
    response,
  });
}

export default createHttpError;
