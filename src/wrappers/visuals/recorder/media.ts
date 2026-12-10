import RecorderConnection from "../../../api/websockets/RecorderConnection";
import stopMediaStream from "../../../media/video/stopMediaStream";
import type { VideomailUserMediaReadyParams } from "../../../types/events/params";
import type { VideomailClientOptions } from "../../../types/options";
import getBrowser from "../../../util/browser/getBrowser";
import type { DespotEmitter } from "../../../util/Despot";
import createError from "../../../util/error/createError";
import type { HTTPVideomailErrorLike } from "../../../util/error/HTTPVideomailError";
import VideomailError from "../../../util/error/VideomailError";
import hideElement from "../../../util/html/hideElement";
import isHidden from "../../../util/html/isHidden";
import showElement from "../../../util/html/showElement";
import { isAudioEnabled } from "../../../util/options/audio";
import pretty from "../../../util/string/pretty";
import summarize from "../../../util/string/summarize";
import Timeout from "../../../util/Timeout";
import type Visuals from "../../visuals";
import type UserMedia from "../userMedia";
import createUserMediaConstraints from "./mediaConstraints";

abstract class RecorderMedia extends RecorderConnection {
  protected readonly visuals: Visuals;

  protected recorderElement?: HTMLVideoElement | undefined | null;

  protected userMedia?: UserMedia;

  protected readonly userMediaTimeout = new Timeout(() => {
    this.options.logger.debug("Recorder: user media timeout cleared");
  });

  protected readonly retryTimeout = new Timeout(() => {
    this.options.logger.debug("Recorder: retry timeout cleared");
  });

  protected readonly stopTimeout = new Timeout();

  protected cameraRecovery?: Promise<boolean> | undefined;

  protected resolveCameraRecovery?: ((restored: boolean) => void) | undefined;

  protected resumeAfterCameraRecovery = false;

  private automaticCameraRecoveryAttempted = false;

  protected submitting = false;

  protected built = false;

  protected key?: string | undefined;

  protected facingMode: ConstrainDOMString;

  protected abstract onUserMediaReady(params?: VideomailUserMediaReadyParams): void;
  // 16-bit PCM bytes, encoded by the audio recorder.
  protected abstract onAudioSample(pcmBytes: Uint8Array): void;
  protected abstract record(): void;
  protected abstract pause(): void;
  protected abstract resume(): void;
  protected abstract isPaused(): boolean | undefined;
  protected abstract isRecording(): boolean;

  protected constructor(
    visuals: Visuals,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super(options, emitter);
    this.visuals = visuals;
    this.facingMode = options.video.facingMode;
  }

  public show() {
    showElement(this.recorderElement);
    // After replay, register the frame callback on the now-visible camera element.
    this.userMedia?.showCanvasPreview();
  }

  /*
   * Mirrors the live preview like a mirror, but for front cameras only 🪞
   *
   * A back camera films what's in front of the user. Mirroring it made text read backwards
   * and panning move the wrong way. Captured frames never get mirrored. Inline styles,
   * because integrations can change the CSS class names.
   */
  protected updateMirroring() {
    if (!this.recorderElement) {
      return;
    }

    this.recorderElement.style.transform = this.isFacingBack() ? "" : "rotateY(180deg)";
  }

  // Browsers tell which camera they picked. Desktop webcams don't, so go by what we asked for.
  private isFacingBack() {
    const facingMode = this.userMedia?.getVideoFacingMode() ?? this.facingMode;

    return facingMode === "environment";
  }

  private showUserMedia() {
    // Wait for the connection before showing the camera.
    // See https://github.com/binarykitchen/videomail.io/issues/323.
    if (!this.connected) {
      return false;
    }

    const hidden = this.isHidden();

    if (!hidden) {
      return true;
    }

    const notifying = this.isNotifying();

    if (notifying) {
      return true;
    }

    return this.blocking;
  }

