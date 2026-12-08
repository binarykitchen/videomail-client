import type { VideomailCameraRecoveryFailedParams } from "../../types/events/params";
import createError from "../../util/error/createError";
import mergeWithDefaultOptions from "../../util/options/mergeWithDefaultOptions";
import ScreenWakeLock from "../../util/ScreenWakeLock";
import type Container from "../container";
import Visuals from "../visuals";

function createFixture(overrides = {}) {
  const element = document.createElement("div");
  const limitWidth = vi.fn((width) => ({ unit: "px", value: width }));
  const container = {
    appendChild: (child: HTMLElement) => element.appendChild(child),
    beginWaiting: vi.fn(),
    enableForm: vi.fn(),
    endWaiting: vi.fn(),
    insertBefore: (child: HTMLElement, reference: HTMLElement) =>
      element.insertBefore(child, reference),
    isOutsideElementOf: vi.fn(() => false),
    limitHeight: vi.fn((height) => ({ unit: "px", value: height })),
    limitWidth,
    querySelector: (selector: string) => element.querySelector(selector),
    validate: vi.fn(),
  } as unknown as Container;
  const options = mergeWithDefaultOptions({
    video: { countdown: false, stretch: true },
    ...overrides,
  });
  const visuals = new Visuals(container, options);

  return { container, element, limitWidth, options, visuals };
}

// Visuals whose countdown the user paused before recording began.
function createPausedCountdownFixture() {
  // The countdown ticks on fake timers, so tests decide when time passes.
  vi.useFakeTimers();
  const fixture = createFixture({ video: { countdown: 3, stretch: true } });
  const { visuals } = fixture;
  visuals.build();
  const recorder = visuals.getRecorder();
  const recorderEvents = recorder as unknown as {
    emit: (eventName: "PAUSED") => void;
  };
  // Pausing announces itself like the real recorder does, so the countdown pauses too.
  vi.spyOn(recorder, "pause").mockImplementation(() => {
    recorderEvents.emit("PAUSED");
  });
  const resumeMedia = vi.spyOn(recorder, "resumeMediaForCountdown");
  // Spy before record(): the countdown keeps a reference to the method it calls at zero.
  const record = vi.spyOn(recorder, "record").mockImplementation(() => undefined);

  visuals.record();
  visuals.pause();

  return { ...fixture, recorder, record, resumeMedia };
}

