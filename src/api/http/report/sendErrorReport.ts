import type { VideomailClientOptions } from "../../../types/options";
import sanitizeErrorReport from "../../../util/error/sanitise/sanitizeErrorReport";
import type VideomailError from "../../../util/error/VideomailError";
import { FormMethod } from "../FormMethod";
import sendToApi from "../request/sendToApi";
import collectMediaDiagnostics from "./collectMediaDiagnostics";
import createErrorReport from "./createErrorReport";

/*
 * Sends an error report to the Videomail server, which emails it to the developers. 📮
 *
 * Personal data is filtered out first, see docs/PRIVACY_ERROR_REPORTING.md.
 */
async function sendErrorReport(err: VideomailError, options: VideomailClientOptions) {
  const url = `${options.apiUrl}/client-error/`;
  const report = createErrorReport(err, await collectMediaDiagnostics(), options);

  // Send plain JSON, not a live Error instance.
  await sendToApi(FormMethod.POST, url, sanitizeErrorReport(report), options);
}

export default sendErrorReport;