  private userMediaErrorCallback(exc: unknown, usedConstraints: MediaStreamConstraints) {
    if (this.cameraRecovery) {
      this.failCameraRecovery(exc);
      return;
    }

    if (this.unloaded) {
      // Camera callbacks can arrive after unload. Log them without showing an error.
      this.options.logger.debug(
        `Recorder: already unloaded. Not going to throw error ${pretty(exc)}`,
      );
      return;
    }

    this.userMediaLoading = false;
    this.userMediaTimeout.clear();

    // Camera APIs reject with DOMExceptions, which are Errors. Anything else gets wrapped.
    const err = exc instanceof Error ? exc : createError({ exc, options: this.options });
    const characteristics = this.userMedia?.getCharacteristics();
    // Only an OverconstrainedError names a constraint. Safari leaves it empty without a camera.
    const { constraint }: HTTPVideomailErrorLike = err;

    /*
     * What the camera was asked for and which setting it refused, side by side. Reports
     * then tell at a glance whether a setting or a missing device was to blame. 🔎
     */
    this.options.logger.debug(
      summarize(`Recorder: userMediaErrorCallback(), ${err.name}: ${err.message}`, {
        constraint: pretty(constraint),
        usedConstraints,
        characteristics: characteristics ?? "none",
      }),
    );

    const errorListeners = this.getListeners("ERROR");

    if (err.name !== VideomailError.MEDIA_DEVICE_NOT_SUPPORTED) {
      // Camera denial is the useful error; don't leave an idle socket behind it.
      this.closeIdleConnection("camera-access-failed");
    }

    if (errorListeners?.length) {
      if (err.name !== VideomailError.MEDIA_DEVICE_NOT_SUPPORTED) {
        const videomailError = createError({
          err,
          options: this.options,
          usedConstraints,
        });
        this.emit("ERROR", { err: videomailError });
      } else {
        // This can be a startup race. Retry instead of showing an error.
        this.options.logger.debug(`Recorder: ignore user media error ${pretty(err)}`);

        this.retryTimeout.start(() => {
          if (!this.unloaded) {
            this.loadUserMedia();
          }
        }, this.options.timeouts.userMedia);
      }
    } else {
      this.options.logger.debug(
        `Recorder: no error listeners attached but throwing error ${pretty(err)}`,
      );

      // No listeners remain, so throw rather than lose the error.
      throw createError({
        err,
        message:
          "Unable to process this error since there are no error listeners anymore.",
        options: this.options,
      });
    }
  }

  private getUserMediaCallback(
    localStream: MediaStream,
    params?: VideomailUserMediaReadyParams,
  ) {
    if (!this.userMedia) {
      stopMediaStream(localStream);

      throw createError({ message: "No user media is defined", options: this.options });
    }

    this.options.logger.debug(
      `Recorder: getUserMediaCallback(${params ? pretty(params) : ""})`,
    );

    if (this.showUserMedia()) {
      try {
        this.userMedia.init(
          localStream,
          () => {
            if (!this.unloaded) {
              this.onUserMediaReady(params);
            }
          },
          this.onAudioSample.bind(this),
          (err) => {
            if (!this.unloaded) {
              this.userMediaErrorCallback(err, { audio: isAudioEnabled(this.options) });
            }
          },
          params,
        );
      } catch (exc) {
        stopMediaStream(localStream);

        this.userMediaLoading = false;
        this.userMediaTimeout.clear();
        this.userMediaErrorCallback(exc, { audio: isAudioEnabled(this.options) });
      }
    } else {
      stopMediaStream(localStream);
      this.userMediaLoading = false;
      this.userMediaTimeout.clear();
      this.cancelCameraRecovery();
    }
  }

  private shouldFollowMicrophonePermission() {
    // Audio format cannot change after frames or samples belong to the current take.
    return Boolean(
      this.options.audio.followPermissions && !this.mediaTransmissionStarted,
    );
  }

  private loadGenuineUserMedia(params?: VideomailUserMediaReadyParams) {
    this.options.logger.debug(
      `Recorder: loadGenuineUserMedia(${params ? pretty(params) : ""})`,
    );

    // A new take or camera/audio selection gets its own automatic-retry budget.
    if (!params?.recovering) {
      this.automaticCameraRecoveryAttempted = false;
    }

    this.emit("ASKING_WEBCAM_PERMISSION");
    this.userMediaLoading = true;

    const constraints = createUserMediaConstraints({
      facingMode: this.facingMode,
      options: this.options,
      userMediaParams: params,
    });
    const followsMicrophonePermission = this.shouldFollowMicrophonePermission();
    if (followsMicrophonePermission) {
      constraints.audio = true;
    }

    this.options.logger.debug(
      summarize(`Recorder: our webcam constraints are:`, constraints),
    );

    this.options.logger.debug(
      summarize(
        `Recorder: available webcam constraints are:`,
        navigator.mediaDevices.getSupportedConstraints(),
      ),
    );

    const userMedia = this.userMedia;
    if (!userMedia) {
      throw createError({ message: "No user media is defined", options: this.options });
    }

    userMedia.acquire(
      constraints,
      {
        timeout: this.options.timeouts.userMedia,
        followsMicrophonePermission,
        getPermission: followsMicrophonePermission
          ? this.options.audio.getPermission
          : undefined,
      },
      {
        onStream: (localStream) => {
          if (followsMicrophonePermission) {
            const audioEnabled = localStream
              .getAudioTracks()
              .some((track) => track.readyState === "live" && track.enabled);
            this.options.audio.enabled = audioEnabled;
            this.getUserMediaCallback(localStream, { ...params, audioEnabled });
          } else {
            this.getUserMediaCallback(localStream, params);
          }
        },
        onError: (reason) => {
          if (!this.unloaded) {
            this.userMediaErrorCallback(reason, constraints);
          }
        },
        // A replacement camera expects no prompt, so recovery keeps failing fast.
        onWaiting: params?.recovering
          ? undefined
          : () => {
              this.emit("WAITING_FOR_WEBCAM_PERMISSION");
            },
      },
    );
  }

