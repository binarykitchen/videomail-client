export interface RequestDetails {
  // As given, e.g. "get" or "POST": network errors report it that way, like before.
  method: string;
  url: string;
  // Everything else fetch needs, such as headers, body and credentials.
  init: Omit<RequestInit, "method" | "signal">;
  timeoutMs: number;
}
