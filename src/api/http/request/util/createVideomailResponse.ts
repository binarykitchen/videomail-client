import type { VideomailResponse } from "../../VideomailResponse";
import createHttpError from "../error/createHttpError";
import parseBodyOrThrow from "./parseBodyOrThrow";

/*
 * Turns a fetch reply into the response object superagent used to resolve with, so
 * host apps reading response.body or response.status in SUBMITTED keep working.
 *
 * Throws like superagent did, when the reply doesn't parse or the status isn't 2xx.
 */
function createVideomailResponse(response: Response, text: string) {
  const headers: Record<string, string | null> = Object.fromEntries(response.headers);

  // Superagent always set this one, and null when the server sent none.
  headers["content-type"] = response.headers.get("content-type");

  // The media type without parameters, e.g. "text/html" for "text/html; charset=utf-8".
  const type = (headers["content-type"] ?? "").split(/ *; */u)[0] ?? "";

  const videomailResponse: VideomailResponse = {
    status: response.status,
    statusCode: response.status,
    statusText: response.statusText,
    ok: response.ok,
    type,
    headers,
    // Same object under its older name, just like superagent.
    header: headers,
    text,
    body: parseBodyOrThrow(type, text, response.status),
  };

  if (!response.ok) {
    throw createHttpError(videomailResponse);
  }

  return videomailResponse;
}

export default createVideomailResponse;
