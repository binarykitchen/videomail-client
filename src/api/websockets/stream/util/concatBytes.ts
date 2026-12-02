// Joins byte chunks into one message, in order, like Node's Buffer.concat() did.
function concatBytes(chunks: readonly Uint8Array[]) {
  const totalLength = chunks.reduce((length, chunk) => length + chunk.byteLength, 0);
  const bytes = new Uint8Array(totalLength);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

export default concatBytes;
