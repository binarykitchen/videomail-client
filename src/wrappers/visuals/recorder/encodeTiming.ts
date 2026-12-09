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

/*
 * How long the average has to stay too slow before it counts 🫨 One or two slow encodes
 * used to be enough: a hiccup, such as a screenshot or a notification sliding in, tipped
 * the average over, and the preferred type was gone for the rest of the visit. Lasting
 * slowness, such as a phone getting hot, still counts.
 */
const LASTING_SLOWNESS_MS = 2000;

export interface EncodeTiming {
  encodes: number;
  averageMs: number;
  // Roughly how long the average has been too slow, back to 0 once it keeps up.
  slowForMs: number;
}

/*
 * Over budget once an encode takes more than half a frame interval on average. The
 * other half stays free for drawing the frame and everything else on the page.
 */
function isOverBudget(averageMs: number, frameIntervalMs: number) {
  return averageMs > frameIntervalMs / 2;
}

/*
 * A running average, so a later slowdown, such as a phone getting hot, still counts.
 *
 * Capture encodes one frame at a time, so a slow encode stands for a whole frame interval,
 * or longer when the encode took longer. That's the time without a clock, which would
 * count pauses and the gaps between takes as slowness, too.
 */
function addEncodeTime(timing: EncodeTiming | undefined, encodeMs: number, fps: number) {
  const frameIntervalMs = 1000 / fps;

  const averageMs = timing
    ? timing.averageMs + (encodeMs - timing.averageMs) * NEWEST_ENCODE_WEIGHT
    : encodeMs;

  const slowForMs = isOverBudget(averageMs, frameIntervalMs)
    ? (timing?.slowForMs ?? 0) + Math.max(encodeMs, frameIntervalMs)
    : 0;

  return { encodes: (timing?.encodes ?? 0) + 1, averageMs, slowForMs };
}

// addEncodeTime() takes the frame rate now, so _fps is left over for callers still passing it.
function isTooSlowForFrameRate(timing: EncodeTiming, _fps?: number) {
  return (
    timing.encodes >= ENCODES_BEFORE_JUDGING && timing.slowForMs >= LASTING_SLOWNESS_MS
  );
}

export { addEncodeTime, isTooSlowForFrameRate };
