// The 16-bit PCM full scale. Peaks map to ±32767, just like audio-sample did.
const INT16_FULL_SCALE = 0x7fff;

/*
 * Turns Web Audio's Float32 samples into the 16-bit PCM bytes our server expects 🎙️
 *
 * This replaces our audio-sample package, which wrapped the result in Node's Buffer
 * and so pulled Node polyfills into every bundle.
 *
 * Samples are clamped to -1…1 first, and NaN becomes silence. The bytes follow the
 * platform's byte order, which is little-endian on every device we run on.
 */
function encodePcm16(samples: Float32Array) {
  const pcm = Int16Array.from(
    samples,
    (sample) => Math.min(1, Math.max(-1, sample)) * INT16_FULL_SCALE,
  );

  return new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

export default encodePcm16;
