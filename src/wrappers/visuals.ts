import type { ShowParams } from "../client";
import type { Dimension } from "../types/dimension";
import type { VideomailEvents } from "../types/events";
import type { VideomailClientOptions } from "../types/options";
import getBrowser from "../util/browser/getBrowser";
import type { DespotEmitter } from "../util/Despot";
import Despot from "../util/Despot";
import type VideomailError from "../util/error/VideomailError";
import setDimensionStyle from "../util/html/dimensions/setDimensionStyle";
import useFullWidth from "../util/html/dimensions/useFullWidth";
import hideElement from "../util/html/hideElement";
import isHidden from "../util/html/isHidden";
import showElement from "../util/html/showElement";
import hasFixedVideoFrame from "../util/options/hasFixedVideoFrame";
import ScreenWakeLock from "../util/ScreenWakeLock";
import pretty from "../util/string/pretty";
import type Container from "./container";
import type { UnloadParams } from "./container";
import RecorderInsides from "./visuals/inside/recorderInsides";
import Notifier from "./visuals/notifier";
import type { StopParams } from "./visuals/recorder";
import Recorder from "./visuals/recorder";
import Replay from "./visuals/replay";

/*
 * Events that can start or end a take, or bring the page back. Each one decides about the
 * screen wake lock again. VISIBLE is in there, as browsers drop the lock on hidden pages.
 * RECORDING_CANCELLED, too: the countdown held the lock for a take that never came.
 */
const SCREEN_WAKE_LOCK_EVENTS: readonly (keyof VideomailEvents)[] = [
  "COUNTDOWN",
  "RECORDING",
  "RECORDING_CANCELLED",
  "RESUMING",
  "PREVIEW",
  "RESETTING",
  "ERROR",
  "VISIBLE",
];

/*
 * A recorder with just a width follows the camera's ratio, which nobody knows before the
 * camera starts. Until then, its frame holds the usual 4:3 of webcams, like 640 × 480,
 * so Connecting … doesn't jump to the camera's height a moment later 📐
 */
const PROVISIONAL_FRAME_CLASS = "provisionalFrame";
const PROVISIONAL_FRAME_RATIO = "4 / 3";

class Visuals extends Despot {
  private readonly container: Container;

  private readonly replay: Replay;
  private readonly recorder: Recorder;
  private readonly recorderInsides: RecorderInsides;
  private readonly notifier: Notifier;
  private readonly screenWakeLock: ScreenWakeLock;

  private visualsElement?: HTMLElement | null | undefined;
  private built = false;
  // Separate from built: a failed build must not register the same listeners again.
  private eventsInitialized = false;
  private playerOnly = false;
  private cameraRecoveryFailed = false;

  constructor(
    container: Container,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super("Visuals", options, emitter);

    this.container = container;

    // Can be overwritten with setter fn
    this.replay = new Replay(this, options, this.emitter);

    this.recorder = new Recorder(this, this.replay, options, this.emitter);
    this.recorderInsides = new RecorderInsides(this, options, this.emitter);
    this.notifier = new Notifier(this, options, this.emitter);
    this.screenWakeLock = new ScreenWakeLock(options.logger);
  }

  private buildNoScriptTag() {
    let noScriptElement = this.container.querySelector("noscript");

    if (!noScriptElement) {
      noScriptElement = document.createElement("noscript");
      noScriptElement.textContent = "Please enable JavaScript";

      this.visualsElement?.appendChild(noScriptElement);
    }
  }

  private buildChildren(playerOnly = false, visualsElement?: HTMLElement | null) {
    if (!visualsElement) {
      throw new Error("Unable to build children without a visuals element");
    }

    this.options.logger.debug(
      `Visuals: buildChildren (playerOnly = ${playerOnly}, visualsElement="${pretty(visualsElement)}"})`,
    );

    this.buildNoScriptTag();

    if (!playerOnly) {
      this.notifier.build();
      this.recorderInsides.build();
    }

    this.replay.build(visualsElement);
  }

