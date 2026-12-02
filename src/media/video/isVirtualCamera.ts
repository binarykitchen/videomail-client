/*
 * Known virtual camera names, matched as whole words 🎥
 *
 * Plain substrings were too eager: "obs" also matched real OBSBOT webcams, which
 * signers like for their auto-framing. OBS's own "OBS Virtual Camera" still matches.
 */
const VIRTUAL_CAMERA_LABEL_PATTERN =
  /\b(?:obs|virtual|manycam|vcam|splitcam|droidcam)\b/iu;

/*
 * Checks if a video track is likely from a virtual camera based on its label.
 * Returns true if the label contains a known virtual camera name as a whole word.
 *
 * In this check, do not check capabilities. Because missing frame-rate capabilities or an unavailable `getCapabilities()` API do not classify a camera as virtual.
 */
function isVirtualCamera(videoTrack: Pick<MediaStreamTrack, "label">) {
  return VIRTUAL_CAMERA_LABEL_PATTERN.test(videoTrack.label);
}

export default isVirtualCamera;
