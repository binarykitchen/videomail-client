import createDecoder from "./createDecoder";

// The charset parameter of a Content-Type, e.g. "iso-8859-1" in "text/html; charset=iso-8859-1".
const CHARSET_PATTERN = /;\s*charset\s*=\s*"?([^";\s]+)/iu;

/*
 * Reads a reply as text, in the charset the server declared.
 *
 * fetch's own text() always assumes UTF-8, while superagent's XHR honoured the charset.
 * Host forms on older sites may still reply in something like ISO-8859-1.
 */
async function readText(response: Response) {
  const bytes = await response.arrayBuffer();
  const charset = CHARSET_PATTERN.exec(response.headers.get("content-type") ?? "")?.[1];

  return createDecoder(charset).decode(bytes);
}

export default readText;
