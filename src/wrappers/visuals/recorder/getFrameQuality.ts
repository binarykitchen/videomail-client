// Up to this share of the socket's send buffer, frames keep their configured quality.
const FULL_QUALITY_BUFFER_FILL = 0.25;

// Where backpressure has to stop capture, frames get this share of the configured quality.
const LOWEST_QUALITY_FACTOR = 0.5;

/*
 * The image quality for the next frame, given how full the send buffer is 🐢
 *
 * A slow upload used to fill the buffer at full quality until capture had to stop and
 * wait, so Sign Language froze, then jumped. Smaller frames let the upload keep up for
 * longer:
 *
 * - Up to a quarter full, frames keep the configured quality. Healthy connections never
 *   get past that.
 * - From there, the quality falls in a straight line to half of it, reached where
 *   backpressure stops capture. With the default 0.42, that's 0.21.
 */
function getFrameQuality(configuredQuality: number, sendBufferFill: number) {
  const backlog =
    (sendBufferFill - FULL_QUALITY_BUFFER_FILL) / (1 - FULL_QUALITY_BUFFER_FILL);
  const boundedBacklog = Math.min(1, Math.max(0, backlog));

  return configuredQuality * (1 - (1 - LOWEST_QUALITY_FACTOR) * boundedBacklog);
}

export default getFrameQuality;
