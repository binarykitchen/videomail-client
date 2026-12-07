import { deserializeError } from "serialize-error";

import type { VideomailCommand } from "../../types/command";
import type { VideomailClientOptions } from "../../types/options";
import type { DespotEmitter } from "../../util/Despot";
import createError from "../../util/error/createError";
import summarize from "../../util/string/summarize";
import type { UnloadParams } from "../container";
import type Visuals from "../visuals";
import RecorderCapture from "./recorder/capture";
import RecorderDimensions from "./recorder/dimensions";
import type Replay from "./replay";
import UserMedia from "./userMedia";

export type { StopParams } from "./recorder/capture";

/*
 * The server confirms every single frame and audio batch. Logging those would
 * drown out everything else in the few lines attached to error reports.
 */
const PROGRESS_COMMANDS = new Set(["confirmFrame", "confirmSample"]);

function isProgressCommand(command: VideomailCommand) {
  return PROGRESS_COMMANDS.has(command.command);
}

class Recorder extends RecorderCapture {
  private readonly dimensions: RecorderDimensions;

  constructor(
    visuals: Visuals,
    replay: Replay,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super(visuals, replay, options, emitter);

    this.dimensions = new RecorderDimensions({
      options,
      visuals,
      getRecorderElement: () => this.recorderElement,
      getUserMedia: () => this.userMedia,
    });
  }

  private logCommand(command: VideomailCommand) {
    if (isProgressCommand(command)) {
      return;
    }

    if (command.args) {
      const debugLine = summarize(
        `Server commanded: ${command.command} with:`,
        command.args,
      );

      this.options.logger.debug(debugLine);
    } else {
      this.options.logger.debug(`Server commanded: ${command.command}`);
    }
  }

  protected override executeCommand(command: VideomailCommand) {
    if (this.unloaded) {
      return;
    }

    try {
      this.logCommand(command);

      if (isProgressCommand(command)) {
        this.updateRecordingBudget(command.args?.recordingBudget);
      }

      switch (command.command) {
        case "ready":
          this.prepareRecordingBudget(command.args?.recordingBudget);
          this.emit("SERVER_READY");
          // A take asked for while reconnecting can start now.
          this.recordIfRequested();

          if (!this.userMediaTimeout.isPending()) {
            if (this.options.loadUserMediaOnRecord) {
              // Keep the preview blank until the user chooses Record.
              this.show();
            } else {
              this.loadUserMedia();
            }
          }
          break;
        case "preview":
          this.preview(command.args);
          break;
        case "error": {
          // The server sends errors serialized with serializeError().
          let explanation = "(No explanation given)";

          if (command.args?.err?.message) {
            explanation = command.args.err.message;
          }

          // TODO Track down rare cases where details or cause display as [object Object].
          const err = createError({
            message: "WebSocket error from the Videomail server",
            explanation,
            err: deserializeError(command.args?.err),
            options: this.options,
          });

          /*
           * The server rejects a take on its first bad message and closes the socket
           * right after. Its reason is the real cause, so fail the take with it now.
           * Otherwise that close would bury it under a vague "Recording interrupted".
           */
          this.handleTransportFailure(err);
          break;
        }
        case "confirmFrame":
          this.updateFrameProgress(command.args);
          break;
        case "confirmSample":
          this.updateSampleProgress(command.args);
          break;
        case "beginAudioEncoding":
          this.emit("BEGIN_AUDIO_ENCODING");
          break;
        case "beginVideoEncoding":
          this.emit("BEGIN_VIDEO_ENCODING");
          break;
        default: {
          const err = createError({
            message: `Unknown server command: ${command.command}`,
            options: this.options,
          });

          this.emit("ERROR", {
            err,
          });

          break;
        }
      }
    } catch (exc) {
      this.emit("ERROR", { exc });
    }
  }

  public unload(params?: UnloadParams) {
    if (this.unloaded || !this.built) {
      // already unloaded
      return;
    }

    const e = params?.e;
    const prettyCause = e?.type ? `, cause: ${e.type}` : "";

    this.options.logger.debug(`Recorder: unload()${prettyCause}`);

    this.recordingActive = false;
    this.mediaTransmissionStarted = false;
    this.reset();
    this.recordingDimensions = undefined;

    this.userMediaTimeout.clear();
    this.connectionTimeout.clear();
    this.reconnectTimeout.clear();
    this.retryTimeout.clear();
    this.stopTimeout.clear();
    this.stopPings();

    this.userMediaLoading = false;

    // Closing a pending stream during unload is not a connection failure.
    this.stopConnecting();
    this.reconnecting = false;
    this.reconnectAttempts = 0;
    // A rebuilt recorder mustn't act on what this one waited for, e.g. a Record tap.
    this.forgetConnectCallbacks();
    // A rebuilt recorder's first connection gets its retries again.
    this.connectionOpenedAt = undefined;

    if (this.userMedia) {
      // prevents https://github.com/binarykitchen/videomail-client/issues/114
      this.userMedia.unloadRemainingEventListeners();
    }

    this.removeAllListeners();
    this.unloaded = true;
    this.discardSocket();
    this.built = false;
    this.connectionPhase = "disconnected";
  }

