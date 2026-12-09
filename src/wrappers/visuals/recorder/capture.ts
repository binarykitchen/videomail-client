import type { WriteStreamParams } from "../../../api/websockets/RecorderStreamWriter";
import RecordingBudget from "../../../api/websockets/RecordingBudget";
import concatBytes from "../../../api/websockets/stream/util/concatBytes";
import encodeJson from "../../../api/websockets/stream/util/encodeJson";
import Constants from "../../../constants";
import type {
  RecordingBudgetSnapshot,
  VideomailCommandArgs,
} from "../../../types/command";
import type { Dimension } from "../../../types/dimension";
import type { VideomailUserMediaReadyParams } from "../../../types/events/params";
import type { VideomailClientOptions } from "../../../types/options";
import type { DespotEmitter } from "../../../util/Despot";
import createError from "../../../util/error/createError";
import type { FrameScheduler } from "../../../util/FrameLoop";
import FrameLoop from "../../../util/FrameLoop";
import { isAudioEnabled } from "../../../util/options/audio";
import pretty from "../../../util/string/pretty";
import type Visuals from "../../visuals";
import type Replay from "../replay";
import type { EncodeTiming } from "./encodeTiming";
import { addEncodeTime, isTooSlowForFrameRate } from "./encodeTiming";
import getFrameDrawRect from "./getFrameDrawRect";
import getFrameQuality from "./getFrameQuality";
import RecorderMedia from "./media";
import { calculateProgress, getConfirmedProgressNumber } from "./progress";

// How often to log the frame rate while recording.
// **Not** every** frame would be noise.
const FRAME_RATE_LOG_INTERVAL = 30;

// How often the record timer ticks while frames wait for a slow upload. Its display only
// changes once a second, so a quarter of that keeps it on time.
const UPLOAD_WAIT_TICK_MS = 250;

/*
 * How long frames may come back without a picture before the take pauses ⏳ The same
 * three seconds a frozen camera preview gets, see watchCameraPlayback.ts. Signing in
 * that time is lost, but a fresh canvas usually ends the gap after one frame.
 */
const MISSING_PICTURE_TIMEOUT_MS = 3000;

/*
 * No image type gave this frame a picture. Holds the last exception, in case a type
 * threw rather than handing back null.
 */
interface MissingPicture {
  lastError: unknown;
}

// Frames in a row without a picture, and when the first of them came back.
interface PictureLoss {
  sinceMs: number;
  frames: number;
}

// Whether the page was in view and focused. Reports then tell if something covered it.
function getPageState() {
  return {
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(),
  };
}

// The parts of our FrameLoop the recorder uses, so tests can stand in for it.
export type RecorderLoop = Pick<
  FrameLoop,
  "dispose" | "getScheduler" | "isRunning" | "setScheduler" | "start" | "stop"
>;

export interface StopParams {
  limitReached?: boolean;
}

interface PauseParams {
  event?: MouseEvent;
}

abstract class RecorderCapture extends RecorderMedia {
  protected readonly replay: Replay;

  protected loop?: RecorderLoop | undefined;

  protected originalAnimationFrameObject?: FrameScheduler | undefined;

  protected recordingAudioSampleRate?: number | undefined;

  private frameProgress?: string | undefined;

  private sampleProgress?: string | undefined;

  private recordingElapsedTimeMs = 0;

  private recordingStartedAtMs?: number | undefined;

  private captureGeneration = 0;

  private frameEncoding?: Promise<void> | undefined;

  private stopAfterFrameEncoding = false;

  private recordingBudget?: RecordingBudget | undefined;

  /*
   * Where frames start in image.types 🐌
   *
   * Safari can't encode WebP and quietly hands back a PNG instead, the slowest format of
   * all. Starting each frame from the top again meant every frame on Apple devices paid
   * for a throwaway PNG before its JPEG. Once a browser shows it can't encode a type,
   * or encodes it too slowly for the frame rate, later frames skip it.
   */
  private firstEncodableImageTypeIndex = 0;

  // How long the type at firstEncodableImageTypeIndex takes to encode, on average.
  private encodeTiming?: EncodeTiming | undefined;

  /*
   * The type capture last moved on from for being too slow 🐢 Slow, but it works, so
   * frames go back to it should no later type encode at all, see returnToSlowImageType().
   */
  private slowImageTypeIndex?: number | undefined;

  // Set once frames went back to a slow type: no type after it encodes in this browser.
  private lastEncodableImageTypeIndex?: number | undefined;

  // Unset while pictures come through, see handleMissingPicture().
  private pictureLoss?: PictureLoss | undefined;

  // Ticks the record timer while no frames come, see tickTimerWhileWaitingForUpload().
  private uploadWaitTicker?: number | undefined;

  // The camera picture's size at the last frame, e.g. "480×640", to spot turns mid-take.
  private pictureSize?: string | undefined;

  protected canvas?: HTMLCanvasElement | undefined;

  protected ctx?: CanvasRenderingContext2D | undefined | null;

  protected stopTime?: number | undefined;

  protected waitingTime?: number | undefined;

  protected abstract getRecorderWidth(responsive: boolean): Dimension | undefined;
  protected abstract getRecorderHeight(
    responsive: boolean,
    useBoundingClientRect?: boolean,
  ): Dimension | undefined;

  protected constructor(
    visuals: Visuals,
    replay: Replay,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super(visuals, options, emitter);
    this.replay = replay;
  }