describe("Visuals", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("Space key", () => {
    // Built visuals with a ready camera and a three-second countdown.
    function createReadyFixture() {
      vi.useFakeTimers();
      const fixture = createFixture({ video: { countdown: 3, stretch: true } });
      fixture.visuals.build();
      const recorder = fixture.visuals.getRecorder();
      vi.spyOn(recorder, "isReady").mockReturnValue(true);
      // Spy before the countdown starts: it keeps a reference to the method it calls at zero.
      const record = vi.spyOn(recorder, "record").mockImplementation(() => undefined);

      return { ...fixture, record };
    }

    it.each(["pauseOrResume", "recordOrStop"] as const)(
      "counts down before %s starts a take",
      (shortcut) => {
        const { visuals, record } = createReadyFixture();

        visuals[shortcut]();

        expect({
          countingDown: visuals.isCountingDown(),
          recordings: record.mock.calls.length,
        }).toEqual({ countingDown: true, recordings: 0 });
      },
    );

    it.each(["pauseOrResume", "recordOrStop"] as const)(
      "starts the take once the countdown of %s is over",
      (shortcut) => {
        const { visuals, record } = createReadyFixture();

        visuals[shortcut]();
        vi.advanceTimersByTime(3000);

        expect(record).toHaveBeenCalledOnce();
      },
    );
  });

  it("reports hidden before it is built", () => {
    const { visuals } = createFixture();

    expect(visuals.isHidden()).toBe(true);
  });

  it("builds a visuals container", () => {
    const { element, visuals } = createFixture();

    visuals.build();

    expect(element.querySelector(".visuals")).toBe(visuals.getElement());
  });

  it("adds a no-script fallback", () => {
    const { element, visuals } = createFixture();

    visuals.build();

    expect(element.querySelector("noscript")?.textContent).toBe(
      "Please enable JavaScript",
    );
  });

  it("builds a replay video", () => {
    const { element, visuals } = createFixture();

    visuals.build();

    expect(element.querySelector("video.replay")).not.toBeNull();
  });

  it("appends visual children", () => {
    const { visuals } = createFixture();
    const child = document.createElement("p");
    visuals.build();

    visuals.appendChild(child);

    expect(visuals.getElement()?.contains(child)).toBe(true);
  });

  it("hides and shows its element", () => {
    const { visuals } = createFixture();
    visuals.build();
    visuals.hide();
    const hiddenDisplay = visuals.getElement()?.style.display;

    visuals.showVisuals();

    expect([hiddenDisplay, visuals.getElement()?.style.display]).toEqual(["none", ""]);
  });

  it("calculates its rendered ratio", () => {
    const { visuals } = createFixture();
    visuals.build();
    const element = visuals.getElement();
    Object.defineProperty(element, "clientWidth", { configurable: true, value: 400 });
    Object.defineProperty(element, "clientHeight", { configurable: true, value: 300 });

    expect(visuals.getRatio()).toBe(0.75);
  });

  it("keeps the configured frame when camera metadata changes after recovery", () => {
    const { visuals } = createFixture({
      video: { width: 400, height: 300, stretch: false },
    });
    visuals.build();
    const recorder = visuals.getRecorder();
    const width = vi.spyOn(recorder, "getRecorderWidth");
    const height = vi.spyOn(recorder, "getRecorderHeight");
    const events = visuals as unknown as { emit(event: "LOADED_META_DATA"): void };
    const dimensions: (string | undefined)[][] = [];

    for (const [cameraWidth, cameraHeight] of [
      [300, 400],
      [225, 300],
      [169, 225],
    ]) {
      width.mockReturnValue({ value: cameraWidth, unit: "px" });
      height.mockReturnValue({ value: cameraHeight, unit: "px" });
      events.emit("LOADED_META_DATA");
      const style = visuals.getElement()?.style;
      dimensions.push([style?.width, style?.height, style?.aspectRatio]);
    }

    expect(dimensions).toEqual([
      ["400px", "auto", "400 / 300"],
      ["400px", "auto", "400 / 300"],
      ["400px", "auto", "400 / 300"],
    ]);
  });

  it("keeps the same frame ratio below the mobile breakpoint", () => {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(390);
    const { visuals } = createFixture({
      video: { width: 400, height: 300, stretch: false, mobileBreakPoint: 740 },
    });

    visuals.build();

    expect(visuals.getElement()).toMatchObject({
      style: {
        width: "100%",
        height: "auto",
        maxWidth: "100%",
        aspectRatio: "400 / 300",
      },
    });
  });

  // Connecting … shows in the frame the camera will most likely fill, not a thin strip.
  it("holds a 4:3 frame for a width-only recorder until the camera is ready", () => {
    const { visuals } = createFixture({ video: { width: 320, stretch: false } });

    visuals.build();

    const element = visuals.getElement();

    expect({
      provisional: element?.classList.contains("provisionalFrame"),
      width: element?.style.width,
      ratio: element?.style.aspectRatio,
    }).toEqual({ provisional: true, width: "320px", ratio: "4 / 3" });
  });

  it("follows the camera's height once the camera is ready", () => {
    const { visuals } = createFixture({ video: { width: 320, stretch: false } });
    visuals.build();
    const recorder = visuals.getRecorder();
    vi.spyOn(recorder, "isUserMediaLoaded").mockReturnValue(true);
    vi.spyOn(recorder, "getRecorderHeight").mockReturnValue({ value: 180, unit: "px" });
    const events = visuals as unknown as {
      emit(event: "USER_MEDIA_READY", params: object): void;
    };

    events.emit("USER_MEDIA_READY", {});

    const element = visuals.getElement();

    expect({
      provisional: element?.classList.contains("provisionalFrame"),
      height: element?.style.height,
      ratio: element?.style.aspectRatio,
    }).toEqual({ provisional: false, height: "180px", ratio: "" });
  });

  it("removes the recording frame when switching to a standalone player", () => {
    const { visuals } = createFixture({
      video: { width: 400, height: 300, stretch: false },
    });
    visuals.build();

    visuals.build(true);

    expect({
      fixedFrame: visuals.getElement()?.classList.contains("fixedAspectRatio"),
      ratio: visuals.getElement()?.style.aspectRatio,
    }).toEqual({ fixedFrame: false, ratio: "" });
  });

  it("delegates width limiting to the container", () => {
    const { limitWidth, visuals } = createFixture();

    visuals.limitWidth(320);

    expect(limitWidth).toHaveBeenCalledWith(320);
  });

  it("delegates recording when no countdown is configured", () => {
    const { visuals } = createFixture();
    const record = vi
      .spyOn(visuals.getRecorder(), "record")
      .mockImplementation(() => undefined);

    visuals.record();

    expect(record).toHaveBeenCalledOnce();
  });

  it("releases the previous replay before starting another take", () => {
    const { visuals } = createFixture();
    visuals.build();
    visuals.showVisuals();

    const replay = visuals.getReplay();
    const video = replay.getElement();
    const load = vi
      .spyOn(HTMLMediaElement.prototype, "load")
      .mockImplementation(() => {});
    replay.setMp4Source("https://example.test/preview.mp4");
    replay.setWebMSource("https://example.test/preview.webm");
    replay.show(undefined, undefined);

    const transitions: string[] = [];
    load.mockImplementation(() => {
      transitions.push(video?.querySelector("source") ? "reloaded" : "released");
    });
    replay.on("PREVIEW_SHOWN", () => {
      transitions.push("preview shown");
    });
    vi.spyOn(visuals.getRecorder(), "back").mockImplementation(() => {
      transitions.push("camera starting");
    });

    visuals.recordAgain();
    video?.dispatchEvent(new Event("canplaythrough"));

    expect(transitions).toEqual(["released", "camera starting"]);
  });

  it("keeps the frame visible while waiting for the next camera stream", () => {
    const { visuals } = createFixture({ video: { width: 400, height: 300 } });
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(visuals.getRecorder(), "back").mockImplementation(() => {});
    visuals.build();
    visuals.showVisuals();
    visuals.getReplay().show(undefined, undefined);

    visuals.recordAgain();

    expect(visuals.isHidden()).toBe(false);
  });

  it("counts down before a re-take, too", () => {
    vi.useFakeTimers();
    const { visuals } = createFixture({ video: { countdown: 3, stretch: true } });
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    // The server confirms going back straight away.
    vi.spyOn(visuals.getRecorder(), "back").mockImplementation((cb) => {
      cb?.();
    });
    const countdown = vi.fn();
    visuals.on("COUNTDOWN", countdown);
    visuals.build();
    const events = visuals.getRecorder() as unknown as {
      emit: (eventName: "USER_MEDIA_READY", params: object) => void;
    };

    visuals.recordAgain();
    events.emit("USER_MEDIA_READY", {});

    expect(countdown).toHaveBeenCalledOnce();
  });

  it("emits COUNTDOWN when a countdown is configured", () => {
    vi.useFakeTimers();
    const { visuals } = createFixture({ video: { countdown: 3, stretch: true } });
    const listener = vi.fn();
    visuals.on("COUNTDOWN", listener);
    visuals.build();

    visuals.record();

    expect(listener).toHaveBeenCalledOnce();
  });

  it("keeps the screen awake from the Record tap", async () => {
    vi.useFakeTimers();
    const keep = vi
      .spyOn(ScreenWakeLock.prototype, "keep")
      .mockImplementation(() => undefined);
    const { visuals } = createFixture({ video: { countdown: 3, stretch: true } });
    visuals.build();

    visuals.record();
    // The decision waits for a microtask, once every COUNTDOWN listener has run.
    await Promise.resolve();

    expect(keep).toHaveBeenCalledOnce();
  });

  it("lets the screen sleep again once the countdown got reset", async () => {
    vi.useFakeTimers();
    vi.spyOn(ScreenWakeLock.prototype, "keep").mockImplementation(() => undefined);
    const release = vi
      .spyOn(ScreenWakeLock.prototype, "release")
      .mockImplementation(() => undefined);
    const { visuals } = createFixture({ video: { countdown: 3, stretch: true } });
    visuals.build();
    visuals.record();
    await Promise.resolve();
    const events = visuals.getRecorder() as unknown as {
      emit: (eventName: "RESETTING") => void;
    };

    events.emit("RESETTING");
    await Promise.resolve();

    expect(release).toHaveBeenCalledOnce();
  });

  it("delegates stopping to the recorder", () => {
    const { visuals } = createFixture();
    const stop = vi
      .spyOn(visuals.getRecorder(), "stop")
      .mockImplementation(() => undefined);

    visuals.stop();

    expect(stop).toHaveBeenCalledOnce();
  });

  it("delegates pausing to the recorder", () => {
    const { visuals } = createFixture();
    const pause = vi
      .spyOn(visuals.getRecorder(), "pause")
      .mockImplementation(() => undefined);

    visuals.pause();

    expect(pause).toHaveBeenCalledOnce();
  });

  it("delegates resuming when no countdown is active", async () => {
    const { visuals } = createFixture();
    const resume = vi
      .spyOn(visuals.getRecorder(), "resume")
      .mockImplementation(() => undefined);

    await visuals.resume();

    expect(resume).toHaveBeenCalledOnce();
  });

  it("waits for camera recovery before resuming a paused countdown", async () => {
    const { visuals, recorder, record, resumeMedia } = createPausedCountdownFixture();
    const recovery = Promise.withResolvers<boolean>();
    vi.spyOn(recorder, "recoverCamera").mockReturnValue(recovery.promise);

    const resume = visuals.resume();
    vi.advanceTimersByTime(1900);
    const countdownWhileRecovering = visuals
      .getElement()
      ?.querySelector(".countdown")?.textContent;
    recovery.resolve(true);
    await resume;
    vi.advanceTimersByTime(2900);

    expect({
      countdownWhileRecovering,
      mediaResumes: resumeMedia.mock.calls.length,
      recordings: record.mock.calls.length,
    }).toEqual({ countdownWhileRecovering: "3", mediaResumes: 1, recordings: 1 });
  });

  it("keeps a failed countdown resume paused and allows a recovery retry", async () => {
    const { visuals, recorder, record, resumeMedia } = createPausedCountdownFixture();
    vi.spyOn(recorder, "recoverCamera")
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await visuals.resume();
    const recordingsAfterFailure = record.mock.calls.length;
    await visuals.resume();
    vi.advanceTimersByTime(2900);

    expect({
      recordingsAfterFailure,
      mediaResumes: resumeMedia.mock.calls.length,
      recordingsAfterRetry: record.mock.calls.length,
    }).toEqual({ recordingsAfterFailure: 0, mediaResumes: 1, recordingsAfterRetry: 1 });
  });

  it("does not resume a countdown if unload happens during camera recovery", async () => {
    const { visuals, recorder, resumeMedia } = createPausedCountdownFixture();
    const recovery = Promise.withResolvers<boolean>();
    vi.spyOn(recorder, "recoverCamera").mockReturnValue(recovery.promise);

    const resume = visuals.resume();
    visuals.unload();
    recovery.resolve(true);
    await resume;

    expect({
      countdownActive: visuals.isCountingDown(),
      mediaResumes: resumeMedia.mock.calls.length,
    }).toEqual({ countdownActive: false, mediaResumes: 0 });
  });

  it("keeps camera recovery failure nonfatal and allows a retry", async () => {
    const { visuals, options } = createFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    options.reportErrors = false;
    visuals.build();
    const recorder = visuals.getRecorder();
    const reset = vi.spyOn(recorder, "reset");
    const recover = vi.spyOn(recorder, "recoverCamera").mockResolvedValue(true);
    const err = createError({ message: "Camera recovery failed", options });
    const events = recorder as unknown as {
      emit: (
        event: "CAMERA_RECOVERY_FAILED",
        params: VideomailCameraRecoveryFailedParams,
      ) => void;
    };

    events.emit("CAMERA_RECOVERY_FAILED", { err });
    const notified = visuals.isNotifying();
    await visuals.recoverCamera();

    expect({
      notified,
      resets: reset.mock.calls.length,
      recoveries: recover.mock.calls.length,
      notificationAfterRetry: visuals.isNotifying(),
      warnings: warn.mock.calls,
    }).toEqual({
      notified: true,
      resets: 0,
      recoveries: 1,
      notificationAfterRetry: false,
      warnings: [[err]],
    });
  });

  it("does not request the camera while another notification or encoding is active", async () => {
    const { visuals } = createFixture();
    vi.spyOn(visuals, "isNotifying").mockReturnValue(true);
    const recover = vi
      .spyOn(visuals.getRecorder(), "recoverCamera")
      .mockResolvedValue(true);

    const restored = await visuals.recoverCamera();

    expect({ restored, recoveries: recover.mock.calls.length }).toEqual({
      restored: false,
      recoveries: 0,
    });
  });

  it("uses recorder validation when replay is hidden", () => {
    const { visuals } = createFixture();
    vi.spyOn(visuals.getRecorder(), "validate").mockReturnValue(true);

    expect(visuals.validate()).toBe(true);
  });

  // Slow mobile data used to keep Submit disabled until the preview could play through.
  it("checks Submit as soon as the preview arrives", async () => {
    const { container, visuals } = createFixture();
    const validate = vi.spyOn(container, "validate");
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    visuals.build();
    const events = visuals.getRecorder() as unknown as {
      emit: (eventName: "PREVIEW", params: object) => void;
    };

    events.emit("PREVIEW", { key: "preview-key" });
    // It waits for a microtask, once the replay has shown.
    await Promise.resolve();

    expect(validate).toHaveBeenCalledOnce();
  });

  it("returns to a hidden unbuilt state when unloaded", () => {
    const { visuals } = createFixture();
    visuals.build();

    visuals.unload();

    expect(visuals.isHidden()).toBe(true);
  });
});
