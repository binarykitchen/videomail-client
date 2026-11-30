import superagent from "superagent";

import Constants from "../../../constants";
import type { VideomailClientOptions } from "../../../types/options";
import createError from "../../../util/error/createError";
import getTimezoneId from "./getTimezoneId";

// Superagent's names for the encodings a host form can use.
const FORM_TYPES = new Map([
  [Constants.public.ENC_TYPE_APP_JSON, "json"],
  [Constants.public.ENC_TYPE_FORM, "form"],
]);

/*
 * Posts a host's form data to the form's own action URL, in the configured encoding.
 *
 * That's usually the host's server, so no Videomail credentials or whitelist key here.
 */
function sendFormData(
  formData: Record<string, unknown>,
  url: string,
  options: VideomailClientOptions,
) {
  const formType = FORM_TYPES.get(options.enctype);

  if (!formType) {
    throw createError({
      err: new Error(`Invalid enctype given: ${options.enctype}`),
      options,
    });
  }

  return superagent
    .post(url)
    .type(formType)
    .set("Timezone-Id", getTimezoneId())
    .send(formData)
    .timeout(options.timeouts.connection);
}

export default sendFormData;