  protected prepareRecordingBudget(snapshot?: RecordingBudgetSnapshot) {
    this.recordingBudget =
      snapshot === undefined ? undefined : new RecordingBudget(snapshot);
  }

  protected updateRecordingBudget(snapshot?: RecordingBudgetSnapshot) {
    if (snapshot !== undefined) {
      this.recordingBudget?.acknowledge(snapshot);
    }
  }

  private stopAtByteLimit() {
    // The last frame may still finish encoding after Stop has already been requested.
    if (!this.recordingActive) {
      return;
    }

    if (this.framesCount === 0) {
      this.handleTransportFailure(
        createError({
          message: "Not enough recording space",
          explanation: "The recording limit was reached before a video frame could fit.",
          options: this.options,
        }),
      );
    } else {
      this.visuals.stop({ limitReached: true });
    }
  }

  private canSendMedia(byteLength: number, frameType?: string) {
    const limit = this.recordingBudget?.reserve(byteLength, frameType);

    if (limit === "full") {
      this.stopAtByteLimit();
      return false;
    }

    if (limit === "near" && this.recordingActive) {
      this.emit("RECORDING_LIMIT_NEAR");
    }

    return true;
  }

  // Audio callbacks can still arrive after Stop or while recording is interrupted.
  private shouldSkipAudioSample() {
    return (
      !this.recordingActive ||
      this.recordingTransportFailed ||
      Boolean(this.cameraRecovery) ||
      this.isUserMediaPaused()
    );
  }

  // Already 16-bit PCM bytes: the audio recorder encodes them, no Node Buffer involved.
  protected override onAudioSample(pcmBytes: Uint8Array) {
    if (this.shouldSkipAudioSample() || !this.canSendMedia(pcmBytes.byteLength)) {
      return;
    }

    const sampleRate = this.userMedia?.getAudioSampleRate();
    if (sampleRate && sampleRate > 0) {
      this.recordingAudioSampleRate ??= sampleRate;
    }

    this.samplesCount++;
    this.mediaTransmissionStarted = true;

    /*
     * if (this.options.verbose) {
     *     this.options.logger.debug(
     *         'Sample #' + samplesCount + ' (' + pcmBytes.length + ' bytes):'
     *     )
     * }
     */

    this.writeStream(pcmBytes);
  }

  // One take has one PCM sample rate; mixing rates would desynchronise audio.
  private hasAudioSampleRateChanged() {
    return (
      this.recordingAudioSampleRate !== undefined &&
      this.userMedia?.getAudioSampleRate() !== this.recordingAudioSampleRate
    );
  }

  protected override onUserMediaReady(params?: VideomailUserMediaReadyParams) {
    try {
      this.options.logger.debug(
        `Recorder: onUserMediaReady(${params ? pretty(params) : ""})`,
      );

      if (params?.recovering) {
        if (!this.userMedia?.hasLiveStream()) {
          this.failCameraRecovery(new Error("The restored camera has no live tracks."));
          return;
        }

        if (this.hasAudioSampleRateChanged()) {
          this.failCameraRecovery(
            new Error("The audio sample rate changed during recovery."),
          );
          return;
        }
      }

      this.userMediaLoading = this.blocking = this.unloaded = this.submitting = false;
      this.userMediaLoaded = true;
      this.userMediaTimeout.clear();

      // The camera may have changed, e.g. after a switch, and mirroring follows it.
      this.updateMirroring();

      if (this.shouldCreateNewLoopForMediaReady(params)) {
        this.loop = this.createLoop();
      }

      this.show();

      if (params?.recordWhenReady) {
        this.record();
      }

      this.emit("USER_MEDIA_READY", {
        audioEnabled: params?.audioEnabled,
        switchingFacingMode: params?.switchingFacingMode,
        recovering: params?.recovering,
        paused: this.isPaused(),
        recordWhenReady: params?.recordWhenReady,
      });

      if (params?.recovering) {
        this.finishCameraRecovery(true);
      }
    } catch (exc) {
      if (params?.recovering) {
        this.failCameraRecovery(exc);
      } else {
        this.emit("ERROR", { exc });
      }
    }
  }

  private shouldCreateNewLoopForMediaReady(params?: VideomailUserMediaReadyParams) {
    // Keep an active take's frame count and elapsed time on the same loop.
    return (
      !this.loop ||
      (!this.recordingActive && !params?.switchingFacingMode && !params?.recovering)
    );
  }

  private calculateFrameProgress() {
    return calculateProgress(this.confirmedFrameNumber, this.framesCount);
  }

  private calculateSampleProgress() {
    return calculateProgress(this.confirmedSampleNumber, this.samplesCount);
  }

  private updateOverallProgress() {
    // Initialize progress before displaying it to avoid infinity or null.

    this.frameProgress = this.calculateFrameProgress();

    if (isAudioEnabled(this.options)) {
      this.sampleProgress = this.calculateSampleProgress();
    }

    this.emit("PROGRESS", {
      frameProgress: this.frameProgress,
      sampleProgress: this.sampleProgress,
    });
  }

  protected updateFrameProgress(args?: VideomailCommandArgs) {
    this.confirmedFrameNumber = getConfirmedProgressNumber({
      args,
      kind: "frame",
      options: this.options,
    });

    this.updateOverallProgress();
  }

  protected updateSampleProgress(args?: VideomailCommandArgs) {
    this.confirmedSampleNumber = getConfirmedProgressNumber({
      args,
      kind: "sample",
      options: this.options,
    });

    this.sampleProgress = this.calculateSampleProgress();

    this.updateOverallProgress();
  }

