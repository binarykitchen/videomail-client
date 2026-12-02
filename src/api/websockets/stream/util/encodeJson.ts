// TextEncoder always writes UTF-8 and keeps no state, so one shared instance will do.
const TEXT_ENCODER = new TextEncoder();

/*
 * A value as UTF-8 JSON bytes, ready for the WebSocket.
 *
 * Browsers send Uint8Array natively. Node's Buffer, which we used before, needed a
 * polyfill in every bundle.
 */
function encodeJson(value: unknown) {
  return TEXT_ENCODER.encode(JSON.stringify(value));
}

export default encodeJson;
