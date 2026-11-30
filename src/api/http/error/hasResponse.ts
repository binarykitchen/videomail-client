// HTTP errors keep the server's reply; transport errors have no reply to attach.
function hasResponse(exc: unknown): exc is Error & { response: unknown } {
  return exc instanceof Error && "response" in exc;
}

export default hasResponse;