  private initEvents(playerOnly = false) {
    this.eventsInitialized = true;

    if (!playerOnly) {
      this.options.logger.debug(`Visuals: initEvents (playerOnly = ${playerOnly})`);

      this.on("USER_MEDIA_READY", () => {
        this.built = true;
        // The camera's size is known now, so a provisional frame can follow it.
        this.correctDimensions();
        this.endWaiting();
        this.container.enableForm(false);
      });

      this.on("CAMERA_RECOVERING", () => {
        this.clearCameraRecoveryNotice();
      });

      this.on("CAMERA_RECOVERY_FAILED", ({ err }) => {
        this.cameraRecoveryFailed = true;
        this.options.logger.warn(err);
        if (this.options.displayErrors) {
          this.notifier.notify(err.message, err.explanation, { problem: true });
        }
        this.endWaiting();
      });

      this.on("PREVIEW", () => {
        this.endWaiting();

        /*
         * The server has the video once its preview arrives, so check Submit right away,
         * after the replay shows. Waiting for canplaythrough alone left Submit disabled
         * on slow mobile data, or for good when the preview failed to load.
         */
        queueMicrotask(() => {
          this.container.validate();
        });
      });

      this.on("BLOCKING", () => {
        if (!this.options.adjustFormOnBrowserError) {
          // Leave inputs usable. Submitting still needs a video, see Container.isVideoRequired().
        } else {
          this.container.disableForm(true);
        }
      });

      this.on("PREVIEW_SHOWN", () => {
        this.container.validate(undefined, true);
      });

      this.on("LOADED_META_DATA", () => {
        this.correctDimensions();
      });

      this.on("ERROR", () => {
        if (getBrowser(this.options).isMobile()) {
          this.removeDimensions();
        }
      });

      this.on("WINDOW_RESIZE", () => {
        this.correctDimensions();
      });

      for (const eventName of SCREEN_WAKE_LOCK_EVENTS) {
        this.on(eventName, () => {
          /*
           * Decide once every listener has run: COUNTDOWN fires before the countdown starts,
           * and RESETTING before the countdown stops. A microtask still counts as part of
           * the Record tap, which WebKit wants for the first lock.
           */
          queueMicrotask(() => {
            this.updateScreenWakeLock();
          });
        });
      }
    }
  }

  // From Record until the server's preview arrives, pauses and encoding included.
  public hasTakeInProgress() {
    return this.recorder.hasTakeInProgress();
  }

  // From the countdown until the server's preview arrives, a take can still get lost.
  private shouldKeepScreenAwake() {
    return Boolean(this.isCountingDown()) || this.hasTakeInProgress();
  }

  private updateScreenWakeLock() {
    if (this.shouldKeepScreenAwake()) {
      this.screenWakeLock.keep();
    } else {
      this.screenWakeLock.release();
    }
  }

  private correctDimensions() {
    if (this.options.video.stretch) {
      this.removeDimensions();
    } else if (this.visualsElement) {
      const { width, height } = this.options.video;

      if (!this.playerOnly && hasFixedVideoFrame(this.options)) {
        // Camera metadata can change after recovery; the display frame must not.

        const fullWidth = useFullWidth(this.options.video.mobileBreakPoint);

        this.visualsElement.classList.add("fixedAspectRatio");
        this.visualsElement.style.width = fullWidth ? "100%" : `${width}px`;
        this.visualsElement.style.maxWidth = "100%";
        this.visualsElement.style.height = "auto";
        this.visualsElement.style.aspectRatio = `${width} / ${height}`;

        return;
      }

      this.removeDimensions();
      let heightDimension: Dimension | undefined;
      let widthDimension = useFullWidth(this.options.video.mobileBreakPoint);

      if (!widthDimension) {
        widthDimension = this.getRecorderWidth(true);
        heightDimension = this.getRecorderHeight(true);
      }

      setDimensionStyle(this.visualsElement, "width", widthDimension);

      if (this.shouldHoldProvisionalFrame(widthDimension)) {
        this.visualsElement.classList.add(PROVISIONAL_FRAME_CLASS);
        this.visualsElement.style.aspectRatio = PROVISIONAL_FRAME_RATIO;
        return;
      }

      setDimensionStyle(this.visualsElement, "height", heightDimension);
    }
  }

  // A known width, but no camera to tell the height yet: hold a frame for its notices.
  private shouldHoldProvisionalFrame(widthDimension?: Dimension) {
    return (
      !this.playerOnly &&
      Boolean(widthDimension?.value) &&
      !this.recorder.isUserMediaLoaded()
    );
  }

  private removeDimensions() {
    if (!this.visualsElement) {
      return;
    }

    this.visualsElement.style.width = "auto";
    this.visualsElement.style.height = "auto";
    this.visualsElement.style.removeProperty("max-width");
    this.visualsElement.style.removeProperty("aspect-ratio");
    this.visualsElement.classList.remove("fixedAspectRatio", PROVISIONAL_FRAME_CLASS);
  }

  public getRatio() {
    if (this.visualsElement?.clientWidth) {
      // special case for safari, see getRatio() in recorder
      return this.visualsElement.clientHeight / this.visualsElement.clientWidth;
    }

    return 0;
  }

  private isRecordable() {
    return !this.isNotifying() && !this.replay.isShown() && !this.isCountingDown();
  }

  public isCountingDown() {
    return this.recorderInsides.isCountingDown();
  }

