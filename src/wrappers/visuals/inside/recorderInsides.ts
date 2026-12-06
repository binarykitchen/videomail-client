import type { VideomailClientOptions } from "../../../types/options";
import getBrowser from "../../../util/browser/getBrowser";
import type { DespotEmitter } from "../../../util/Despot";
import Despot from "../../../util/Despot";
import type Visuals from "../../visuals";
import Countdown from "./recorder/countdown";
import FacingMode from "./recorder/facingMode";
import PausedNote from "./recorder/pausedNote";
import RecordNote from "./recorder/recordNote";
import RecordTimer from "./recorder/recordTimer";

class RecorderInsides extends Despot {
  private readonly recordNote: RecordNote;
  private readonly recordTimer: RecordTimer;

  private readonly countdown?: Countdown;
  private readonly facingMode?: FacingMode;
  private readonly pausedNote?: PausedNote;

  private built = false;

  constructor(
    visuals: Visuals,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super("RecorderInsides", options, emitter);

    this.recordNote = new RecordNote(visuals);
    this.recordTimer = new RecordTimer(visuals, this.recordNote, options);

    const browser = getBrowser(options);

    if (options.video.countdown) {
      this.countdown = new Countdown(visuals, options);
    }

    if (options.video.facingModeButton && browser.isMobile()) {
      this.facingMode = new FacingMode(visuals, options, this.emitter);
    }

    if (options.enablePause) {
      this.pausedNote = new PausedNote(visuals, options);
    }
  }

  private startRecording() {
    this.recordTimer.start();
  }

  private resumeRecording() {
    this.recordTimer.resume();
  }

  private stopRecording() {
    this.recordTimer.stop();
  }

  private pauseRecording() {
    if (this.isCountingDown()) {
      this.countdown?.pause();
    } else {
      this.recordTimer.pause();
    }
  }

  private onResetting() {
    this.hidePause();
    this.hideCountdown();

    this.recordTimer.stop();
    this.facingMode?.hide();
  }

  private initEvents() {
    this.options.logger.debug("RecorderInsides: initEvents()");

    this.on("USER_MEDIA_READY", ({ recordWhenReady }) => {
      // A lazy camera starts its take straight away, so its switch stays hidden.
      if (!recordWhenReady) {
        this.facingMode?.show();
      }
    });

    this.on("CAMERA_RECOVERING", () => {
      this.facingMode?.hide();
    });

    // Switching cameras mid-take froze frames and left a gap in the audio.
    this.on("COUNTDOWN", () => {
      this.facingMode?.hide();
    });

    // Hidden until the other camera is ready, so taps can't pile up requests.
    this.on("SWITCH_FACING_MODE", () => {
      this.facingMode?.hide();
    });

    this.on("RECORDING", () => {
      this.facingMode?.hide();
      this.startRecording();
    });

    this.on("RECORDING_LIMIT_NEAR", () => {
      this.recordNote.setLimitNote(this.options.text.recordingLimitNear);
    });

    this.on("RESUMING", () => {
      this.facingMode?.hide();
      this.hidePause();
      this.resumeRecording();
    });

    this.on("STOPPING", () => {
      this.facingMode?.hide();
      this.stopRecording();
    });

    // A paused take may switch cameras, e.g. to film something on the other side.
    this.on("PAUSED", () => {
      this.facingMode?.show();
      this.pauseRecording();
    });

    this.on("ERROR", ({ recoverable }) => {
      if (!recoverable) {
        this.onResetting();
      }
    });

    this.on("RESETTING", () => {
      this.onResetting();
    });

    this.on("HIDE", () => {
      this.hideCountdown();
    });
  }

  public build() {
    this.options.logger.debug("RecorderInsides: build()");

    this.countdown?.build();
    this.pausedNote?.build();
    this.facingMode?.build();

    this.recordNote.build();
    this.recordTimer.build();

    if (!this.built) {
      this.initEvents();
    }

    this.built = true;
  }

  public unload() {
    this.countdown?.unload();
    this.facingMode?.unload();
    this.removeAllListeners();

    this.built = false;
  }

  public showPause() {
    this.pausedNote?.show();
  }

  public hidePause() {
    this.pausedNote?.hide();
  }

  public hideCountdown() {
    this.countdown?.hide();
  }

  public startCountdown(cb: () => void) {
    this.countdown?.start(cb);
  }

  public resumeCountdown() {
    this.countdown?.resume();
  }

  public isCountingDown() {
    return this.countdown?.isCountingDown();
  }

  public checkTimer(elapsedTime: number) {
    this.recordTimer.check(elapsedTime);
  }
}

export default RecorderInsides;