  protected loadUserMedia(params?: VideomailUserMediaReadyParams) {
    if (this.shouldReloadUserMediaForMicrophonePermission(params)) {
      // Server readiness can follow foreground recovery; refresh idle permissions then.
      void this.recoverCamera();
      return;
    }

    if (this.userMediaLoaded) {
      this.options.logger.debug(
        "Recorder: skipping loadUserMedia() because it is already loaded",
      );
      this.onUserMediaReady(params);
      return;
    } else if (this.userMediaLoading) {
      this.options.logger.debug(
        "Recorder: skipping loadUserMedia() because it is already asking for permission",
      );
      return;
    }

    this.options.logger.debug(`Recorder: loadUserMedia(${params ? pretty(params) : ""})`);

    this.emit("LOADING_USER_MEDIA");

    try {
      // lib.dom types this as always present, but browsers can omit it outside secure
      // contexts. TypeScript cannot model that runtime restriction, so keep this guard.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- see above
      if (!navigator.mediaDevices) {
        throw new Error("No media devices are available.");
      }

      this.userMediaLoading = true;

      this.loadGenuineUserMedia(params);
    } catch (exc) {
      this.userMediaTimeout.clear();

      this.options.logger.debug("Recorder: failed to load genuine user media");

      this.userMediaLoading = false;

      if (this.cameraRecovery) {
        this.failCameraRecovery(exc);
        return;
      }

      const errorListeners = this.getListeners("ERROR");

      if (errorListeners?.length) {
        this.emit("ERROR", { exc });
      } else {
        this.options.logger.debug(
          `Recorder: no error listeners attached but throwing exception further`,
        );

        throw exc; // throw it further
      }
    }
  }

  private shouldReloadUserMediaForMicrophonePermission(
    params?: VideomailUserMediaReadyParams,
  ) {
    return (
      this.userMediaLoaded &&
      this.shouldFollowMicrophonePermission() &&
      !params?.recordWhenReady
    );
  }

  protected isNotifying() {
    return this.visuals.isNotifying();
  }

  private isHidden() {
    return !this.recorderElement || isHidden(this.recorderElement);
  }

  public isReady() {
    return this.userMedia?.isReady();
  }

  protected finishCameraRecovery(restored: boolean) {
    this.userMediaTimeout.clear();
    const resolve = this.resolveCameraRecovery;
    const shouldResume = this.shouldResumeRecoveredTake(restored);
    this.cameraRecovery = undefined;
    this.resolveCameraRecovery = undefined;
    this.resumeAfterCameraRecovery = false;

    this.options.logger.debug(
      `Recorder: camera recovery finished ${pretty({ restored, shouldResume, hidden: document.hidden })}`,
    );
    resolve?.(restored);
    if (shouldResume) {
      this.resume();
    }
  }

  private shouldResumeRecoveredTake(restored: boolean) {
    return (
      restored &&
      this.resumeAfterCameraRecovery &&
      !document.hidden &&
      !this.recordingTransportFailed &&
      Boolean(this.isPaused())
    );
  }

  protected cancelCameraRecovery() {
    if (!this.cameraRecovery) {
      return;
    }

    this.userMediaLoading = false;
    this.userMediaLoaded = false;
    this.userMediaTimeout.clear();
    this.userMedia?.stop(undefined, { preserveRecordingState: true });
    this.finishCameraRecovery(false);
  }

  protected failCameraRecovery(exc: unknown) {
    this.options.logger.debug(
      `Recorder: camera recovery failed: ${exc instanceof Error ? exc.toString() : pretty(exc)}`,
    );
    this.cancelCameraRecovery();
    const err = createError({
      message: "Camera recovery failed",
      explanation:
        "Your recording is still paused. Check camera permissions, then try Resume again or stop to keep the recorded part.",
      exc,
      options: this.options,
    });
    // Generic ERROR handlers can reset the take; this failure must stay retryable.
    this.emit("CAMERA_RECOVERY_FAILED", { err });
  }

  public recoverCamera() {
    return this.restoreCamera(false);
  }

  public recoverCameraAfterStall() {
    return this.restoreCamera(true);
  }

  public noteStableCameraPlayback() {
    if (this.automaticCameraRecoveryAttempted) {
      this.automaticCameraRecoveryAttempted = false;
      this.options.logger.debug(
        "Recorder: stable camera playback; automatic retry re-armed.",
      );
    }
  }

