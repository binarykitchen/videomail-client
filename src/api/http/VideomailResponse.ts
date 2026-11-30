/*
 * What the Videomail API, or a host form's server, replied. Host apps receive it with
 * the SUBMITTED event.
 *
 * It keeps the field names of superagent's response, which this client used before
 * fetch. So host code reading, say, response.body or response.status keeps working.
 */
export interface VideomailResponse {
  // The HTTP status, e.g. 200. statusCode is the same number under its older name.
  status: number;

  // @deprecated Use status instead.
  statusCode: number;

  // The reason phrase, e.g. "OK". Empty over HTTP/2.
  statusText: string;

  // Always true here: other statuses reject with an error instead.
  ok: boolean;

  // The media type without parameters, e.g. "application/json". Empty if none was sent.
  type: string;

  // Header names in lowercase. content-type is always there, null if none was sent.
  headers: Record<string, string | null>;

  // The same object as headers, under its older name.
  header: Record<string, string | null>;

  // The reply as text, decoded in its declared charset.
  text: string;

  /*
   * JSON and form replies parsed, null for anything else such as HTML.
   *
   * TODO(types) Superagent typed this as any, and host code like
   * response.body.videomail relies on that. Typing it properly would break them.
   */
  body: any;
}
