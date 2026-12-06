import Browser from "../../../../util/browser/Browser";
import mergeWithDefaultOptions from "../../../../util/options/mergeWithDefaultOptions";
import type Visuals from "../../../visuals";
import RecorderInsides from "../recorderInsides";

function emitRecording(recorderInsides: RecorderInsides) {
  const emitter = recorderInsides as unknown as {
    emit: (eventName: "RECORDING") => void;
  };
  emitter.emit("RECORDING");
}

function createFixture() {
  const element = document.createElement("div");
  const visuals = {
    appendChild: (child: HTMLElement) => element.appendChild(child),
    getElement: () => element,
    stop: vi.fn(),
  } as unknown as Visuals;
  const options = mergeWithDefaultOptions({
    enablePause: true,
    video: { countdown: 3 },
  });
  const recorderInsides = new RecorderInsides(visuals, options);

  return { element, options, recorderInsides };
}

describe("RecorderInsides", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("builds the configured recorder overlays", () => {
    const { element, recorderInsides } = createFixture();

    recorderInsides.build();

    expect(
      element.querySelectorAll(".countdown, .paused, .recordNote, .recordTimer"),
    ).toHaveLength(4);
  });

  it("starts a configured countdown", () => {
    const { recorderInsides } = createFixture();
    recorderInsides.build();

    recorderInsides.startCountdown(vi.fn());

    expect(recorderInsides.isCountingDown()).toBe(true);
  });

  it("hides and stops the countdown", () => {
    const { recorderInsides } = createFixture();
    recorderInsides.build();
    recorderInsides.startCountdown(vi.fn());

    recorderInsides.hideCountdown();

    expect(recorderInsides.isCountingDown()).toBe(false);
  });

  it("shows the paused note", () => {
    const { element, recorderInsides } = createFixture();
    recorderInsides.build();

    recorderInsides.showPause();

    expect(element.querySelector<HTMLElement>(".paused")?.style.display).toBe("");
  });

  it("starts the record timer on the recording event", () => {
    const { element, recorderInsides } = createFixture();
    recorderInsides.build();

    emitRecording(recorderInsides);

    expect(element.querySelector(".recordTimer")?.textContent).toBe("0:30");
  });

  it("follows a recording limit changed in the shared options", () => {
    const { element, options, recorderInsides } = createFixture();
    recorderInsides.build();
    options.video.limitSeconds = 45;

    emitRecording(recorderInsides);

    expect(element.querySelector(".recordTimer")?.textContent).toBe("0:45");
  });

  it("shows the byte warning in a status region without replacing the timer", () => {
    const { element, options, recorderInsides } = createFixture();
    recorderInsides.build();
    emitRecording(recorderInsides);
    const events = recorderInsides as unknown as {
      emit: (eventName: "RECORDING_LIMIT_NEAR") => void;
    };

    events.emit("RECORDING_LIMIT_NEAR");

    expect({
      warning: element.querySelector(".recordLimitNote[role=status]")?.textContent,
      timer: element.querySelector(".recordTimer")?.textContent,
    }).toEqual({ warning: options.text.recordingLimitNear, timer: "0:30" });
  });

  it("unloads an active countdown", () => {
    const { recorderInsides } = createFixture();
    recorderInsides.build();
    recorderInsides.startCountdown(vi.fn());

    recorderInsides.unload();

    expect(recorderInsides.isCountingDown()).toBe(false);
  });

  // Switching mid-take froze frames and left a gap in the audio.
  it("offers the camera switch only outside a running take", () => {
    // Phones get the camera switch; jsdom passes as a desktop.
    vi.spyOn(Browser.prototype, "isMobile").mockReturnValue(true);
    const element = document.createElement("div");
    const visuals = {
      appendChild: (child: HTMLElement) => element.appendChild(child),
      getElement: () => element,
      stop: vi.fn(),
    } as unknown as Visuals;
    const recorderInsides = new RecorderInsides(
      visuals,
      mergeWithDefaultOptions({ enablePause: true, video: { facingModeButton: true } }),
    );
    recorderInsides.build();
    const events = recorderInsides as unknown as {
      emit: (
        eventName: "USER_MEDIA_READY" | "RECORDING" | "PAUSED",
        params?: object,
      ) => void;
    };
    const getDisplay = () =>
      element.querySelector<HTMLElement>(".facingMode")?.style.display;

    events.emit("USER_MEDIA_READY", {});
    const ready = getDisplay();
    events.emit("RECORDING");
    const recording = getDisplay();
    events.emit("PAUSED");

    expect({ ready, recording, paused: getDisplay() }).toEqual({
      ready: "",
      recording: "none",
      paused: "",
    });
  });
});
