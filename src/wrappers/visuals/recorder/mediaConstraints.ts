import type { Dimension } from "../../../types/dimension";
import type { VideomailUserMediaReadyParams } from "../../../types/events/params";
import type { VideomailClientOptions } from "../../../types/options";
import { isAudioEnabled } from "../../../util/options/audio";
import getMaxCaptureWidth from "./getMaxCaptureWidth";

interface UserMediaConstraintsParams {
  options: VideomailClientOptions;
  facingMode: ConstrainDOMString;
  // Obsolete: the camera's width no longer follows the layout, see getMaxCaptureWidth().
  _limitedWidth?: Dimension | undefined;
  userMediaParams?: VideomailUserMediaReadyParams | undefined;
}

function createUserMediaConstraints({
  options,
  facingMode,
  userMediaParams,
}: UserMediaConstraintsParams) {
  const video: MediaTrackConstraints = {
    facingMode: userMediaParams?.switchingFacingMode || facingMode,
    frameRate: { ideal: options.video.fps },
  };

  // Ask for the width we capture at most, not for the container's width.
  const maxCaptureWidth = getMaxCaptureWidth(options);

  if (maxCaptureWidth) {
    video.width = { ideal: maxCaptureWidth };
  }

  if (options.video.height) {
    video.height = { ideal: options.video.height };
  }

  return {
    audio: isAudioEnabled(options),
    video,
  };
}

export default createUserMediaConstraints;
