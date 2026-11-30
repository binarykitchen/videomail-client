import type { VideomailClientOptions } from "../../types/options";
import type { VideomailThread } from "../../types/thread";
import type { PartialVideomail, Videomail } from "../../types/Videomail";
import type VideomailError from "../../util/error/VideomailError";
import submitForm from "./form/submitForm";
import { FormMethod } from "./FormMethod";
import sendErrorReport from "./report/sendErrorReport";
import getVideomail from "./videomail/getVideomail";
import postVideomail from "./videomail/postVideomail";
import writeVideomail from "./videomail/writeVideomail";

/*
 * The client's one door to the Videomail HTTP API. 🚪
 *
 * It only remembers the options. Each method hands over to a small function:
 *
 *   videomail/  load, create and update videomails
 *   form/       submit the host's own form
 *   report/     send error reports
 *   request/    the only place that knows how HTTP requests are made
 *   error/      turn failed requests into friendly VideomailErrors
 */
class Resource {
  private readonly options: VideomailClientOptions;

  constructor(options: VideomailClientOptions) {
    this.options = options;
  }

  public async getByAlias(alias: string) {
    return (await getVideomail(
      { identifierName: "alias", identifierValue: alias, identifierType: "snapshot" },
      this.options,
    )) as Videomail;
  }

  public async getByKey(key: string) {
    return (await getVideomail(
      { identifierName: "key", identifierValue: key, identifierType: "snapshot" },
      this.options,
    )) as Videomail;
  }

  public async getThreadByAlias(alias: string) {
    return (await getVideomail(
      { identifierName: "alias", identifierValue: alias, identifierType: "thread" },
      this.options,
    )) as VideomailThread;
  }

  public async getThreadByKey(key: string) {
    return (await getVideomail(
      { identifierName: "key", identifierValue: key, identifierType: "thread" },
      this.options,
    )) as VideomailThread;
  }

  public async reportError(err: VideomailError) {
    await sendErrorReport(err, this.options);
  }

  public async post(videomail: PartialVideomail) {
    return await postVideomail(videomail, this.options);
  }

  public async put(videomail: PartialVideomail) {
    return await writeVideomail(FormMethod.PUT, videomail, this.options);
  }

  public async form(formData: Record<string, unknown>, url: string) {
    return await submitForm(formData, url, this.options);
  }
}

export default Resource;
