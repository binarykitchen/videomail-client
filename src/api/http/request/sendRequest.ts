import type { RequestDetails } from "./types";
import createVideomailResponse from "./util/createVideomailResponse";
import fetchText from "./util/fetchText";

/*
 * The one place in the client that talks HTTP. 📡
 *
 * Reads the reply once, then checks the HTTP status and parses the payload for callers.
 */
async function sendRequest(details: RequestDetails) {
  const { response, text } = await fetchText(details);

  return createVideomailResponse(response, text);
}

export default sendRequest;