  protected preview(args?: VideomailCommandArgs) {
    if (!args) {
      throw createError({
        message: "Preview arguments are missing.",
        options: this.options,
      });
    }

    const hasAudio = this.samplesCount > 0;

    // A server preview completes the prior take and allows another recording.
    this.captureGeneration++;
    this.mediaTransmissionStarted = false;
    this.recordingActive = false;
    this.recordingTransportFailed = false;

    this.confirmedFrameNumber =
      this.confirmedSampleNumber =
      this.samplesCount =
      this.framesCount =
        0;

    this.sampleProgress = this.frameProgress = undefined;

    this.key = args.key;

    // Keep MP4 support for servers that provide it.
    if (args.mp4) {
      this.replay.setMp4Source(
        `${args.mp4 + Constants.WHITELIST_KEY_LABEL}/${this.options.whitelistKey}/videomail.mp4`,
        true,
      );
    }

    if (args.webm) {
      this.replay.setWebMSource(
        `${args.webm + Constants.WHITELIST_KEY_LABEL}/${this.options.whitelistKey}/videomail.webm`,
        true,
      );
    }

    this.hide();

    const widthDimension = this.getRecorderWidth(true);
    const heightDimension = this.getRecorderHeight(true);

    const duration = args.duration ?? -1;

    this.emit("PREVIEW", {
      key: this.key,
      width: widthDimension?.value,
      height: heightDimension?.value,
      hasAudio,
      duration,
    });

    // keep it for recording stats
    if (this.stopTime) {
      this.waitingTime = Date.now() - this.stopTime;
    }

    this.recordingStats ??= {};

    this.recordingStats.waitingTime = this.waitingTime;
  }

  private cancelAnimationFrame() {
    this.loop?.dispose();
  }

  private getIntervalSum() {
    const activeTimeMs =
      this.recordingStartedAtMs === undefined
        ? 0
        : performance.now() - this.recordingStartedAtMs;

    return this.recordingElapsedTimeMs + activeTimeMs;
  }

  private pauseRecordingClock() {
    this.recordingElapsedTimeMs = this.getIntervalSum();
    this.recordingStartedAtMs = undefined;
  }

  private getAvgInterval() {
    const intervalSum = this.getIntervalSum();

    // Explicitly reject undefined and invalid values (zero or negative).
    if (!this.hasValidInterval(intervalSum)) {
      return undefined;
    }

    return intervalSum / this.framesCount;
  }

  private getAvgFps() {
    const intervalSum = this.getIntervalSum();

    // Explicitly reject undefined and invalid values (zero or negative).
    if (!this.hasValidInterval(intervalSum)) {
      return undefined;
    }

    return (this.framesCount / intervalSum) * 1000;
  }

  private hasValidInterval(intervalSum: number) {
    return intervalSum > 0;
  }

  public getRecordingStats() {
    return this.recordingStats;
  }

  public getAudioSampleRate() {
    return this.recordingAudioSampleRate ?? this.userMedia?.getAudioSampleRate();
  }

  public stop(params?: StopParams) {
    this.cancelCameraRecovery();

    if (!this.userMedia) {
      throw new Error("No user media defined, unable to stop");
    }

    this.options.logger.debug(`Recorder: stop(${params ? pretty(params) : ""})`);

    this.pauseRecordingClock();
    this.userMedia.pause();
    this.recordingActive = false;

    const limitReached = params?.limitReached;

    this.emit("STOPPING", { limitReached });

    // Draw no more frames. A last one may still be encoding, see stopAfterFrameEncoding.
    this.loop?.stop();

    // Let STOPPING handlers prepare the player before checking its video type.
    this.stopTimeout.start(() => {
      // Stop must follow the last captured frame on the same socket.
      if (this.frameEncoding) {
        this.stopAfterFrameEncoding = true;
      } else {
        this.finishStop();
      }
    }, 60);
  }

  private finishStop() {
    this.stopTime = Date.now();

    const videoType = this.replay.getVideoType();

    if (!videoType) {
      throw new Error("Unable to video record when no video type is defined.");
    }

    this.recordingStats = {
      // Backpressure stops the frame scheduler, not the take's audio or clock.
      avgFps: this.getAvgFps(),
      wantedFps: this.options.video.fps,
      avgInterval: this.getAvgInterval(),
      wantedInterval: 1e3 / this.options.video.fps,

      intervalSum: this.getIntervalSum(),
      framesCount: this.framesCount,

      videoType,
    };

    if (this.userMedia) {
      this.recordingStats.videoTrackLabel = this.userMedia.getVideoTrackLabel();
    }

    if (isAudioEnabled(this.options) && this.userMedia) {
      this.recordingStats.samplesCount = this.samplesCount;
      this.recordingStats.sampleRate =
        this.recordingAudioSampleRate ?? this.userMedia.getAudioSampleRate();
    }

    this.writeCommand("stop", this.recordingStats, () => {
      this.emit("STOPPED", { recordingStats: this.recordingStats });
    });

    // Reset last: it clears the frame count needed above.
    this.reset();
  }

  // Visuals.back() may have no callback to pass on.
  public back(cb?: () => void) {
    this.emit("GOING_BACK");

    this.key = undefined;
    this.recordingDimensions = undefined;
    this.unloaded = false;

    this.show();

    this.writeCommand("back", undefined, cb);
  }

