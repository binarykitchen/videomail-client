// HTTP errors carry the server's reply, just like our old API client superagent's did.
// See createHttpError().
function hasResponse(exc: unknown): exc is Error & { response: unknown } {
  return exc instanceof Error && "response" in exc;
}

export default hasResponse;
