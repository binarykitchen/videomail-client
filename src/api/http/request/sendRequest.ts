import type { RequestDetails } from "./types";
import createVideomailResponse from "./util/createVideomailResponse";
import fetchText from "./util/fetchText";

/*
 * The one place in the client that talks HTTP. 📡
 *
 * Sends a request with the browser's fetch and resolves or rejects exactly like
 * superagent did before, so nothing above this layer can tell the difference.
 */
async function sendRequest(details: RequestDetails) {
  const { response, text } = await fetchText(details);

  // Throws for replies that don't parse and for statuses other than 2xx.
  return createVideomailResponse(response, text);
}

export default sendRequest;
