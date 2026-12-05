/*
 * How long frames take to encode, per image type ⏱️
 *
 * Capture encodes one frame at a time, so a type that encodes slower than the frame
 * rate allows costs frames. In Chrome and Firefox, WebP takes 6 to 24 times longer
 * than JPEG, for only 17–33% fewer bytes. Fast desktops barely notice, but slower
 * phones lose frames, and jerky signing is harder to read.
 */

// The first encodes warm the encoder up and run slow, so wait a little before judging.
const ENCODES_BEFORE_JUDGING = 10;

// How much the newest encode counts in the running average. Higher reacts faster.
const NEWEST_ENCODE_WEIGHT = 0.2;

export interface EncodeTiming {
  encodes: number;
  averageMs: number;
}

// A running average, so a later slowdown, such as a phone getting hot, still counts.
function addEncodeTime(timing: EncodeTiming | undefined, encodeMs: number) {
  if (!timing) {
    return { encodes: 1, averageMs: encodeMs };
  }

  return {
    encodes: timing.encodes + 1,
    averageMs: timing.averageMs + (encodeMs - timing.averageMs) * NEWEST_ENCODE_WEIGHT,
  };
}

/*
 * Too slow once an encode takes more than half a frame interval on average. The other
 * half stays free for drawing the frame and everything else on the page.
 */
function isTooSlowForFrameRate(timing: EncodeTiming, fps: number) {
  const frameIntervalMs = 1000 / fps;

  return (
    timing.encodes >= ENCODES_BEFORE_JUDGING && timing.averageMs > frameIntervalMs / 2
  );
}

export { addEncodeTime, isTooSlowForFrameRate };
