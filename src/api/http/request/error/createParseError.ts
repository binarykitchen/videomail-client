/*
 * The reply claimed to be JSON (or form data) but couldn't be parsed. Same message and
 * fields as superagent's error. That one won over the status check, too, so a 500
 * with broken JSON still ends up here.
 */
function createParseError(original: unknown, rawResponse: string, status: number) {
  return Object.assign(new Error("Parser is unable to parse the response"), {
    parse: true,
    original,
    rawResponse,
    status: status || null,
    statusCode: status || null,
  });
}

export default createParseError;