  protected reInitializeAudio() {
    this.options.logger.debug("Recorder: reInitializeAudio()");

    this.userMediaTimeout.clear();
    this.userMediaLoading = false;

    // important to free memory
    this.userMedia?.stop();

    this.recordingDimensions = undefined;
    this.userMediaLoaded = this.key = this.canvas = this.ctx = undefined;

    this.loadUserMedia();
  }

  public override reset() {
    this.captureGeneration++;
    this.stopAfterFrameEncoding = false;
    this.pictureLoss = undefined;
    // A reset ends a take asked for, too. RESETTING puts the controls back already.
    this.takeRequested = false;
    this.stopTimeout.clear();
    // It would stop on its next tick anyway, but an unloaded recorder leaves no timers behind.
    this.stopUploadWaitTicker();
    this.cancelCameraRecovery();
    this.userMediaTimeout.clear();
    this.userMediaLoading = false;
    this.pauseRecordingClock();
    this.recordingActive = false;

    // No need to reset when already unloaded
    if (!this.unloaded) {
      this.options.logger.debug("Recorder: reset()");

      this.emit("RESETTING");

      this.cancelAnimationFrame();

      // important to free memory
      this.userMedia?.stop();

      this.replay.reset();

      this.userMediaLoaded = this.key = this.canvas = this.ctx = undefined;
    }
  }

  public override validate() {
    return Boolean(this.key) && this.canvas === undefined;
  }

  public override pause(params?: PauseParams) {
    this.cancelCameraRecovery();
    this.resumeAfterDrain = false;

    const loop = this.loop;
    if (!loop) {
      throw new Error("No recording loop defined");
    }

    if (params) {
      this.options.logger.debug(
        `pause() at frame ${this.framesCount} with ${pretty(params)}`,
      );
    } else {
      this.options.logger.debug(`pause() at frame ${this.framesCount}`);
    }

    this.userMedia?.pause();
    this.pauseRecordingClock();
    loop.stop();

    this.emit("PAUSED");

    if (this.connected) {
      this.sendPings();
    }
  }

  public override resume() {
    // Live tracks may arrive before media initialization and audio are ready.
    if (this.cameraRecovery || !this.userMedia?.hasLiveStream()) {
      void this.recoverCamera();
      this.resumeAfterCameraRecovery = Boolean(this.cameraRecovery);
      return;
    }

    const loop = this.loop;
    if (!loop) {
      throw new Error("No recording loop defined");
    }

    this.options.logger.debug(`Recorder: resume() with frame ${this.framesCount}`);

    this.stopPings();

    this.emit("RESUMING");

    this.userMedia.resume();
    this.recordingStartedAtMs ??= performance.now();
    // Time without a picture starts afresh, rather than counting the pause.
    this.pictureLoss = undefined;
    if (!this.streamBackpressured) {
      loop.start();
    } else {
      // Honor the resume request once the queued writes have drained.
      this.resumeAfterDrain = true;
      // The take runs again, though no frames come until then.
      this.tickTimerWhileWaitingForUpload();
    }
  }

  // Re-enable camera/audio without starting frame capture before the countdown ends.
  public resumeMediaForCountdown() {
    const cameraReady = !this.cameraRecovery && this.userMedia?.hasLiveStream();

    if (!this.connected || !cameraReady) {
      this.options.logger.debug(
        "Recorder: countdown remains paused until connected and the camera is ready.",
      );

      return false;
    }

    // Re-enable camera/audio without starting frame capture before the countdown ends.
    this.stopPings();
    this.userMedia?.resume();

    return true;
  }

  private onFlushed(opts: WriteStreamParams) {
    const frameNumber = opts.frameNumber;

    if (frameNumber === 1) {
      this.emit("FIRST_FRAME_SENT");
    }
  }

