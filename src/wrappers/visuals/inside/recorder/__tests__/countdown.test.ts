import mergeWithDefaultOptions from "../../../../../util/options/mergeWithDefaultOptions";
import Countdown from "../countdown";
import createVisuals from "./createVisuals";

describe("Countdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("builds a hidden countdown element", () => {
    const { element, visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());

    countdown.build();

    expect(element.querySelector<HTMLElement>(".countdown")?.style.display).toBe("none");
  });

  it("lets screen readers follow the countdown", () => {
    const { element, visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());

    countdown.build();

    expect(element.querySelector(".countdown")?.getAttribute("aria-live")).toBe("polite");
  });

  it("starts from the configured countdown value", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 3 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();

    countdown.start(vi.fn());

    expect(element.querySelector(".countdown")?.textContent).toBe("3");
  });

  it("reports that a countdown is running", () => {
    const { visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());
    countdown.build();

    countdown.start(vi.fn());

    expect(countdown.isCountingDown()).toBe(true);
  });

  it("fires the callback after counting down", () => {
    const { visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 2 } });
    const countdown = new Countdown(visuals, options);
    const callback = vi.fn();
    countdown.build();
    countdown.start(callback);

    vi.advanceTimersByTime(1900);
    vi.runOnlyPendingTimers();

    expect(callback).toHaveBeenCalledOnce();
  });

  it("does not count backward while paused", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 2 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();
    countdown.start(vi.fn());

    countdown.pause();
    vi.advanceTimersByTime(950);

    expect(element.querySelector(".countdown")?.textContent).toBe("2");
  });

  it("continues counting after resuming", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 2 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();
    countdown.start(vi.fn());
    countdown.pause();
    vi.advanceTimersByTime(950);

    countdown.resume();
    vi.advanceTimersByTime(950);

    expect(element.querySelector(".countdownDigit:not(.leaving)")?.textContent).toBe("1");
  });

  it("keeps the previous number for its morph, hidden from screen readers", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 3 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();
    countdown.start(vi.fn());

    vi.advanceTimersByTime(950);
    const leaving = element.querySelector(".countdownDigit.leaving");

    expect({
      text: leaving?.textContent,
      ariaHidden: leaving?.getAttribute("aria-hidden"),
    }).toEqual({ text: "3", ariaHidden: "true" });
  });

  it("drops numbers that are done morphing away", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 3 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();
    countdown.start(vi.fn());

    vi.advanceTimersByTime(1900);

    expect(element.querySelectorAll(".countdownDigit")).toHaveLength(2);
  });

  it("starts the take right away, then lets the last number zap out before hiding", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 1 } });
    const countdown = new Countdown(visuals, options);
    const callback = vi.fn();
    countdown.build();
    countdown.start(callback);
    const countdownElement = element.querySelector<HTMLElement>(".countdown");

    // 50 ms into the zap, which ends 600 ms after the last tick at 950 ms.
    vi.advanceTimersByTime(1000);
    const duringZap = {
      started: callback.mock.calls.length,
      display: countdownElement?.style.display,
      zapping: countdownElement?.classList.contains("zapping"),
    };
    vi.advanceTimersByTime(600);

    expect({ duringZap, afterZap: countdownElement?.style.display }).toEqual({
      duringZap: { started: 1, display: "", zapping: true },
      afterZap: "none",
    });
  });

  it("frosts the camera while counting, then lets it blend back in for the zap", () => {
    const { element, visuals } = createVisuals();
    const options = mergeWithDefaultOptions({ video: { countdown: 1 } });
    const countdown = new Countdown(visuals, options);
    countdown.build();
    countdown.start(vi.fn());
    const whileCounting = element.classList.contains("countingDown");

    vi.advanceTimersByTime(950);

    expect({
      whileCounting,
      whileZapping: element.classList.contains("countingDown"),
    }).toEqual({ whileCounting: true, whileZapping: false });
  });

  it("never leaves the camera frosted after unloading", () => {
    const { element, visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());
    countdown.build();
    countdown.start(vi.fn());

    countdown.unload();

    expect(element.classList.contains("countingDown")).toBe(false);
  });

  it("freezes while paused and thaws on resume", () => {
    const { element, visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());
    countdown.build();
    countdown.start(vi.fn());
    const countdownElement = element.querySelector(".countdown");

    countdown.pause();
    const whilePaused = countdownElement?.classList.contains("frozen");
    countdown.resume();

    expect({
      whilePaused,
      afterResume: countdownElement?.classList.contains("frozen"),
    }).toEqual({ whilePaused: true, afterResume: false });
  });

  it("stops counting when hidden", () => {
    const { visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());
    countdown.build();
    countdown.start(vi.fn());

    countdown.hide();

    expect(countdown.isCountingDown()).toBe(false);
  });

  it("rejects starting before the element is built", () => {
    const { visuals } = createVisuals();
    const countdown = new Countdown(visuals, mergeWithDefaultOptions());

    expect(() => {
      countdown.start(vi.fn());
    }).toThrow("Unable to start countdown without an element");
  });

  it("rejects a non-numeric countdown option", () => {
    const { visuals } = createVisuals();
    const countdown = new Countdown(
      visuals,
      mergeWithDefaultOptions({ video: { countdown: false } }),
    );
    countdown.build();

    expect(() => {
      countdown.start(vi.fn());
    }).toThrow("The defined countdown is not a valid number: false");
  });
});
