import getMediaType from "../../getMediaType";
import type { VideomailResponse } from "../../VideomailResponse";
import createHttpError from "../error/createHttpError";
import parseBodyOrThrow from "./parseBodyOrThrow";

function createVideomailResponse(response: Response, text: string) {
  const { status, statusText, ok, headers } = response;

  // The media type stays in Content-Type. Fetch's response.type means something else (e.g. "cors").
  const videomailResponse: VideomailResponse = {
    status,
    statusText,
    ok,
    headers,
    text,
    body: parseBodyOrThrow(getMediaType(headers), text, status),
  };

  if (!ok) {
    throw createHttpError(videomailResponse);
  }

  return videomailResponse;
}

export default createVideomailResponse;
