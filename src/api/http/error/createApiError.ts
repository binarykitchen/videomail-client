import type { VideomailClientOptions } from "../../../types/options";
import createError from "../../../util/error/createError";
import findOriginalExc from "./findOriginalExc";

// Turns a failed request into a VideomailError, preferring the server's own error details.
function createApiError(exc: unknown, options: VideomailClientOptions) {
  return createError({ exc: findOriginalExc(exc), options });
}

export default createApiError;