  /*
   * Recovery needs a built recorder that is still in use and isn't loading the camera
   * already. It must not replace unsent media or revive a take whose transport failed.
   */
  private shouldSkipCameraRecovery() {
    return (
      !this.built ||
      Boolean(this.unloaded) ||
      this.userMediaLoading ||
      this.submitting ||
      Boolean(this.key) ||
      this.stopTimeout.isPending() ||
      this.recordingTransportFailed
    );
  }

  /*
    _stalled_ means the camera preview has stopped delivering frames—even if the browser still reports the camera tracks as live.

    It’s not about a stalled network connection.
  */
  private restoreCamera(stalled: boolean) {
    // Resume clicks and visibility events can request the same recovery.
    if (this.cameraRecovery) {
      return this.cameraRecovery;
    }

    if (!this.userMedia || this.shouldSkipCameraRecovery()) {
      return Promise.resolve(false);
    }

    if (!stalled) {
      this.automaticCameraRecoveryAttempted = false;
    }

    // Idle native previews re-check permissions after returning from app settings.
    const liveStream =
      !stalled &&
      !this.shouldFollowMicrophonePermission() &&
      this.userMedia.hasLiveStream();

    if (liveStream && this.isRecording()) {
      return Promise.resolve(true);
    }

    const takeWasRunning = this.recordingActive && !this.isPaused();
    const shouldResume = stalled && takeWasRunning && !document.hidden;
    this.options.logger.debug(
      `Recorder: camera recovery starting ${pretty({
        stalled,
        automaticRetryUsed: this.automaticCameraRecoveryAttempted,
        reuseStream: liveStream,
        hidden: document.hidden,
        takeWasRunning,
        shouldResume,
        media: this.userMedia.getCharacteristics(),
      })}`,
    );

    if (!liveStream) {
      // Pause a running take before its camera gets replaced.
      if (takeWasRunning) {
        this.pause();
      }

      // Release the old capture session before asking iOS for another one.
      this.userMedia.stop(undefined, { preserveRecordingState: true });
      this.userMediaLoaded = false;
    }

    if (stalled) {
      if (this.automaticCameraRecoveryAttempted) {
        this.failCameraRecovery(
          new Error("The camera stopped delivering frames after an automatic restart."),
        );
        return Promise.resolve(false);
      }

      // One automatic restart, then leave the take safe for an explicit retry.
      this.automaticCameraRecoveryAttempted = true;
      this.options.logger.warn("Recorder: camera preview stalled; recovering.");
    }

    const recovery = new Promise<boolean>((resolve) => {
      this.resolveCameraRecovery = resolve;
    });
    this.cameraRecovery = recovery;
    // Only resume an already-running take after an in-place interruption, not on return.
    this.resumeAfterCameraRecovery = shouldResume;
    this.emit("CAMERA_RECOVERING");

    // Backgrounding can suspend playback without ending the camera tracks.
    if (liveStream) {
      this.userMediaTimeout.start(() => {
        this.failCameraRecovery(new Error("Camera playback recovery timed out."));
      }, this.options.timeouts.userMedia);

      this.userMedia
        .restorePlayback()
        .then(() => {
          if (this.cameraRecovery === recovery) {
            this.finishCameraRecovery(true);
          }
        })
        .catch((exc: unknown) => {
          if (this.cameraRecovery === recovery) {
            this.failCameraRecovery(exc);
          }
        });
    } else {
      this.loadUserMedia({ recovering: true });
    }

    return recovery;
  }

  protected switchFacingMode() {
    if (!this.canSwitchFacingMode()) {
      return;
    }

    if (this.facingMode === "user") {
      this.facingMode = "environment";
    } else if (this.facingMode === "environment") {
      this.facingMode = "user";
    } else {
      this.options.logger.warn(
        `Recorder: unsupported facing mode ${pretty(this.facingMode)}`,
      );
    }

    // Free the current camera first, as recovery does: iOS runs one capture at a time.
    this.userMedia?.releaseCamera();

    this.loadGenuineUserMedia({ switchingFacingMode: this.facingMode });
  }

  /*
   * Mobile only, and never in the middle of a take: a new stream there froze frames and
   * left a gap in the audio. A paused take may switch, though.
   */
  private canSwitchFacingMode() {
    return (
      !this.cameraRecovery && !this.isRecording() && getBrowser(this.options).isMobile()
    );
  }

  public hide() {
    this.userMedia?.hideCanvasPreview();
    if (!this.isHidden()) {
      if (this.recorderElement) {
        hideElement(this.recorderElement);
      }

      this.userMediaTimeout.clear();
      this.retryTimeout.clear();
    }
  }

  public isUnloaded() {
    return this.unloaded;
  }

  public override isUserMediaLoaded() {
    return this.userMediaLoaded;
  }
}

export default RecorderMedia;
