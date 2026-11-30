import parseFormReply from "./parseFormReply";

const FORM_TYPE = "application/x-www-form-urlencoded";

// Match JSON and structured suffixes such as "+json", but not JSON sequences.
const JSON_TYPE_PATTERN = /[/+]json(?:$|[^-\w])/iu;

/*
 * Parses JSON and form replies. Anything else, such as HTML, stays in the
 * response's text and its body is null.
 *
 * Throws when a reply that claims to be JSON or form data doesn't parse.
 */
function parseBody(mediaType: string, text: string) {
  if (!text) {
    return null;
  }

  if (mediaType === FORM_TYPE) {
    return parseFormReply(text);
  }

  if (JSON_TYPE_PATTERN.test(mediaType)) {
    return JSON.parse(text);
  }

  return null;
}

export default parseBody;
