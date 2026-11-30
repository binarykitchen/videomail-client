import parseBody from "./parseBody";

// Keep the HTTP status when a malformed body prevents us from reading the server's error.
function parseBodyOrThrow(mediaType: string, text: string, status: number) {
  try {
    return parseBody(mediaType, text);
  } catch (cause) {
    throw Object.assign(new Error("Parser is unable to parse the response", { cause }), {
      status,
    });
  }
}

export default parseBodyOrThrow;
