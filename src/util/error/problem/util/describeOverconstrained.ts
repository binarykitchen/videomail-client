import type { VideomailClientOptions } from "../../../../types/options";
import { WEBCAM_PROBLEM } from "../../constants";
import type { HTTPVideomailErrorLike } from "../../HTTPVideomailError";
import describeNoDevicesFound from "./describeNoDevicesFound";

// Browsers name settings in camelCase. "frameRate" reads better as "frame rate".
function toWords(constraint: string) {
  return constraint.replace(/([a-z])([A-Z])/gu, "$1 $2").toLowerCase();
}

/*
 * An OverconstrainedError names the setting the camera cannot meet, such as "width".
 *
 * Safari names none when it finds no camera, or no microphone, at all. It then rejects
 * with "Invalid constraint" instead of a NotFoundError, even when every constraint is
 * just an ideal, which is never too strict. The iOS Simulator and Macs without a
 * camera do that, for example. 📷❓
 *
 * See validateRequestConstraintsAfterEnumeration() in
 * https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/mediastream/RealtimeMediaSourceCenter.cpp
 */
function describeOverconstrained(
  { constraint }: Pick<HTTPVideomailErrorLike, "constraint">,
  options: VideomailClientOptions,
) {
  if (!constraint) {
    return describeNoDevicesFound(options);
  }

  return {
    message: "Your webcam cannot use these settings",
    explanation: `It does not support the requested ${toWords(constraint)}.`,
    classList: WEBCAM_PROBLEM,
  };
}

export default describeOverconstrained;