  public build(playerOnly = false, parentElement?: HTMLElement | null) {
    this.playerOnly = playerOnly;
    const parentElementInfo = parentElement
      ? `, parentElement="${pretty(parentElement)}"`
      : "";

    this.options.logger.debug(
      `Visuals: build (playerOnly = ${playerOnly}${parentElementInfo})`,
    );

    if (parentElement) {
      this.visualsElement = parentElement.querySelector<HTMLElement>(
        `.${this.options.selectors.visualsClass}`,
      );
    } else {
      this.visualsElement = this.container.querySelector(
        `.${this.options.selectors.visualsClass}`,
      );
    }

    if (!this.visualsElement) {
      if (playerOnly && parentElement) {
        this.visualsElement = parentElement;
      } else {
        this.visualsElement = document.createElement("div");
        this.visualsElement.classList.add(this.options.selectors.visualsClass);

        const buttonsElement = this.container.querySelector(
          `.${this.options.selectors.buttonsClass}`,
        );

        // Place visuals before the buttons only if they share this container.
        if (buttonsElement && !this.container.isOutsideElementOf(buttonsElement)) {
          this.container.insertBefore(this.visualsElement, buttonsElement);
        } else {
          this.container.appendChild(this.visualsElement);
        }
      }
    }

    this.visualsElement.classList.add("visuals");

    this.correctDimensions();

    if (!this.eventsInitialized) {
      this.initEvents(playerOnly);
    }

    this.buildChildren(playerOnly, this.visualsElement);

    this.built = true;
  }

  public appendChild(child: HTMLElement) {
    this.visualsElement?.appendChild(child);
  }

  public reset() {
    this.clearCameraRecoveryNotice();
    this.endWaiting();
    this.recorder.reset();
  }

  public beginWaiting() {
    this.container.beginWaiting();
  }

  public endWaiting() {
    this.container.endWaiting();
  }

  public stop(params?: StopParams) {
    this.clearCameraRecoveryNotice();
    this.recorder.stop(params);
    this.recorderInsides.hidePause();
  }

  public back(keepHidden = false, cb?: () => void) {
    this.options.logger.debug(`Visuals: back(keepHidden = ${keepHidden})`);

    this.cameraRecoveryFailed = false;
    this.replay.hide({ discardPreview: true });
    this.notifier.hide();

    if (keepHidden) {
      this.recorder.hide();
      cb?.();
    } else {
      // The replay and camera share this frame. Keep it visible during the server round trip.
      this.showVisuals();
      this.recorder.back(cb);
    }
  }

  public recordAgain() {
    /*
     * Through record(), not the recorder: a re-take deserves the same countdown as the
     * first one. Starting right away left signers no time to get their hands ready.
     */
    this.back(false, () => {
      if (this.options.loadUserMediaOnRecord) {
        this.once("SERVER_READY", () => {
          this.record();
        });
      } else {
        this.once("USER_MEDIA_READY", () => {
          this.record();
        });
      }
    });
  }

  public unload(params?: UnloadParams) {
    if (!this.built) {
      return;
    }

    const e = params?.e;

    this.options.logger.debug(`Visuals: unload(${e ? pretty(e) : ""})`);

    this.cameraRecoveryFailed = false;
    this.recorder.unload(params);
    this.recorderInsides.unload();
    this.replay.unload(params);
    this.notifier.unload();
    // Unloading ends any take, and the listeners that would release the lock go next.
    this.screenWakeLock.release();
    this.removeAllListeners();
    this.eventsInitialized = false;

    if (e instanceof Error) {
      // Keep the notifier visible so users can still read the error.
    } else {
      this.hide();
    }

    this.built = false;
  }

  public isNotifying() {
    return this.notifier.isVisible();
  }

  public pause(params?: { event: MouseEvent }) {
    this.recorder.pause(params);
    this.recorderInsides.showPause();
  }

  private clearCameraRecoveryNotice() {
    if (this.cameraRecoveryFailed) {
      this.notifier.hide();
      this.recorder.show();
      this.cameraRecoveryFailed = false;
    }
  }

  public recoverCamera() {
    if (this.isCameraRecoveryBlocked()) {
      return Promise.resolve(false);
    }

    this.clearCameraRecoveryNotice();
    return this.recorder.recoverCamera();
  }

  /*
   * Recovery waits while a replay or another notice is on screen. The recovery
   * failure notice is the exception, because users retry from there.
   */
  private isCameraRecoveryBlocked() {
    const showsOtherNotice = this.isNotifying() && !this.cameraRecoveryFailed;

    return this.replay.isShown() || showsOtherNotice;
  }

  // Recovery can finish after Stop or unload has already canceled the countdown.
  private canResumeCountdown(restored: boolean) {
    return restored && Boolean(this.recorderInsides.isCountingDown());
  }

