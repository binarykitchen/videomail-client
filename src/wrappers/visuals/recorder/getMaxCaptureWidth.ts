import type { VideomailClientOptions } from "../../../types/options";

/*
 * The widest frame we capture when the host sets no size. Browsers pick this width
 * by default, too. Plenty for Sign Language, and small enough for most uploads. 📏
 */
const DEFAULT_MAX_CAPTURE_WIDTH_PX = 640;

/*
 * How wide captured frames may get, in pixels. The camera request and the capture
 * canvas share this rule, so both ask for the same size.
 *
 * The page layout used to decide here: a 1200 px wide form captured 1200×674 frames,
 * about five times the bytes of 400×300, on every connection.
 *
 * - A configured width wins.
 * - A configured height on its own limits the frames by itself, keeping the camera's ratio.
 * - Without either, frames stay within DEFAULT_MAX_CAPTURE_WIDTH_PX.
 */
function getMaxCaptureWidth({ video }: Pick<VideomailClientOptions, "video">) {
  if (video.width) {
    return video.width;
  }

  return video.height ? undefined : DEFAULT_MAX_CAPTURE_WIDTH_PX;
}

export default getMaxCaptureWidth;
