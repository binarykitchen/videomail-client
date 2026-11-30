import { serializeError } from "serialize-error";

import type { FullVideomailErrorData } from "../../../types/error";
import type { VideomailClientOptions } from "../../../types/options";
import type VideomailError from "../../../util/error/VideomailError";
import getVersions from "../../../util/getVersions";
import type { MediaDiagnostics } from "./collectMediaDiagnostics";

/*
 * Everything the developers get to see about an error, before sanitising.
 *
 * Mind the field order: it's also the order of the JSON the server receives.
 */
function createErrorReport(
  err: VideomailError,
  media: MediaDiagnostics,
  options: VideomailClientOptions,
) {
  const fullVideomailErrorData: FullVideomailErrorData = {
    versions: getVersions(options),
    diagnostics: media.diagnostics,
    browser: err.browser,
    code: err.code,
    cause: err.cause instanceof Error ? serializeError(err.cause) : err.cause,
    device: err.device,
    engine: err.engine,
    err: err.err ? serializeError(err.err) : undefined,
    explanation: err.explanation,
    location: err.location,
    logLines: err.logLines,
    orientation: err.orientation,
    os: err.os,
    screen: err.screen,
    whitelistKey: err.whitelistKey,
    status: err.status,
    title: err.title,
    message: err.message,
    stack: err.stack,
    supportedConstraints: media.supportedConstraints,
    enumerateDevices: media.enumerateDevices,
    usedConstraints: err.usedConstraints,
  };

  return fullVideomailErrorData;
}

export default createErrorReport;