  private correctDimensions() {
    this.dimensions.correctDimensions();
  }

  private initEvents() {
    this.options.logger.debug("Recorder: initEvents()");

    this.on("SUBMITTING", () => {
      this.cancelCameraRecovery();
      this.submitting = true;
    });

    this.on("SUBMITTED", () => {
      this.submitting = false;
    });

    this.on("BLOCKING", () => {
      this.cancelCameraRecovery();
      this.blocking = true;
      this.userMediaTimeout.clear();
      this.closeIdleConnection("blocking-error");
    });

    this.on("PREVIEW", () => {
      this.hide();
    });

    this.on("HIDE", () => {
      this.hide();
    });

    this.on("LOADED_META_DATA", () => {
      this.correctDimensions();
    });

    this.on("DISABLING_AUDIO", () => {
      this.reInitializeAudio();
    });

    this.on("ENABLING_AUDIO", () => {
      this.reInitializeAudio();
    });

    this.on("INVISIBLE", () => {
      this.resumeAfterCameraRecovery = false;
      // A take in the background may lose its socket, see noteVisibility().
      this.noteVisibility(true);
      this.loopWithTimeouts();
    });

    this.on("VISIBLE", () => {
      this.noteVisibility(false);
      this.restoreAnimationFrameObject();
    });

    this.on("SWITCH_FACING_MODE", () => {
      this.switchFacingMode();
    });

    this.on("WINDOW_RESIZE", () => {
      this.correctDimensions();
    });
  }

  private buildElement() {
    this.recorderElement = document.createElement("video");
    this.recorderElement.classList.add(this.options.selectors.userMediaClass);

    this.visuals.appendChild(this.recorderElement);
  }

  public build() {
    this.recorderElement = this.visuals
      .getElement()
      ?.querySelector(`video.${this.options.selectors.userMediaClass}`);

    if (!this.recorderElement) {
      this.buildElement();
    }

    if (!this.recorderElement) {
      throw new Error(
        `There is still no video element with class ${this.options.selectors.userMediaClass}`,
      );
    }

    this.correctDimensions();

    // Mute the live preview to avoid audio feedback
    this.recorderElement.muted = true;
    this.recorderElement.defaultMuted = true;

    this.recorderElement.autoplay = true;

    // for iPhones, see https://github.com/webrtc/samples/issues/929
    this.recorderElement.setAttribute("playsinline", "true");
    this.recorderElement.setAttribute("webkit-playsinline", "webkit-playsinline");

    this.userMedia ??= new UserMedia(this, this.options, this.emitter);

    // Before any camera answers, mirror by the facing mode about to be requested.
    this.updateMirroring();

    this.show();

    if (!this.built) {
      this.initEvents();

      if (!this.connected) {
        this.initSocket();
      } else if (!this.options.loadUserMediaOnRecord) {
        this.loadUserMedia();
      }
    } else if (this.options.loadUserMediaOnRecord) {
      this.loadUserMedia();
    }

    this.built = true;
  }

  // Capture follows the source; presentation can use a separate fixed frame.
  public override getRecorderWidth(responsive: boolean) {
    return this.dimensions.getRecorderWidth(responsive);
  }

  public override getRecorderHeight(
    responsive: boolean,
    useBoundingClientRect?: boolean,
  ) {
    return this.dimensions.getRecorderHeight(responsive, useBoundingClientRect);
  }

  public getRatio() {
    return this.dimensions.getRatio();
  }

  public calculateWidth(responsive: boolean) {
    return this.dimensions.calculateWidth(responsive);
  }

  public calculateHeight(responsive: boolean) {
    return this.dimensions.calculateHeight(responsive);
  }

  public getRawVisualUserMedia() {
    return this.recorderElement;
  }

  public isConnected() {
    return this.connected;
  }

  public isConnecting() {
    return this.connecting;
  }

  public limitWidth(width?: number) {
    return this.visuals.limitWidth(width);
  }

  public limitHeight(height: number | undefined) {
    return this.visuals.limitHeight(height);
  }
}

export default Recorder;
