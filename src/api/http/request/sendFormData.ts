import Constants from "../../../constants";
import type { VideomailClientOptions } from "../../../types/options";
import createError from "../../../util/error/createError";
import getTimezoneId from "./getTimezoneId";
import sendRequest from "./sendRequest";
import stringifyForm from "./util/stringifyForm";
import stringifyJson from "./util/stringifyJson";

// How each supported form enctype gets written.
const FORM_ENCODERS = new Map([
  [Constants.public.ENC_TYPE_APP_JSON, stringifyJson],
  [Constants.public.ENC_TYPE_FORM, stringifyForm],
]);

/*
 * Posts a host's form data to the form's own action URL, in the configured encoding.
 *
 * Fetch's same-origin default lets the host receive its own cookies, without
 * the Videomail credentials or whitelist key used for API requests.
 */
function sendFormData(
  formData: Record<string, unknown>,
  url: string,
  options: VideomailClientOptions,
) {
  const encode = FORM_ENCODERS.get(options.enctype);

  if (!encode) {
    throw createError({
      err: new Error(`Invalid enctype given: ${options.enctype}`),
      options,
    });
  }

  return sendRequest({
    method: "POST",
    url,
    init: {
      headers: {
        "Content-Type": options.enctype,
        "Timezone-Id": getTimezoneId(),
      },
      body: encode(formData),
    },
    // Same as videomail writes: the host may still be processing a slow submission.
    timeoutMs: options.timeouts.submission,
  });
}

export default sendFormData;
