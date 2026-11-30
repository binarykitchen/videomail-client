import type { VideomailClientOptions } from "../../../types/options";
import type { PartialVideomail } from "../../../types/Videomail";
import createError from "../../../util/error/createError";
import createApiError from "../error/createApiError";
import type { FormMethodType } from "../FormMethod";
import { FormMethod } from "../FormMethod";
import sendToApi from "../request/sendToApi";

// Creates a videomail with POST or updates one with PUT. Public videomails go on the wall.
async function writeVideomail(
  method: FormMethodType,
  videomail: PartialVideomail,
  options: VideomailClientOptions,
) {
  const path = videomail.public ? "wall" : "videomail";
  let url = `${options.apiUrl}/${path}/`;

  if (method === FormMethod.PUT) {
    if (videomail.public) {
      throw createError({
        message: "A public videomail cannot be updated.",
        options,
      });
    }

    if (!videomail.key) {
      throw createError({
        message: "A videomail key is required when updating a videomail.",
        options,
      });
    }

    url += encodeURIComponent(videomail.key);
  }

  try {
    return await sendToApi(method, url, videomail, options);
  } catch (exc) {
    throw createApiError(exc, options);
  }
}

export default writeVideomail;
