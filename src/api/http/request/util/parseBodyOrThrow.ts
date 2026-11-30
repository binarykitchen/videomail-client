import createParseError from "../error/createParseError";
import parseBody from "./parseBody";

// Parse errors win over the status check, as they did with superagent.
function parseBodyOrThrow(type: string, text: string, status: number) {
  try {
    return parseBody(type, text);
  } catch (exc) {
    throw createParseError(exc, text, status);
  }
}

export default parseBodyOrThrow;
