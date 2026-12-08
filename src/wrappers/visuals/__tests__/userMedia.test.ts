import { createNanoEvents } from "nanoevents";

import AudioRecorder from "../../../media/audio/AudioRecorder";
import type { VideomailEvents } from "../../../types/events";
import type { VideomailUserMediaReadyParams } from "../../../types/events/params";
import getBrowser from "../../../util/browser/getBrowser";
import mergeWithDefaultOptions from "../../../util/options/mergeWithDefaultOptions";
import type Recorder from "../recorder";
import UserMedia from "../userMedia";

vi.mock("../../../util/error/createError", () => ({
  default: ({ message }: { message: string }) => new Error(message),
}));

function createMediaFixture(audio = false) {
  const videoElement = document.createElement("video");
  const emitter = createNanoEvents<VideomailEvents>();
  const recoverCameraAfterStall = vi.fn();
  const noteStableCameraPlayback = vi.fn();
  const videoTrack = {
    enabled: true,
    getCapabilities: () => ({ frameRate: { max: 30, min: 1 } }),
    kind: "video",
    label: "Built-in Camera",
    muted: false,
    readyState: "live",
    stop: vi.fn(),
  };
  const audioTrack = {
    enabled: true,
    kind: "audio",
    label: "Built-in Microphone",
    muted: false,
    readyState: "live",
    stop: vi.fn(),
  };
  const media = {
    active: true,
    getTracks: () => (audio ? [videoTrack, audioTrack] : [videoTrack]),
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => (audio ? [audioTrack] : []),
  };
  const stream = media as unknown as MediaStream;
  const recorder = {
    getRawVisualUserMedia: () => videoElement,
    recoverCameraAfterStall,
    noteStableCameraPlayback,
  } as unknown as Recorder;
  const options = mergeWithDefaultOptions({ audio: { enabled: audio } });
  const userMedia = new UserMedia(recorder, options, emitter);
  const load = vi.spyOn(videoElement, "load").mockImplementation(() => undefined);
  vi.spyOn(videoElement, "play").mockResolvedValue();
  Object.defineProperties(videoElement, {
    videoWidth: { configurable: true, value: 320 },
    videoHeight: { configurable: true, value: 240 },
  });
  const ready = vi.fn();
  const failed = vi.fn();
  const onAudio = vi.fn();

  // Attaches the camera, then fires the events of a camera that starts playing.
  function startPlayback(params?: Pick<VideomailUserMediaReadyParams, "recovering">) {
    userMedia.init(stream, ready, onAudio, failed, params);
    videoElement.dispatchEvent(new Event("playing"));
    videoElement.dispatchEvent(new Event("loadedmetadata"));
  }

  return {
    userMedia,
    videoElement,
    emitter,
    videoTrack,
    audioTrack,
    media,
    stream,
    ready,
    failed,
    onAudio,
    options,
    recoverCameraAfterStall,
    load,
    startPlayback,
  };
}

// A visible iOS camera preview that has started playing, so its stall watch is running.
function startIOSPreview() {
  // The stall watch checks on fake timers, so tests decide when time passes.
  vi.useFakeTimers();
  const fixture = createMediaFixture();
  const { userMedia, videoElement, stream, ready, failed, onAudio, options } = fixture;
  vi.spyOn(getBrowser(options), "isIOS").mockReturnValue(true);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(videoElement, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 320, 240),
  );
  document.body.appendChild(videoElement);

  // Metadata arrives first here, unlike startPlayback(). Both orders must work.
  userMedia.init(stream, ready, onAudio, failed);
  videoElement.dispatchEvent(new Event("loadedmetadata"));
  videoElement.dispatchEvent(new Event("playing"));

  return fixture;
}

