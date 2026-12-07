import type { VideomailClientOptions } from "../../../../types/options";
import getOrCreateChild from "../../../../util/html/getOrCreateChild";
import hideElement from "../../../../util/html/hideElement";
import showElement from "../../../../util/html/showElement";
import Timeout from "../../../../util/Timeout";
import type Visuals from "../../../visuals";

const TICK_INTERVAL_MS = 950;

/*
 * How long the last number gets to zap out before the countdown hides ⚡
 *
 * A touch longer than the zap animation's .55s in src/styles/countdown.styl, so it always
 * finishes. Keep the two in sync.
 */
const ZAP_DURATION_MS = 600;

/*
 * Every number gets an element of its own. The old one can then melt away while the
 * new one arrives in the same spot, which is what makes them look like they morph.
 */
const DIGIT_CLASS = "countdownDigit";

/*
 * Set on the visuals element while counting. It frosts the camera picture behind the
 * numbers. Only the picture: notices and the Paused note stay sharp. See countdown.styl.
 */
const COUNTING_DOWN_CLASS = "countingDown";

class Countdown {
  private readonly visuals: Visuals;
  private readonly options: VideomailClientOptions;
  private readonly fireTimeout = new Timeout();
  private readonly zapTimeout = new Timeout();

  private countdownElement?: HTMLElement | null | undefined;
  private intervalId?: number | undefined;
  private countdown?: number | undefined;
  private paused = false;

  constructor(visuals: Visuals, options: VideomailClientOptions) {
    this.visuals = visuals;
    this.options = options;
  }

  private fire(cb: () => void) {
    this.unload();
    this.zap();

    // keep all callbacks async
    this.fireTimeout.start(cb, 0);
  }

  /*
   * The last number zaps out like an old TV switching off, and the camera blends back in.
   *
   * The take starts right away, so the first frames aren't late. The zap just plays on
   * top for a moment. Captured frames come straight from the camera, so it never ends
   * up in the video.
   */
  private zap() {
    const digit = this.getCurrentDigit();

    digit?.classList.add("zapping");
    digit?.setAttribute("aria-hidden", "true");
    this.countdownElement?.classList.add("zapping");

    this.zapTimeout.start(() => {
      this.hide();
    }, ZAP_DURATION_MS);
  }

  private countBackward(cb: () => void) {
    if (!this.paused) {
      this.options.logger.debug(`Countdown ${this.countdown}`);

      if (this.countdown !== undefined) {
        this.countdown--;

        if (this.countdown < 1) {
          this.fire(cb);
        } else {
          this.showDigit(this.countdown);
        }
      }
    }
  }

  private getCurrentDigit() {
    return this.countdownElement?.querySelector<HTMLElement>(
      `.${DIGIT_CLASS}:not(.leaving)`,
    );
  }

  /*
   * Morphs the current number into the next one 🫠
   *
   * The old number stays a moment to melt away. It's hidden from screen readers, so
   * the live region only announces the new number. Numbers from the tick before are
   * done by now, so they go. That way there are never more than two.
   */
  private showDigit(value: number) {
    if (!this.countdownElement) {
      return;
    }

    this.countdownElement.querySelectorAll(`.${DIGIT_CLASS}.leaving`).forEach((digit) => {
      digit.remove();
    });

    const previousDigit = this.getCurrentDigit();
    previousDigit?.classList.add("leaving");
    previousDigit?.setAttribute("aria-hidden", "true");

    const digit = document.createElement("span");
    digit.classList.add(DIGIT_CLASS);
    digit.textContent = value.toString();

    this.countdownElement.appendChild(digit);
  }

  // Back to a blank countdown, without numbers or a zap from last time.
  private clearDigits() {
    this.countdownElement?.replaceChildren();
    this.countdownElement?.classList.remove("zapping");
  }

  /*
   * Called "frozen" rather than "paused": .videomail .paused already styles the
   * Paused note, and the two would clash.
   */
  private setPaused(paused: boolean) {
    this.paused = paused;
    this.countdownElement?.classList.toggle("frozen", paused);
  }

  private setCameraFrosted(frosted: boolean) {
    this.visuals.getElement()?.classList.toggle(COUNTING_DOWN_CLASS, frosted);
  }

  public start(cb: () => void) {
    if (!this.countdownElement) {
      throw new Error("Unable to start countdown without an element");
    }

    if (typeof this.options.video.countdown !== "number") {
      throw new TypeError(
        `The defined countdown is not a valid number: ${this.options.video.countdown}`,
      );
    }

    this.unload();
    this.clearDigits();
    this.countdown = this.options.video.countdown;
    this.showDigit(this.countdown);

    this.show();
    this.setCameraFrosted(true);

    this.intervalId = window.setInterval(
      this.countBackward.bind(this, cb),
      TICK_INTERVAL_MS,
    );
  }

  public pause() {
    this.setPaused(true);
  }

  public resume() {
    this.setPaused(false);
  }

  public build() {
    this.countdownElement = getOrCreateChild(this.visuals.getElement(), "p", "countdown");
    this.hide();

    // Lets screen readers follow "3, 2, 1" without moving focus.
    this.countdownElement.setAttribute("aria-live", "polite");
  }

  public show() {
    showElement(this.countdownElement);
  }

  public isCountingDown() {
    return this.intervalId !== undefined;
  }

  /*
   * Stops every timer, the zap's included, and unfrosts the camera. Whatever happens
   * next, the camera picture must never stay frosted.
   */
  public unload() {
    if (this.intervalId !== undefined) {
      window.clearInterval(this.intervalId);
    }

    this.fireTimeout.clear();
    this.zapTimeout.clear();

    this.setPaused(false);
    this.setCameraFrosted(false);
    this.intervalId = undefined;
  }

  // Right away, without a zap: for resets, errors and hiding the whole widget.
  public hide() {
    hideElement(this.countdownElement);
    this.unload();
    this.clearDigits();
  }
}

export default Countdown;