  private async getFrameBlob(
    canvas: HTMLCanvasElement,
    generation: number,
    // Not 0: types this browser already failed to encode aren't worth another try.
    typeIndex = this.firstEncodableImageTypeIndex,
    lastError?: unknown,
  ): Promise<Blob | MissingPicture | undefined> {
    if (generation !== this.captureGeneration) {
      return undefined;
    }

    // Types past the last encodable one would only hand back another format, such as PNG.
    const imageType =
      typeIndex <= this.getLastEncodableImageTypeIndex()
        ? this.options.image.types[typeIndex]
        : undefined;

    /*
     * No type gave a picture, and that's rarely about formats 🖼️ Once iOS 27 lost the
     * canvas' backing store, toBlob() hands back null for JPEG and WebP alike, yet every
     * such frame failed with "could not encode a frame as image/jpeg or image/webp". See
     * handleMissingPicture() for what happens now.
     */
    if (imageType === undefined) {
      // A type still encodes in this browser, it just gave this frame no picture.
      if (this.firstEncodableImageTypeIndex <= this.getLastEncodableImageTypeIndex()) {
        return { lastError };
      }

      /*
       * Every type left answered with another format. Yet a type left behind for being
       * slow still works, so this frame goes back to it rather than failing the take.
       */
      if (this.slowImageTypeIndex !== undefined) {
        this.returnToSlowImageType(this.slowImageTypeIndex);

        return this.getFrameBlob(
          canvas,
          generation,
          this.firstEncodableImageTypeIndex,
          lastError,
        );
      }

      // Truly nothing encodes, e.g. image/webp alone on Safari.
      throw createError({
        message: "Failed to extract webcam data.",
        explanation: `The browser could not encode a frame as ${this.options.image.types
          .map((type) => `image/${type}`)
          .join(" or ")}.`,
        options: this.options,
        exc: lastError,
      });
    }

    const mimeType = `image/${imageType}`;

    try {
      const encodeStartedAtMs = performance.now();
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, mimeType, this.getCurrentFrameQuality());
      });

      if (generation !== this.captureGeneration) {
        return undefined;
      }

      // Unsupported requests return PNG; only accept the requested format.
      if (blob?.type === mimeType) {
        this.trackEncodeTime(typeIndex, performance.now() - encodeStartedAtMs);
        return blob;
      }

      /*
       * Another format is the browser's way of saying it can't encode this type at all.
       * A missing blob or an exception may be a one-off, so those don't count.
       */
      if (blob) {
        this.skipImageType(typeIndex, "this browser can't encode it");
      }
    } catch (exc) {
      return this.getFrameBlob(canvas, generation, typeIndex + 1, exc);
    }

    return this.getFrameBlob(canvas, generation, typeIndex + 1, lastError);
  }

  /*
   * Moves on to the next image type once this one encodes too slowly for the frame rate,
   * see encodeTiming.ts. Only the preferred type gets timed, as fallbacks only run when
   * it failed. The last type always stays, as does a slow one frames went back to:
   * there's nothing left to move on to.
   */
  private trackEncodeTime(typeIndex: number, encodeMs: number) {
    const hasNextType = typeIndex < this.getLastEncodableImageTypeIndex();

    if (typeIndex !== this.firstEncodableImageTypeIndex || !hasNextType) {
      return;
    }

    this.encodeTiming = addEncodeTime(
      this.encodeTiming,
      encodeMs,
      this.options.video.fps,
    );

    if (isTooSlowForFrameRate(this.encodeTiming)) {
      /*
       * Remembered, as the next type may not encode at all 📸 A screenshot on an iPhone
       * once slowed JPEG down, so frames moved on to WebP, which Safari can't encode.
       * With no type left, every frame failed, though JPEG worked all along.
       */
      this.slowImageTypeIndex = typeIndex;

      // How long it was slow for, too: reports then tell a hiccup from a slow phone.
      this.skipImageType(
        typeIndex,
        `it has taken ${this.encodeTiming.averageMs.toFixed(1)} ms per frame on average for ${(this.encodeTiming.slowForMs / 1000).toFixed(1)} s, too slow for ${this.options.video.fps} fps`,
      );
    }
  }

  // Only ever moves forward, so an answer about an earlier type can't undo a later skip.
  private skipImageType(typeIndex: number, reason: string) {
    if (typeIndex !== this.firstEncodableImageTypeIndex) {
      return;
    }

    this.firstEncodableImageTypeIndex = typeIndex + 1;
    // The next type gets timed afresh.
    this.encodeTiming = undefined;

    // Debug lines go into error reports, too, so they show which type a take used.
    this.options.logger.debug(
      `Recorder: later frames skip image/${this.options.image.types[typeIndex]}, as ${reason}`,
    );
  }

  /*
   * Slow frames beat none 🐢 The one exception to skipImageType() only moving forward:
   * no type after this slow one encodes, so later frames go back to it and stay.
   *
   * It won't be timed again either. Otherwise frames would keep swinging between the
   * slow type and one that can't encode, paying for a throwaway PNG on each swing.
   */
  private returnToSlowImageType(typeIndex: number) {
    this.firstEncodableImageTypeIndex = typeIndex;
    this.lastEncodableImageTypeIndex = typeIndex;
    // Once only: should this type stop encoding as well, nothing is left after all.
    this.slowImageTypeIndex = undefined;
    this.encodeTiming = undefined;

    this.options.logger.debug(
      `Recorder: later frames go back to image/${this.options.image.types[typeIndex]}, as no later type can be encoded`,
    );
  }

  private getLastEncodableImageTypeIndex() {
    return this.lastEncodableImageTypeIndex ?? this.options.image.types.length - 1;
  }

  // Full quality while the upload keeps up, smaller frames while it falls behind.
  private getCurrentFrameQuality() {
    return getFrameQuality(
      this.options.image.quality,
      this.stream?.getSendBufferFill() ?? 0,
    );
  }

  // A frame rate line every 30 frames (2 s at 15 fps) still shows near-zero rates,
  // without crowding out the 30 lines that error reports carry.
  private logFrameRate(frameNumber: number) {
    if (frameNumber % FRAME_RATE_LOG_INTERVAL !== 0) {
      return;
    }

    const avgFps = this.getAvgFps();

    // The quality shows whether a slow upload has been shrinking frames.
    this.options.logger.debug(
      `Recorder: sent frame ${frameNumber}, avgFps = ${avgFps?.toFixed(1)}, quality = ${this.getCurrentFrameQuality().toFixed(2)}`,
    );
  }

  private async encodeFrame(
    canvas: HTMLCanvasElement,
    frameNumber: number,
    generation: number,
  ) {
    try {
      const picture = await this.getFrameBlob(canvas, generation);

      if (!picture) {
        return;
      }

      // Not a Blob: no image type gave this frame a picture.
      if ("lastError" in picture) {
        this.handleMissingPicture(frameNumber, picture.lastError);
        return;
      }

      this.notePictureBack();

      // Plain bytes, no Node Buffer: browsers send Uint8Array natively, polyfill-free.
      const imageBytes = new Uint8Array(await picture.arrayBuffer());

      if (generation !== this.captureGeneration) {
        return;
      }

      if (!this.canSendMedia(imageBytes.byteLength, picture.type)) {
        return;
      }

      // The image first, then its JSON control part, just as the server reads them.
      const frameBytes = concatBytes([imageBytes, encodeJson({ frameNumber })]);

      this.framesCount = frameNumber;
      this.mediaTransmissionStarted = true;
      this.writeStream(frameBytes, {
        frameNumber,
        onFlushedCallback: this.onFlushed.bind(this),
      });

      this.logFrameRate(frameNumber);
      if (this.recordingActive) {
        this.visuals.checkTimer(this.getIntervalSum());
      }
    } catch (exc) {
      if (generation === this.captureGeneration) {
        this.emit("ERROR", { exc });
      }
    }
  }

  /*
   * Drops a frame that came back without a picture 🕳️ Its number goes to the next frame,
   * as the server expects every number in turn.
   *
   * Since iOS 26, a screenshot opens a full-screen preview over the app while the page
   * stays visible, so auto-pause never kicks in. Meanwhile, iOS 27 can lose the canvas'
   * backing store, and WebKit only allocates a new one once the canvas changes size. So
   * every frame after came back empty and emitted an ERROR, up to 18 a second. Apps
   * buzzing on errors vibrated non-stop 📳
   *
   * Now the next frame gets a fresh canvas, which usually brings the picture right back.
   * Should it stay missing for MISSING_PICTURE_TIMEOUT_MS anyway, the take pauses, once.
   */
  private handleMissingPicture(frameNumber: number, lastError: unknown) {
    if (this.shouldIgnoreMissingPicture()) {
      return;
    }

    const nowMs = performance.now();
    const pictureLoss: PictureLoss = {
      sinceMs: this.pictureLoss?.sinceMs ?? nowMs,
      frames: (this.pictureLoss?.frames ?? 0) + 1,
    };

    this.pictureLoss = pictureLoss;

    // Once per gap: a line for every frame would crowd the rest out of error reports.
    if (pictureLoss.frames === 1) {
      this.options.logger.debug(
        `Recorder: frame ${frameNumber} came back without a picture, trying a fresh canvas ${pretty(getPageState())}`,
      );
    }

    this.replaceCanvas();

    if (nowMs - pictureLoss.sinceMs >= MISSING_PICTURE_TIMEOUT_MS) {
      this.pauseForMissingPicture(pictureLoss, lastError);
    }
  }

  /*
   * Only a running take counts missing pictures. A frame still in flight may come back
   * empty after Stop, a pause or while the camera recovers, and pausing for it then
   * would cancel that recovery.
   */
  private shouldIgnoreMissingPicture() {
    return (
      !this.recordingActive || Boolean(this.isPaused()) || Boolean(this.cameraRecovery)
    );
  }

  // The picture's back, so a later gap gets its own time.
  private notePictureBack() {
    if (!this.pictureLoss) {
      return;
    }

    this.options.logger.debug(
      `Recorder: the picture is back after ${this.pictureLoss.frames} frame(s) without one`,
    );

    this.pictureLoss = undefined;
  }

  /*
   * Swaps in a fresh canvas, so WebKit allocates a new backing store for the next frame 🆕
   * It copies the old size, as all frames of a take must match. UserMedia.createCanvas()
   * would follow the camera, whose picture may have turned since.
   */
  private replaceCanvas() {
    const oldCanvas = this.canvas;

    if (!oldCanvas) {
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = oldCanvas.width;
    canvas.height = oldCanvas.height;

    const context = canvas.getContext("2d");

    // Better the old canvas than none: draw() quietly skips frames without a context.
    if (!context) {
      return;
    }

    // Zero pixels let WebKit free the old backing store now, not whenever GC gets to it.
    oldCanvas.width = oldCanvas.height = 0;

    this.canvas = canvas;
    this.ctx = context;
  }

  /*
   * Fresh canvases didn't bring the picture back, so the take pauses rather than record
   * nothing ⏸️ Just like a failed camera recovery: one notice and one report, the take
   * is kept, Resume tries again and Stop keeps what's recorded. An ERROR would block the
   * recorder instead, or reset the take when the host hides errors.
   */
  private pauseForMissingPicture(pictureLoss: PictureLoss, lastError: unknown) {
    const err = createError({
      message: "Failed to extract webcam data.",
      explanation:
        "Your recording is paused, as the camera picture stopped coming through. Try Resume, or stop to keep the recorded part.",
      exc: lastError,
      // For error reports: how long the picture was gone, and whether the page was covered.
      cause: {
        framesWithoutPicture: pictureLoss.frames,
        msWithoutPicture: Math.round(performance.now() - pictureLoss.sinceMs),
        canvas: `${this.canvas?.width}×${this.canvas?.height}`,
        ...getPageState(),
      },
      options: this.options,
    });

    this.pause();
    this.emit("CAMERA_RECOVERY_FAILED", { err });
  }

  private startFrameEncoding(canvas: HTMLCanvasElement, frameNumber: number) {
    const generation = this.captureGeneration;

    this.frameEncoding = this.encodeFrame(canvas, frameNumber, generation).finally(() => {
      this.frameEncoding = undefined;

      if (this.stopAfterFrameEncoding) {
        this.stopAfterFrameEncoding = false;
        this.finishStop();
      }
    });
  }

  // No take is running, or its transport failed.
  private shouldSkipFrame() {
    return !this.recordingActive || this.recordingTransportFailed;
  }

  /*
   * Returns false only while the previous frame is still encoding ⏳ The frame loop then
   * asks again on its next tick, instead of losing a whole frame interval.
   *
   * FrameLoop passes no timings; the parameters stay for callers that still pass them.
   */
  private draw(_deltaTime?: number, _elapsedTime?: number) {
    if (this.shouldSkipFrame()) {
      return true;
    }

    if (this.frameEncoding !== undefined) {
      return false;
    }

    if (!this.userMedia) {
      throw new Error("No user media defined, unable to draw on canvas");
    }

    try {
      // ctx and stream might become null while unloading
      if (!this.isPaused() && this.stream && this.ctx) {
        const canvas = this.canvas;
        const context = this.ctx;

        if (!canvas) {
          throw new Error("Unable to draw without a canvas");
        }

        if (this.framesCount === 0) {
          this.emit("SENDING_FIRST_FRAME");
        }

        const frameNumber = this.framesCount + 1;

        const imageSource = this.userMedia.getRawVisuals();

        if (!imageSource) {
          throw new Error("Unable to draw an image without a defined canvas");
        }

        this.drawPicture(context, canvas, imageSource);
        this.startFrameEncoding(canvas, frameNumber);
      }
    } catch (exc) {
      this.emit("ERROR", { exc });
    }

    return true;
  }

  /*
   * Draws the camera picture into the take's frame without distorting it 📐
   *
   * The canvas keeps its size for the whole take, as the server expects every frame at the
   * same size. Turning a phone swaps the camera's width and height, and drawing that into
   * the old frame squeezed the signing. Now it fits inside, with black bars.
   */
  private drawPicture(
    context: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
  ) {
    const { videoWidth, videoHeight } = video;

    // Before the camera reports its size, there's nothing to fit. Fill the frame as before.
    if (!videoWidth || !videoHeight) {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      return;
    }

    this.logPictureSizeChange(videoWidth, videoHeight, canvas);

    const rect = getFrameDrawRect({ width: videoWidth, height: videoHeight }, canvas);

    // The canvas still holds the previous frame where the bars go, so paint them first.
    if (rect.width < canvas.width || rect.height < canvas.height) {
      context.fillStyle = "black";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }

    context.drawImage(video, rect.x, rect.y, rect.width, rect.height);
  }

  // Lands in error reports, so a video with bars can be traced back to a turn mid-take.
  private logPictureSizeChange(
    videoWidth: number,
    videoHeight: number,
    canvas: HTMLCanvasElement,
  ) {
    const pictureSize = `${videoWidth}×${videoHeight}`;

    if (this.pictureSize !== undefined && this.pictureSize !== pictureSize) {
      this.options.logger.debug(
        `Recorder: the camera picture changed from ${this.pictureSize} to ${pictureSize} mid-take, fitting it into the ${canvas.width}×${canvas.height} frame`,
      );
    }

    this.pictureSize = pictureSize;
  }

  private createLoop() {
    // Our own small loop, as animitter needed Node's events module and its polyfill.
    const newLoop = new FrameLoop({
      fps: this.options.video.fps,
      // Passes on draw()'s answer, so a frame still encoding gets retried on the next tick.
      onFrame: () => this.draw(),
    });

    // remember it first
    this.originalAnimationFrameObject = newLoop.getScheduler();

    return newLoop;
  }

  /*
   * Starts the take asked for while the connection was down, see record() ⏯️
   *
   * Only for the server's "ready" on a connection that came back. A request made before
   * connecting failed for good, or before the idle connection got closed, has lapsed.
   */
  protected recordIfRequested() {
    if (!this.takeRequested) {
      return;
    }

    this.takeRequested = false;

    if (this.userMediaLoaded || this.options.loadUserMediaOnRecord) {
      this.record();
    } else {
      this.once("USER_MEDIA_READY", () => {
        if (!this.unloaded) {
          this.record();
        }
      });
    }
  }

  public override record() {
    if (this.unloaded || this.cameraRecovery) {
      return;
    }

    // Reconnect when needed
    if (!this.connected) {
      this.options.logger.debug("Recorder: reconnecting before recording …");

      // The take starts once the server is ready again, see recordIfRequested().
      this.takeRequested = true;
      this.initSocket();

      return;
    }

    if (!this.userMediaLoaded) {
      if (this.options.loadUserMediaOnRecord) {
        this.loadUserMedia({ recordWhenReady: true });
      } else {
        const err = createError({
          message: "Load and enable your camera first",
          options: this.options,
        });
        this.emit("ERROR", { err });
      }

      // do nothing further
      return;
    }

    const loop = this.loop;
    if (!loop) {
      throw new Error("No recording loop defined");
    }

    this.recordingDimensions = undefined;

    try {
      if (!this.userMedia) {
        throw new Error("No user media defined, unable to create canvas");
      }
      this.canvas = this.userMedia.createCanvas();
    } catch (exc) {
      const err = createError({ exc, options: this.options });
      this.emit("ERROR", { err });

      return;
    }

    this.ctx = this.canvas.getContext("2d");

    if (!this.canvas.width) {
      const err = createError({
        message: "Canvas has an invalid width.",
        options: this.options,
      });
      this.emit("ERROR", { err });

      return;
    }

    if (!this.canvas.height) {
      const err = createError({
        message: "Canvas has an invalid height.",
        options: this.options,
      });
      this.emit("ERROR", { err });

      return;
    }

    this.recordingDimensions = {
      width: this.canvas.width,
      height: this.canvas.height,
    };

    this.options.logger.debug("Recorder: record()");
    // Start a fresh transport-failure window for this take.
    if (!this.recordingActive) {
      this.recordingElapsedTimeMs = 0;
      this.recordingStartedAtMs = performance.now();
      // A new take compares picture sizes afresh, see logPictureSizeChange().
      this.pictureSize = undefined;
      // And it gets its own time without a picture, see handleMissingPicture().
      this.pictureLoss = undefined;
      // Trips to the background during an earlier take don't explain this one's failures.
      this.resetBackgroundTime();
    }
    this.recordingActive = true;
    this.recordingTransportFailed = false;
    this.mediaTransmissionStarted = false;
    this.recordingAudioSampleRate = undefined;
    this.userMedia.record();

    this.emit("RECORDING", { framesCount: this.framesCount });

    loop.start();
  }

  private setAnimationFrameObject(newObj: FrameScheduler) {
    /*
     * Restart the loop for the new frame scheduler to take effect. Stopping cancels
     * the request still pending with the old scheduler, so no stale frame follows.
     */
    if (this.loop) {
      // Not isRecording(): a take waiting for its upload counts as recording, but its
      // loop must stay stopped until the socket drains.
      const wasRunning = this.loop.isRunning();

      this.loop.stop();
      this.loop.setScheduler(newObj);

      if (wasRunning) {
        this.loop.start();
      }
    }
  }

  protected restoreAnimationFrameObject() {
    this.options.logger.debug("Recorder: restoreAnimationFrameObject()");

    if (this.originalAnimationFrameObject) {
      this.setAnimationFrameObject(this.originalAnimationFrameObject);
    }
  }

  protected loopWithTimeouts() {
    this.options.logger.debug("Recorder: loopWithTimeouts()");

    const wantedInterval = 1e3 / this.options.video.fps;

    let processingTime = 0;
    const raf = (fn: () => void) =>
      window.setTimeout(
        () => {
          const start = Date.now();
          fn();
          processingTime = Date.now() - start;
        },
        // Subtract processing time to keep capture close to the target frame rate.
        wantedInterval - processingTime,
      );

    const cancel = (id: number) => {
      window.clearTimeout(id);
    };

    this.setAnimationFrameObject({
      requestAnimationFrame: raf,
      cancelAnimationFrame: cancel,
    });
  }

  public override isPaused() {
    return this.userMedia?.isPaused() && !this.loop?.isRunning();
  }

  protected override isUserMediaPaused() {
    return this.userMedia?.isPaused() ?? false;
  }

  protected override isCaptureLoopRunning() {
    return this.loop?.isRunning() ?? false;
  }

  protected override stopCaptureLoop() {
    this.loop?.stop();
    // Only backpressure stops capture through here, while the take itself carries on.
    this.tickTimerWhileWaitingForUpload();
  }

  protected override startCaptureLoop() {
    // The upload has caught up, so encoded frames tick the timer again.
    this.stopUploadWaitTicker();
    this.loop?.start();
  }

  public override isRecording() {
    /*
     * checking for stream.destroyed needed since
     * https://github.com/binarykitchen/videomail.io/issues/296
     */
    return Boolean(
      this.isCapturing() &&
      !this.isPaused() &&
      !this.isNotifying() &&
      this.stream &&
      !this.stream.destroyed,
    );
  }

  // The loop runs, or it waits for the upload to catch up. Either way, the take goes on.
  private isCapturing() {
    return Boolean(this.loop?.isRunning()) || this.isWaitingForUpload();
  }

  /*
   * A take the user can still lose: from Record until the server's preview arrives,
   * pauses and the wait for encoding included. The screen wake lock follows this.
   */
  public hasTakeInProgress() {
    return this.recordingActive || this.mediaTransmissionStarted;
  }

  /*
   * Backpressure stops the frame loop until the socket drains, while the take's clock and
   * audio carry on 🚰 Looking idle there made Space call record() in the middle of a take,
   * and hiding the page didn't pause it.
   */
  private isWaitingForUpload() {
    return this.recordingActive && this.streamBackpressured && this.resumeAfterDrain;
  }

  /*
   * Encoded frames tick the record timer, but none come while capture waits for the
   * upload ⏲️ The take's clock runs on, so the countdown used to freeze for up to
   * timeouts.uploadStall, and the time limit went unchecked meanwhile.
   */
  private tickTimerWhileWaitingForUpload() {
    if (this.uploadWaitTicker !== undefined || !this.isWaitingForUpload()) {
      return;
    }

    this.uploadWaitTicker = window.setInterval(() => {
      // Drained, paused, stopped or failed: frames take over again, or nothing is left to time.
      if (!this.isWaitingForUpload()) {
        this.stopUploadWaitTicker();
        return;
      }

      this.visuals.checkTimer(this.getIntervalSum());
    }, UPLOAD_WAIT_TICK_MS);
  }

  private stopUploadWaitTicker() {
    window.clearInterval(this.uploadWaitTicker);
    this.uploadWaitTicker = undefined;
  }

  public getRecordingDimensions() {
    // Stopping releases the camera and canvas before the form is submitted.
    return this.recordingDimensions && { ...this.recordingDimensions };
  }
}

export default RecorderCapture;
