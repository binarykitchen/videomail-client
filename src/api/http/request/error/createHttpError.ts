import type { VideomailResponse } from "../../VideomailResponse";

/*
 * Fetch resolves even for failing HTTP statuses. Reject them here and keep the
 * parsed reply so findOriginalExc() can surface the server's own error details.
 */
function createHttpError(response: VideomailResponse) {
  const message = response.statusText || response.text || "Unsuccessful HTTP response";

  return Object.assign(new Error(message), {
    status: response.status,
    response,
  });
}

export default createHttpError;
