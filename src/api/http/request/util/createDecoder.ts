// Unknown charset labels fall back to UTF-8, just like XHR.
function createDecoder(charset: string | undefined) {
  try {
    return new TextDecoder(charset);
  } catch {
    return new TextDecoder();
  }
}

export default createDecoder;
