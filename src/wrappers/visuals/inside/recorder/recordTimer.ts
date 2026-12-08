import type { VideomailClientOptions } from "../../../../types/options";
import getOrCreateChild from "../../../../util/html/getOrCreateChild";
import hideElement from "../../../../util/html/hideElement";
import showElement from "../../../../util/html/showElement";
import pad from "../../../../util/string/pad";
import type Visuals from "../../../visuals";
import type RecordNote from "./recordNote";

class RecordTimer {
  private readonly visuals: Visuals;
  private readonly recordNote: RecordNote;
  private readonly options: VideomailClientOptions;

  private recordTimerElement?: HTMLElement | undefined | null;

  private nearComputed = false;
  private endNighComputed = false;

  private started = false;
  private countdown?: number | undefined;

  constructor(visuals: Visuals, recordNote: RecordNote, options: VideomailClientOptions) {
    this.visuals = visuals;
    this.recordNote = recordNote;
    this.options = options;
  }

  private thresholdReached(secs: number, threshold: number) {
    return secs >= this.options.video.limitSeconds * threshold;
  }

  private isNear(secs: number) {
    if (!this.nearComputed && this.thresholdReached(secs, 0.6)) {
      this.nearComputed = true;
      return true;
    }

    return false;
  }

  private endIsNigh(secs: number) {
    if (!this.endNighComputed && this.thresholdReached(secs, 0.8)) {
      this.endNighComputed = true;
      return true;
    }

    return false;
  }

  private setNear() {
    this.recordTimerElement?.classList.add("near");
  }

  private setNigh() {
    this.recordTimerElement?.classList.add("nigh");
  }

  public check(elapsedTime: number) {
    const newCountdown = this.getStartSeconds() - Math.floor(elapsedTime / 1e3);

    // Update the DOM only when the displayed second changes.
    if (newCountdown !== this.countdown) {
      this.countdown = newCountdown;

      this.update();

      if (this.countdown < 1) {
        // Say why recording stopped, so the notifier can show "Limit reached".
        this.visuals.stop({ limitReached: true });
      }
    }
  }

  private update() {
    if (this.countdown === undefined) {
      throw new Error("Countdown is set to undefined, unable to update timer");
    }

    const mins = Math.floor(this.countdown / 60);
    const secs = this.countdown - mins * 60;

    if (!this.nearComputed || !this.endNighComputed) {
      const remainingSeconds = this.options.video.limitSeconds - this.countdown;

      if (this.isNear(remainingSeconds)) {
        this.recordNote.setNear();
        this.setNear();

        this.options.logger.debug(`End is near, ${this.countdown} seconds to go`);
      } else if (this.endIsNigh(remainingSeconds)) {
        this.recordNote.setNigh();
        this.setNigh();

        this.options.logger.debug(`End is nigh, ${this.countdown} seconds to go`);
      }
    }

    if (this.recordTimerElement) {
      this.recordTimerElement.textContent = `${mins}:${pad(secs)}`;
    }
  }

  private hide() {
    hideElement(this.recordTimerElement);
  }

  private show() {
    this.recordTimerElement?.classList.remove("near");
    this.recordTimerElement?.classList.remove("nigh");

    showElement(this.recordTimerElement);
  }

  private getSecondsRecorded() {
    // Without a countdown, no take is running, so nothing has been recorded yet.
    if (this.countdown === undefined) {
      return 0;
    }

    return this.getStartSeconds() - this.countdown;
  }

  private getStartSeconds() {
    return this.options.video.limitSeconds;
  }

  public start() {
    this.countdown = this.getStartSeconds();
    this.nearComputed = this.endNighComputed = false;
    this.started = true;

    this.update();

    this.show();
    this.recordNote.show();
  }

  public pause() {
    this.recordNote.hide();
  }

  public resume() {
    this.recordNote.show();
  }

  public isStopped() {
    return this.countdown === undefined;
  }

  public stop() {
    if (!this.isStopped() && this.started) {
      this.options.logger.debug(
        `Stopping record timer. Was recording for about ~${this.getSecondsRecorded()} seconds.`,
      );

      this.hide();
      this.recordNote.stop();

      this.countdown = undefined;
      this.started = false;
    }
  }

  public build() {
    this.recordTimerElement = getOrCreateChild(
      this.visuals.getElement(),
      "p",
      "recordTimer",
    );
    this.hide();
  }
}

export default RecordTimer;
