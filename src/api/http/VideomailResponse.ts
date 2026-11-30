import type { Response } from "superagent";

/*
 * What the Videomail API, or a host form's server, replied. Host apps receive it with
 * the SUBMITTED event.
 *
 * Still superagent's response type. Giving it our own name means the rest of the
 * client never needs to know which HTTP library sits underneath.
 */
export type VideomailResponse = Response;