  private async resumeCountdown() {
    // Keep the remaining number frozen until the camera is usable again.
    const restored = await this.recoverCamera();
    if (!this.canResumeCountdown(restored)) {
      return;
    }

    this.recorder.resumeMediaForCountdown();
    this.recorderInsides.resumeCountdown();
    this.recorderInsides.hidePause();
    // Use COUNTDOWN, not RESUMING: the recording timer must not start yet.
    this.emit("COUNTDOWN");
  }

  public async resume() {
    this.clearCameraRecoveryNotice();
    if (this.recorderInsides.isCountingDown()) {
      await this.resumeCountdown();
    } else {
      this.recorder.resume();
      if (!this.recorder.isPaused()) {
        this.recorderInsides.hidePause();
      }
    }
  }

  private resumeFromControl() {
    void this.resume().catch((exc: unknown) => {
      this.emit("ERROR", { exc });
    });
  }

  /*
   * The Space key's actions. A new take goes through record(), so it counts down just
   * like the Record button. Starting right away left signers no time for their hands.
   */
  public pauseOrResume() {
    if (this.isCountingDown()) {
      // A countdown is not recordable yet, but Space must still pause or resume it.
      if (this.recorder.isPaused()) {
        this.resumeFromControl();
      } else {
        this.pause();
      }
    } else if (this.cameraRecoveryFailed && this.recorder.isPaused()) {
      this.resumeFromControl();
    } else if (this.isRecordable()) {
      if (this.isRecording()) {
        this.pause();
      } else if (this.recorder.isPaused()) {
        this.resumeFromControl();
      } else if (this.recorder.isReady()) {
        this.record();
      }
    }
  }

  public recordOrStop() {
    if (this.isRecordable()) {
      if (this.isRecording()) {
        this.stop();
      } else if (this.recorder.isReady()) {
        this.record();
      }
    }
  }

  public getRecorder() {
    return this.recorder;
  }

  public validate() {
    if (this.isReplayShown()) {
      return true;
    }

    return this.recorder.validate();
  }

  public getRecordingStats() {
    return this.recorder.getRecordingStats();
  }

  public getRecordingDimensions() {
    return this.recorder.getRecordingDimensions();
  }

  public getAudioSampleRate() {
    return this.recorder.getAudioSampleRate();
  }

  public isPaused() {
    return this.recorder.isPaused();
  }

  public error(err: VideomailError, blocking = true) {
    this.notifier.error(err, blocking);
  }

  public hide() {
    if (this.visualsElement) {
      hideElement(this.visualsElement);
      this.emit("HIDE");
    }
  }

  public isHidden() {
    if (!this.built) {
      return true;
    }

    return isHidden(this.visualsElement);
  }

  public showVisuals() {
    showElement(this.visualsElement);
  }

  public show(params?: ShowParams) {
    if (!params?.playerOnly) {
      if (!this.isReplayShown()) {
        this.recorder.build();
      } else if (params?.goBack) {
        this.recorder.show();
      }
    }

    this.showVisuals();
  }

  public showReplayOnly() {
    this.show({ playerOnly: true });

    this.recorder.hide();
    this.notifier.hide();
  }

  public isRecorderUnloaded() {
    return this.recorder.isUnloaded();
  }

  public isConnecting() {
    return this.recorder.isConnecting();
  }

  public getRecorderWidth(responsive: boolean) {
    return this.recorder.getRecorderWidth(responsive);
  }

  public getRecorderHeight(responsive: boolean, useBoundingClientRect = false) {
    return this.recorder.getRecorderHeight(responsive, useBoundingClientRect);
  }

  public limitWidth(width?: number) {
    return this.container.limitWidth(width);
  }

  public limitHeight(height: number | undefined) {
    return this.container.limitHeight(height);
  }

  public getReplay() {
    return this.replay;
  }

  public getBoundingClientRect() {
    // fixes https://github.com/binarykitchen/videomail-client/issues/126
    return this.visualsElement?.getBoundingClientRect();
  }

  public checkTimer(elapsedTime: number) {
    this.recorderInsides.checkTimer(elapsedTime);
  }

  public isReplayShown() {
    return this.replay.isShown();
  }

  public hideReplay() {
    this.replay.hide();
  }

  public hideRecorder() {
    this.recorder.hide();
  }

  public isRecording() {
    return this.recorder.isRecording();
  }

  public isUserMediaLoaded() {
    return this.recorder.isUserMediaLoaded();
  }

  public isConnected() {
    return this.recorder.isConnected();
  }

  public isSocketBlockedInBrowser() {
    return this.recorder.isSocketBlockedInBrowser();
  }

  public record() {
    if (this.options.video.countdown) {
      this.emit("COUNTDOWN");
      this.recorderInsides.startCountdown(this.recorder.record.bind(this.recorder));
    } else {
      this.recorder.record();
    }
  }

  public getElement() {
    return this.visualsElement;
  }
}

export default Visuals;