function createCanvasPreviewFixture() {
  const fixture = createMediaFixture();
  const { options, videoElement } = fixture;
  vi.spyOn(getBrowser(options), "shouldUseCanvasCameraPreview").mockReturnValue(true);
  const container = document.createElement("div");
  container.className = "videomail";
  const frame = document.createElement("div");
  frame.className = "visuals fixedAspectRatio";
  frame.append(videoElement);
  container.append(frame);
  document.body.append(container);

  const drawImage = vi.fn<(image: CanvasImageSource, ...coordinates: number[]) => void>();
  const context: Pick<CanvasRenderingContext2D, "drawImage"> = { drawImage };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as CanvasRenderingContext2D,
  );
  let drawFrame: FrameRequestCallback | undefined;
  let now = 0;
  let frameId = 0;
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    drawFrame = callback;
    return ++frameId;
  });
  const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    drawFrame = undefined;
  });
  Object.defineProperties(videoElement, {
    readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
  });

  function attachCamera() {
    fixture.userMedia.init(
      fixture.stream,
      fixture.ready,
      fixture.onAudio,
      fixture.failed,
    );
  }

  function submitFrame() {
    now += 40;
    drawFrame?.(now);
  }

  return { ...fixture, frame, drawImage, cancel, attachCamera, submitFrame };
}

