/*
 * The server's reply, including the text and parsed body so SUBMITTED listeners
 * can read both without consuming a stream.
 */
export interface VideomailResponse extends Pick<
  Response,
  "status" | "statusText" | "ok" | "headers"
> {
  // The reply as text, decoded in its declared charset.
  text: string;

  /*
   * JSON and form replies parsed, null for anything else such as HTML.
   *
   * TODO(types) Separate the Videomail API and host form payload contracts before
   * narrowing this. Host forms can return their own fields.
   */
  body: any;
}
