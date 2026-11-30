import type { VideomailClientOptions } from "../../../types/options";
import createApiError from "../error/createApiError";
import sendFormData from "../request/sendFormData";

/*
 * Submits the host's own form, such as a contact form, to its action URL.
 * That happens instead of a video upload or, with a video, after it.
 */
async function submitForm(
  formData: Record<string, unknown>,
  url: string,
  options: VideomailClientOptions,
) {
  try {
    return await sendFormData(formData, url, options);
  } catch (exc) {
    throw createApiError(exc, options);
  }
}

export default submitForm;