describe("UserMedia", () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("captures at the configured size even when the preview is narrower", () => {
    const { userMedia, videoElement, options } = createMediaFixture();
    options.video.width = 960;
    options.video.height = 720;
    Object.defineProperties(videoElement, {
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 960 },
    });

    const canvas = userMedia.createCanvas();

    expect({ width: canvas.width, height: canvas.height }).toEqual({
      width: 960,
      height: 720,
    });
  });

  it("does not upscale when the camera cannot meet the configured capture size", () => {
    const { userMedia, options } = createMediaFixture();
    options.video.width = 960;
    options.video.height = 720;

    const canvas = userMedia.createCanvas();

    expect({ width: canvas.width, height: canvas.height }).toEqual({
      width: 320,
      height: 240,
    });
  });

  // The fixture's recorder has no layout to ask, so any layout lookup would throw here.
  it.each([
    {
      name: "keeps an HD camera within 640 px when no size is configured",
      height: undefined,
      expected: { width: 640, height: 360 },
    },
    {
      name: "lets a configured height alone limit an HD camera",
      height: 540,
      expected: { width: 960, height: 540 },
    },
  ])("$name", ({ height, expected }) => {
    const { userMedia, videoElement, options } = createMediaFixture();
    options.video.height = height;
    Object.defineProperties(videoElement, {
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 720 },
    });

    const canvas = userMedia.createCanvas();

    expect({ width: canvas.width, height: canvas.height }).toEqual(expected);
  });

  it("keeps a smaller camera's size when no size is configured", () => {
    const { userMedia } = createMediaFixture();

    const canvas = userMedia.createCanvas();

    expect({ width: canvas.width, height: canvas.height }).toEqual({
      width: 320,
      height: 240,
    });
  });

  // Before metadata, limitHeight() would answer with the viewport's height instead.
  it("leaves the height unknown until the camera tells its size", () => {
    const videoElement = document.createElement("video");
    const recorder = {
      getRawVisualUserMedia: () => videoElement,
      getRatio: () => undefined,
      limitWidth: (width?: number) => ({ unit: "px", value: width }),
      limitHeight: (height?: number) => ({ unit: "px", value: height || 787 }),
    } as unknown as Recorder;
    const options = mergeWithDefaultOptions({ video: { width: 320 } });
    const userMedia = new UserMedia(
      recorder,
      options,
      createNanoEvents<VideomailEvents>(),
    );

    expect(userMedia.getRawHeight(true)).toBeUndefined();
  });

  // Capped at the window's height alone, such pictures spilled over the buttons below.
  it.each([
    {
      name: "narrows a portrait camera to fit the window's height",
      camera: { width: 720, height: 1280 },
      windowHeight: 800,
      expected: { width: 450, height: 800 },
    },
    {
      name: "narrows a landscape camera in a window too short for it",
      camera: { width: 1280, height: 720 },
      windowHeight: 300,
      expected: { width: 533, height: 299.8125 },
    },
  ])("$name", ({ camera, windowHeight, expected }) => {
    const videoElement = document.createElement("video");
    Object.defineProperties(videoElement, {
      videoWidth: { configurable: true, value: camera.width },
      videoHeight: { configurable: true, value: camera.height },
    });
    // The frame may grow 680 px wide.
    const recorder = {
      getRawVisualUserMedia: () => videoElement,
      getRatio: () => camera.height / camera.width,
      limitWidth: (width: number) => ({ unit: "px", value: Math.min(width, 680) }),
      limitHeight: (height: number) => ({
        unit: "px",
        value: Math.min(height, windowHeight),
      }),
    } as unknown as Recorder;
    const userMedia = new UserMedia(
      recorder,
      mergeWithDefaultOptions({ video: { width: 720 } }),
      createNanoEvents<VideomailEvents>(),
    );

    expect({
      width: userMedia.getRawWidth(true).value,
      height: userMedia.getRawHeight(true),
    }).toEqual(expected);
  });

  it("does not reload an attached live camera stream", () => {
    const { userMedia, load, stream, ready, failed, onAudio } = createMediaFixture();

    userMedia.init(stream, ready, onAudio, failed);

    expect(load).not.toHaveBeenCalled();
  });

  it("shows decoded camera frames without replacing the original video", () => {
    const { attachCamera, drawImage, frame, stream, submitFrame, videoElement } =
      createCanvasPreviewFixture();

    attachCamera();
    const overlay = frame.querySelector("canvas");
    submitFrame();

    expect({
      overlayHiddenFromAssistiveTech: overlay?.getAttribute("aria-hidden"),
      nativePictureMasked: videoElement.classList.contains("cameraPreviewSource"),
      width: overlay?.width,
      height: overlay?.height,
      stream: frame.querySelector("video")?.srcObject,
      frames: drawImage.mock.calls,
    }).toEqual({
      overlayHiddenFromAssistiveTech: "true",
      nativePictureMasked: true,
      width: 320,
      height: 240,
      stream,
      frames: [[videoElement, 0, 0, 320, 240]],
    });
  });

  it("keeps the native preview when no fixed frame is configured", () => {
    const { attachCamera, frame } = createCanvasPreviewFixture();
    frame.classList.remove("fixedAspectRatio");

    attachCamera();

    expect(frame.querySelector("canvas")).toBeNull();
  });

  it("cancels the preview frame callback and removes the canvas on stop", () => {
    const {
      attachCamera,
      cancel,
      drawImage,
      frame,
      submitFrame,
      userMedia,
      videoElement,
    } = createCanvasPreviewFixture();
    attachCamera();

    userMedia.stop();
    submitFrame();

    expect({
      overlay: frame.querySelector("canvas"),
      restoredNativeStyle: !videoElement.classList.contains("cameraPreviewSource"),
      canceled: cancel.mock.calls.length,
      frames: drawImage.mock.calls.length,
    }).toEqual({ overlay: null, restoredNativeStyle: true, canceled: 1, frames: 0 });
  });

  it("keeps the canvas after consecutive unavailable frames on a camera switch", () => {
    const {
      attachCamera,
      drawImage,
      frame,
      options,
      submitFrame,
      userMedia,
      ready,
      onAudio,
      failed,
      videoElement,
    } = createCanvasPreviewFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    const missingFrame = () => {
      throw new DOMException("No image data", "InvalidStateError");
    };

    attachCamera();
    submitFrame();
    const { stream: rearStream } = createMediaFixture();
    userMedia.init(rearStream, ready, onAudio, failed, {
      switchingFacingMode: "environment",
    });
    Object.defineProperty(videoElement, "videoWidth", { value: 180 });

    drawImage.mockImplementationOnce(missingFrame).mockImplementationOnce(missingFrame);
    const overlay = frame.querySelector("canvas");
    submitFrame();
    submitFrame();
    const coveredBetweenFrames = overlay?.isConnected;
    submitFrame();

    expect({
      coveredBetweenFrames,
      overlay: frame.querySelector("canvas"),
      lastFrame: drawImage.mock.lastCall,
      stream: videoElement.srcObject,
      warnings: warn.mock.calls,
    }).toEqual({
      coveredBetweenFrames: true,
      overlay,
      lastFrame: [videoElement, 0, 0, 180, 240],
      stream: rearStream,
      warnings: [[expect.stringContaining("waiting for drawable frames")]],
    });
  });

  it("repairs the canvas preview when resuming the same live stream", async () => {
    const {
      attachCamera,
      drawImage,
      frame,
      options,
      stream,
      submitFrame,
      userMedia,
      videoElement,
    } = createCanvasPreviewFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    attachCamera();
    drawImage.mockImplementationOnce(() => {
      throw new Error("Preview context lost");
    });
    submitFrame();
    const removedDuringSuspension = !frame.querySelector("canvas");

    await userMedia.restorePlayback();
    submitFrame();

    expect({
      removedDuringSuspension,
      overlay: frame.querySelector("canvas")?.isConnected,
      stream: videoElement.srcObject,
      frames: drawImage.mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      removedDuringSuspension: true,
      overlay: true,
      stream,
      frames: 2,
      warnings: [[expect.stringContaining("Preview context lost")]],
    });
  });

  it("falls back to the native video after an unexpected draw error", () => {
    const { attachCamera, drawImage, frame, options, stream, submitFrame, videoElement } =
      createCanvasPreviewFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    drawImage.mockImplementation(() => {
      throw new Error("Unable to draw");
    });

    attachCamera();
    submitFrame();
    submitFrame();

    expect({
      overlay: frame.querySelector("canvas"),
      stream: videoElement.srcObject,
      warnings: warn.mock.calls,
    }).toEqual({
      overlay: null,
      stream,
      warnings: [[expect.stringContaining("using the native preview")]],
    });
  });

  it("does not report readiness from play before playback actually starts", () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio } =
      createMediaFixture();

    userMedia.init(stream, ready, onAudio, failed);
    videoElement.dispatchEvent(new Event("play"));
    videoElement.dispatchEvent(new Event("loadedmetadata"));

    expect(ready).not.toHaveBeenCalled();
  });

  it("reports readiness when metadata and actual playback are available", () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio } =
      createMediaFixture();

    userMedia.init(stream, ready, onAudio, failed);
    videoElement.dispatchEvent(new Event("loadedmetadata"));
    videoElement.dispatchEvent(new Event("playing"));

    expect(ready).toHaveBeenCalledExactlyOnceWith();
  });

  describe("when the camera never shows a picture", () => {
    // A camera that got attached, but whose playing and metadata events never come.
    function attachSilentCamera(hidden = false) {
      vi.useFakeTimers();
      const fixture = createMediaFixture();
      const hiddenGetter = vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
      const play = vi.spyOn(fixture.videoElement, "play").mockResolvedValue();
      fixture.userMedia.init(
        fixture.stream,
        fixture.ready,
        fixture.onAudio,
        fixture.failed,
      );

      return { ...fixture, hiddenGetter, play };
    }

    // People used to be stuck on "Loading webcam …" for good, without a report.
    it("gives up after the deadline and lets go of the camera", () => {
      const { failed, videoTrack } = attachSilentCamera();

      vi.advanceTimersByTime(20_000);

      expect({
        failures: failed.mock.calls.map(([err]) => (err as Error).message),
        stops: videoTrack.stop.mock.calls.length,
      }).toEqual({ failures: ["Camera did not start"], stops: 1 });
    });

    it("keeps waiting while the page is hidden", () => {
      const { failed } = attachSilentCamera(true);

      vi.advanceTimersByTime(60_000);

      expect(failed).not.toHaveBeenCalled();
    });

    // iOS interrupts a starting camera when people switch apps, and nothing resumed it.
    it("tries playback again with a fresh deadline once people are back", () => {
      const { emitter, failed, hiddenGetter, play } = attachSilentCamera(true);
      vi.advanceTimersByTime(30_000);
      hiddenGetter.mockReturnValue(false);

      emitter.emit("VISIBLE");
      vi.advanceTimersByTime(19_000);

      expect({
        plays: play.mock.calls.length,
        failures: failed.mock.calls.length,
      }).toEqual({ plays: 2, failures: 0 });
    });

    it("needs no deadline once the camera is ready", () => {
      const { failed, videoElement } = attachSilentCamera();
      videoElement.dispatchEvent(new Event("loadedmetadata"));
      videoElement.dispatchEvent(new Event("playing"));

      vi.advanceTimersByTime(60_000);

      expect(failed).not.toHaveBeenCalled();
    });

    // Its own error says it all. A second one, 20 seconds later, only buried it.
    it("raises no second error once the camera turned out to be busy", () => {
      const { failed, media, videoElement } = attachSilentCamera();
      media.active = false;
      videoElement.dispatchEvent(new Event("playing"));

      vi.advanceTimersByTime(60_000);

      expect(failed.mock.calls.map(([err]) => (err as Error).message)).toEqual([
        "Already busy",
      ]);
    });
  });

  it("asks the recorder to recover a frozen iOS preview", () => {
    const { recoverCameraAfterStall } = startIOSPreview();

    vi.advanceTimersByTime(3000);

    expect(recoverCameraAfterStall).toHaveBeenCalledExactlyOnceWith();
  });

  it.each(["stop", "unload"])("stops monitoring iOS playback on %s", (action) => {
    const { userMedia, recoverCameraAfterStall } = startIOSPreview();

    if (action === "stop") {
      userMedia.stop();
    } else {
      userMedia.unloadRemainingEventListeners();
    }
    vi.advanceTimersByTime(10_000);

    expect(recoverCameraAfterStall).not.toHaveBeenCalled();
  });

  it("gives restored iOS playback a fresh frame deadline", async () => {
    const { userMedia, recoverCameraAfterStall } = startIOSPreview();
    vi.advanceTimersByTime(2000);

    await userMedia.restorePlayback();
    vi.advanceTimersByTime(2000);

    expect(recoverCameraAfterStall).not.toHaveBeenCalled();
  });

  describe.each([
    {
      description: "missing frame-rate capabilities",
      getCapabilities: () => ({}),
    },
    {
      description: "missing capability APIs",
      getCapabilities: undefined,
    },
    {
      description: "throwing capability APIs",
      getCapabilities: () => {
        throw new Error("Capabilities unavailable");
      },
    },
    {
      description: "reported frame rates",
      getCapabilities: () => ({ frameRate: { min: 1, max: 30 } }),
    },
  ])("camera detection with $description", ({ getCapabilities }) => {
    it("accepts a physical camera through readiness", () => {
      const { videoElement, videoTrack, stream, ready, failed, startPlayback } =
        createMediaFixture();
      videoTrack.label = "Integrated Camera";
      Object.defineProperty(videoTrack, "getCapabilities", { value: getCapabilities });

      startPlayback();

      expect({
        ready: ready.mock.calls.length,
        failures: failed.mock.calls,
        stream: videoElement.srcObject,
      }).toEqual({ ready: 1, failures: [], stream });
    });

    it("rejects a known virtual camera before attaching its stream", () => {
      const { userMedia, videoElement, videoTrack, stream, ready, failed, onAudio } =
        createMediaFixture();
      videoTrack.label = "OBS Virtual Camera";
      Object.defineProperty(videoTrack, "getCapabilities", { value: getCapabilities });

      userMedia.init(stream, ready, onAudio, failed);

      expect({
        ready: ready.mock.calls.length,
        failures: failed.mock.calls,
        attached: Boolean(videoElement.srcObject),
      }).toEqual({
        ready: 0,
        failures: [[new Error("Virtual cameras are not allowed.")]],
        attached: false,
      });
    });
  });

  it("recognizes live camera tracks without resetting recording flags", () => {
    const { userMedia, stream, ready, failed, onAudio } = createMediaFixture();
    userMedia.record();
    userMedia.pause();

    userMedia.init(stream, ready, onAudio, failed, { recovering: true });

    expect({
      live: userMedia.hasLiveStream(),
      paused: userMedia.isPaused(),
      recording: userMedia.isRecording(),
    }).toEqual({ live: true, paused: true, recording: true });
  });

  it.each(["ended", "disabled", "muted", "inactive"])(
    "rejects a camera stream that is %s",
    (state) => {
      const { userMedia, videoTrack, media, stream, ready, failed, onAudio } =
        createMediaFixture();
      userMedia.init(stream, ready, onAudio, failed);
      if (state === "ended") {
        videoTrack.readyState = "ended";
      }
      if (state === "disabled") {
        videoTrack.enabled = false;
      }
      if (state === "muted") {
        videoTrack.muted = true;
      }
      if (state === "inactive") {
        media.active = false;
      }

      expect(userMedia.hasLiveStream()).toBe(false);
    },
  );

  it("requires a live microphone when audio is enabled", () => {
    const { userMedia, audioTrack, stream, ready, failed, onAudio } =
      createMediaFixture(true);
    userMedia.init(stream, ready, onAudio, failed);
    audioTrack.readyState = "ended";

    expect(userMedia.hasLiveStream()).toBe(false);
  });

  it("restores video playback without resuming the recorded take", async () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio } =
      createMediaFixture();
    userMedia.init(stream, ready, onAudio, failed);
    userMedia.record();
    userMedia.pause();
    const play = vi.spyOn(videoElement, "play");
    play.mockClear();

    await userMedia.restorePlayback();

    expect({
      plays: play.mock.calls.length,
      paused: userMedia.isPaused(),
    }).toEqual({ plays: 1, paused: true });
  });

  it("removes pending readiness listeners when the stream is stopped", () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio } =
      createMediaFixture();
    userMedia.init(stream, ready, onAudio, failed, { recovering: true });

    userMedia.stop();
    videoElement.dispatchEvent(new Event("playing"));
    videoElement.dispatchEvent(new Event("loadedmetadata"));

    expect(ready).not.toHaveBeenCalled();
  });

  it("reports a rejected preview play promise during recovery", async () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio } =
      createMediaFixture();
    vi.spyOn(videoElement, "play").mockRejectedValue(
      new DOMException("Denied", "NotAllowedError"),
    );

    userMedia.init(stream, ready, onAudio, failed, { recovering: true });

    await vi.waitFor(() => {
      expect({
        ready: ready.mock.calls.length,
        failed: failed.mock.calls.length,
      }).toEqual({ ready: 0, failed: 1 });
    });
  });

  it("retries playback on return if the replacement camera was interrupted while hidden", async () => {
    const { userMedia, videoElement, stream, ready, failed, onAudio, emitter } =
      createMediaFixture();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const play = vi
      .spyOn(videoElement, "play")
      .mockRejectedValueOnce(new DOMException("Playback interrupted", "AbortError"));

    userMedia.init(stream, ready, onAudio, failed, { recovering: true });
    await Promise.resolve();
    await Promise.resolve();
    hidden.mockReturnValue(false);
    emitter.emit("VISIBLE");
    videoElement.dispatchEvent(new Event("loadedmetadata"));
    videoElement.dispatchEvent(new Event("playing"));

    expect({
      ready: ready.mock.calls.length,
      failed: failed.mock.calls.length,
      plays: play.mock.calls.length,
    }).toEqual({ ready: 1, failed: 0, plays: 2 });
  });

  it("reattaches audio processing after recovery while keeping the take paused", async () => {
    const { userMedia, ready, onAudio, startPlayback } = createMediaFixture(true);
    vi.spyOn(AudioRecorder.prototype, "init").mockResolvedValue();
    vi.spyOn(AudioRecorder.prototype, "resume").mockResolvedValue();
    const record = vi
      .spyOn(AudioRecorder.prototype, "record")
      .mockImplementation(() => undefined);
    userMedia.record();
    userMedia.pause();

    startPlayback({ recovering: true });
    await vi.waitFor(() => {
      expect({
        callback: record.mock.calls[0]?.[0],
        ready: ready.mock.calls.length,
        paused: userMedia.isPaused(),
        recording: userMedia.isRecording(),
      }).toEqual({ callback: onAudio, ready: 1, paused: true, recording: true });
    });
  });

  it("keeps other first-frame listeners when audio processing starts", async () => {
    const { ready, emitter, startPlayback } = createMediaFixture(true);
    vi.spyOn(AudioRecorder.prototype, "init").mockResolvedValue();
    vi.spyOn(AudioRecorder.prototype, "record").mockImplementation(() => undefined);
    startPlayback();

    await vi.waitFor(() => {
      if (!ready.mock.calls.length) {
        throw new Error("Expected the camera to be ready before starting audio.");
      }
    });

    const otherFirstFrameListener = vi.fn();
    emitter.on("SENDING_FIRST_FRAME", otherFirstFrameListener);
    emitter.emit("SENDING_FIRST_FRAME");

    expect({
      ready: ready.mock.calls.length,
      otherFirstFrameListeners: otherFirstFrameListener.mock.calls.length,
    }).toEqual({ ready: 1, otherFirstFrameListeners: 1 });
  });

  it("waits for audio initialization before reporting readiness", async () => {
    const { ready, startPlayback } = createMediaFixture(true);
    const pending = Promise.withResolvers<undefined>();
    vi.spyOn(AudioRecorder.prototype, "init").mockReturnValue(pending.promise);

    startPlayback();

    const readyBeforeInitialization = ready.mock.calls.length;
    pending.resolve(undefined);

    await vi.waitFor(() => {
      expect({
        before: readyBeforeInitialization,
        after: ready.mock.calls.length,
      }).toEqual({
        before: 0,
        after: 1,
      });
    });
  });

  it("ignores delayed audio initialization after the media has been stopped", async () => {
    const { userMedia, ready, startPlayback } = createMediaFixture(true);
    const pending = Promise.withResolvers<undefined>();
    vi.spyOn(AudioRecorder.prototype, "init").mockReturnValue(pending.promise);
    vi.spyOn(AudioRecorder.prototype, "resume").mockResolvedValue();
    vi.spyOn(AudioRecorder.prototype, "stop").mockResolvedValue(undefined);
    userMedia.record();
    userMedia.pause();
    startPlayback({ recovering: true });

    userMedia.stop();
    pending.resolve(undefined);
    await pending.promise;

    expect(ready).not.toHaveBeenCalled();
  });

  it("reports asynchronous audio initialization failures and stops the stream", async () => {
    const { ready, failed, videoTrack, startPlayback } = createMediaFixture(true);
    const error = new Error("Audio worklet could not load");
    vi.spyOn(AudioRecorder.prototype, "init").mockRejectedValue(error);

    startPlayback();

    await vi.waitFor(() => {
      expect({
        failures: failed.mock.calls,
        ready: ready.mock.calls.length,
        stops: videoTrack.stop.mock.calls.length,
      }).toEqual({ failures: [[error]], ready: 0, stops: 1 });
    });
  });

  it("ignores a rejected audio initializer after the stream was stopped", async () => {
    const { userMedia, ready, failed, startPlayback } = createMediaFixture(true);
    const pending = Promise.withResolvers<undefined>();
    vi.spyOn(AudioRecorder.prototype, "init").mockReturnValue(pending.promise);
    startPlayback();

    userMedia.stop();
    pending.reject(new Error("cancelled module load"));
    await pending.promise.catch(() => undefined);

    expect({ ready: ready.mock.calls.length, failed: failed.mock.calls.length }).toEqual({
      ready: 0,
      failed: 0,
    });
  });

  it("does not stop a replacement stream when its old audio initializer rejects", async () => {
    const { userMedia, videoElement, ready, failed, onAudio, startPlayback } =
      createMediaFixture(true);
    const replacementStream = createMediaFixture(true).stream;
    const pending = Promise.withResolvers<undefined>();
    vi.spyOn(AudioRecorder.prototype, "init")
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue();
    startPlayback();
    userMedia.init(replacementStream, ready, onAudio, failed);
    videoElement.dispatchEvent(new Event("playing"));
    videoElement.dispatchEvent(new Event("loadedmetadata"));
    pending.reject(new Error("old module failed"));
    await pending.promise.catch(() => undefined);

    await vi.waitFor(() => {
      expect({
        ready: ready.mock.calls.length,
        failed: failed.mock.calls.length,
        live: userMedia.hasLiveStream(),
      }).toEqual({ ready: 1, failed: 0, live: true });
    });
  });

  it("waits for both audio initialization and context recovery", async () => {
    const { ready, startPlayback } = createMediaFixture(true);
    const initializing = Promise.withResolvers<undefined>();
    const resuming = Promise.withResolvers<undefined>();
    vi.spyOn(AudioRecorder.prototype, "init").mockReturnValue(initializing.promise);
    const resume = vi
      .spyOn(AudioRecorder.prototype, "resume")
      .mockReturnValue(resuming.promise);

    startPlayback({ recovering: true });
    const resumesBeforeInitialization = resume.mock.calls.length;
    initializing.resolve(undefined);
    await initializing.promise;
    const readyBeforeResume = ready.mock.calls.length;
    resuming.resolve(undefined);

    await vi.waitFor(() => {
      expect({
        resumesBeforeInitialization,
        resumes: resume.mock.calls.length,
        readyBeforeResume,
        ready: ready.mock.calls.length,
      }).toEqual({
        resumesBeforeInitialization: 0,
        resumes: 1,
        readyBeforeResume: 0,
        ready: 1,
      });
    });
  });

  it("preserves a paused take when audio context recovery fails", async () => {
    const { userMedia, ready, failed, startPlayback } = createMediaFixture(true);
    const error = new Error("Audio context could not resume");
    vi.spyOn(AudioRecorder.prototype, "init").mockResolvedValue();
    vi.spyOn(AudioRecorder.prototype, "resume").mockRejectedValue(error);
    userMedia.record();
    userMedia.pause();

    startPlayback({ recovering: true });

    await vi.waitFor(() => {
      expect({
        failures: failed.mock.calls,
        ready: ready.mock.calls.length,
        recording: userMedia.isRecording(),
        paused: userMedia.isPaused(),
      }).toEqual({ failures: [[error]], ready: 0, recording: true, paused: true });
    });
  });

  it("updates audio-thread capture state on record, pause, and resume", () => {
    const { userMedia, stream, ready, failed, onAudio } = createMediaFixture(true);
    const states: boolean[][] = [];
    vi.spyOn(AudioRecorder.prototype, "updateRecordingState").mockImplementation(() => {
      states.push([userMedia.isRecording(), userMedia.isPaused()]);
    });
    userMedia.init(stream, ready, onAudio, failed);

    userMedia.record();
    userMedia.pause();
    userMedia.resume();

    expect(states).toEqual([
      [true, false],
      [true, true],
      [true, false],
    ]);
  });

  it("waits for metadata before validating initially unknown dimensions", () => {
    const videoElement = document.createElement("video");
    const videoTrack = {
      enabled: true,
      getCapabilities: () => ({ frameRate: { max: 30, min: 1 } }),
      kind: "video",
      label: "Built-in Camera",
      muted: false,
      readyState: "live",
    } as unknown as MediaStreamTrack;
    const stream = {
      active: true,
      getVideoTracks: () => [videoTrack],
    } as unknown as MediaStream;
    const recorder = {
      getRawVisualUserMedia: () => videoElement,
    } as unknown as Recorder;
    const userMedia = new UserMedia(recorder, mergeWithDefaultOptions());
    const readyCallback = vi.fn();
    const endedEarlyCallback = vi.fn();

    vi.spyOn(videoElement, "load").mockImplementation(() => undefined);
    vi.spyOn(videoElement, "play").mockResolvedValue();

    userMedia.init(stream, readyCallback, vi.fn(), endedEarlyCallback);

    videoElement.dispatchEvent(new Event("playing"));

    Object.defineProperties(videoElement, {
      videoWidth: { configurable: true, value: 320 },
      videoHeight: { configurable: true, value: 240 },
    });
    videoElement.dispatchEvent(new Event("loadedmetadata"));

    expect([endedEarlyCallback.mock.calls, readyCallback.mock.calls]).toEqual([[], [[]]]);
  });
});
