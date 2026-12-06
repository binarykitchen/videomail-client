interface Size {
  width: number;
  height: number;
}

/*
 * Even-pixel rounding sets the canvas ratio a hair apart from the camera's, see
 * UserMedia.createCanvas(). Stretching by that little stays invisible, while fitting
 * would paint black hairlines along every single frame.
 */
const MAX_INVISIBLE_STRETCH = 0.02;

/*
 * Where to draw the camera picture inside the take's frame 📐
 *
 * The frame keeps the size it got when the take started. When the picture changes shape,
 * e.g. on a phone that got turned, it fits inside, centred, instead of getting squeezed.
 */
function getFrameDrawRect(picture: Size, frame: Size) {
  const pictureRatio = picture.width / picture.height;
  const frameRatio = frame.width / frame.height;

  if (Math.abs(pictureRatio / frameRatio - 1) <= MAX_INVISIBLE_STRETCH) {
    return { x: 0, y: 0, width: frame.width, height: frame.height };
  }

  const scale = Math.min(frame.width / picture.width, frame.height / picture.height);
  const width = Math.round(picture.width * scale);
  const height = Math.round(picture.height * scale);

  return {
    x: Math.round((frame.width - width) / 2),
    y: Math.round((frame.height - height) / 2),
    width,
    height,
  };
}

export default getFrameDrawRect;
