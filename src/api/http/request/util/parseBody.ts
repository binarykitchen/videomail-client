import parseFormReply from "./parseFormReply";

const FORM_TYPE = "application/x-www-form-urlencoded";

// Superagent's test: "/json" or a "+json" suffix, but not "/json-seq".
const JSON_TYPE_PATTERN = /[/+]json(?:$|[^-\w])/iu;

/*
 * Parses JSON and form replies, like superagent did. Anything else, such as HTML,
 * stays in the response's text and its body is null.
 *
 * Throws when a reply that claims to be JSON or form data doesn't parse.
 */
function parseBody(type: string, text: string) {
  if (!text) {
    return null;
  }

  if (type === FORM_TYPE) {
    return parseFormReply(text);
  }

  if (JSON_TYPE_PATTERN.test(type)) {
    return JSON.parse(text);
  }

  return null;
}

export default parseBody;
