import type { ConnectionPhase } from "../../../api/websockets/RecorderStreamWriter";
import FakeWebSocket from "../../../api/websockets/stream/__tests__/FakeWebSocket";
import type { VideomailCommand } from "../../../types/command";
import type {
  VideomailCameraRecoveryFailedParams,
  VideomailErrorParams,
} from "../../../types/events/params";
import Browser from "../../../util/browser/Browser";
import VideomailError from "../../../util/error/VideomailError";
import mergeWithDefaultOptions from "../../../util/options/mergeWithDefaultOptions";
import type Visuals from "../../visuals";
import Recorder from "../recorder";
import type { RecorderLoop } from "../recorder/capture";
import type Replay from "../replay";
import UserMedia from "../userMedia";

interface RecorderInternals {
  // Set the phase; connected and connecting are derived from it.
  connectionPhase: ConnectionPhase;
  readonly connected: boolean;
  readonly connecting: boolean;
  blocking: boolean;
  emit: (
    event: "SUBMITTING" | "BLOCKING" | "INVISIBLE" | "VISIBLE" | "SWITCH_FACING_MODE",
  ) => void;
  key?: string;
  stream?: {
    destroyed: boolean;
    write(buffer: Uint8Array, onFlushed?: () => void): boolean;
    destroy(): void;
    getDiagnostics?(): unknown;
    // From 0 to 1, where backpressure stops capture. Frames shrink as it rises.
    getSendBufferFill?(): number;
  };
  streamBackpressured: boolean;
  mediaTransmissionStarted: boolean;
  recordingTransportFailed: boolean;
  recordingActive: boolean;
  framesCount: number;
  samplesCount: number;
  recordingAudioSampleRate?: number;
  confirmedFrameNumber: number;
  canvas?: HTMLCanvasElement;
  ctx?: CanvasRenderingContext2D | null;
  // Settles once the frame in flight was sent or dropped, so a test can wait for it.
  frameEncoding?: Promise<void>;
  // False asks the frame loop to try again on its next tick.
  draw: (deltaTime: number, elapsedTime: number) => boolean;
  writeStream(buffer: Buffer): void;
  executeCommand(command: VideomailCommand): void;
  onAudioSample(pcmBytes: Uint8Array): void;
  handleStreamDrain(stream: {
    destroyed: boolean;
    write(buffer: Uint8Array, onFlushed?: () => void): boolean;
  }): void;
  handleStreamClose(url2Connect: string): void;
  handleStreamError(url2Connect: string, err: unknown): void;
  preview(args: { key: string; duration: number }): void;
  connectingStartedAt?: number;
  handleConnectionFailure(params: {
    url2Connect: string;
    cause: "timeout" | "closed" | "error";
  }): void;
  initSocket(cb?: () => void): void;
  failConnection(params: {
    url2Connect: string;
    cause: "timeout" | "closed" | "error";
  }): void;
  lastCloseEvent?: { code: number; reason: string; wasClean: boolean };
  lastSocketError?: Record<string, unknown>;
  reconnecting: boolean;
  submitting: boolean;
  userMediaLoaded?: boolean;
  userMediaLoading: boolean;
  connectionOpenedAt?: number;
  closeIdleConnection(reason: string): void;
  userMediaErrorCallback(err: Error, constraints: MediaStreamConstraints): void;
  loadUserMedia(): void;
  loadGenuineUserMedia(): void;
  onUserMediaReady(): void;
  getIntervalSum(): number;
  getAvgFps(): number | undefined;
  userMedia?: UserMedia;
  loop?: Pick<RecorderLoop, "dispose" | "isRunning" | "start" | "stop">;
}

function createFixture() {
  const element = document.createElement("div");
  const limitWidth = vi.fn((width) => ({ unit: "px", value: width }));
  const checkTimer = vi.fn<(elapsedTime: number) => void>();
  const stop = vi.fn<Visuals["stop"]>();
  const visuals = {
    appendChild: (child: HTMLElement) => element.appendChild(child),
    checkTimer,
    getElement: () => element,
    getRatio: vi.fn(() => 0.75),
    isNotifying: vi.fn(() => false),
    limitHeight: vi.fn((height) => ({ unit: "px", value: height })),
    limitWidth,
    stop,
  } as unknown as Visuals;
  const resetReplay = vi.fn();
  const replay = {
    getVideoType: vi.fn(() => "webm"),
    reset: resetReplay,
  } as unknown as Replay;
  const options = mergeWithDefaultOptions({
    loadUserMediaOnRecord: true,
    video: { height: 300, stretch: true, width: 400 },
  });
  const recorder = new Recorder(visuals, replay, options);
  stop.mockImplementation((params) => {
    recorder.stop(params);
  });

  return {
    checkTimer,
    element,
    limitWidth,
    options,
    recorder,
    replay,
    resetReplay,
    stop,
    visuals,
  };
}

function buildWithoutConnecting(recorder: Recorder) {
  (recorder as unknown as RecorderInternals).connectionPhase = "connected";
  recorder.build();
}

function recordFrames(width = 320, height = 240) {
  const fixture = createFixture();
  const { recorder, options } = fixture;
  buildWithoutConnecting(recorder);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = { drawImage: vi.fn() };
  vi.spyOn(canvas, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const userMedia = new UserMedia(recorder, options);
  vi.spyOn(userMedia, "createCanvas").mockReturnValue(canvas);
  vi.spyOn(userMedia, "record").mockImplementation(() => undefined);
  vi.spyOn(userMedia, "stop").mockImplementation(() => undefined);
  const internals = recorder as unknown as RecorderInternals;
  internals.userMedia = userMedia;
  internals.userMediaLoaded = true;
  internals.loop = {
    isRunning: vi.fn(() => false),
    start: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  recorder.record();
  return { ...fixture, canvas, context, userMedia };
}

function prepareFrameCapture({
  canvas,
  recorder,
  userMedia,
}: ReturnType<typeof recordFrames>) {
  const internals = recorder as unknown as RecorderInternals;
  const encodings: {
    callback: BlobCallback;
    type: string | undefined;
    quality: number | undefined;
  }[] = [];
  const writes: Buffer[] = [];

  vi.spyOn(canvas, "toBlob").mockImplementation((callback, type, quality) => {
    encodings.push({ callback, type, quality });
  });
  vi.spyOn(userMedia, "getRawVisuals").mockReturnValue(document.createElement("video"));
  vi.spyOn(userMedia, "isPaused").mockReturnValue(false);

  const stream = {
    destroyed: false,
    destroy: vi.fn(),
    write: vi.fn((buffer: Buffer, callback?: () => void) => {
      writes.push(Buffer.from(buffer));
      callback?.();
      return true;
    }),
    // An upload that keeps up, unless a test says otherwise.
    getSendBufferFill: vi.fn(() => 0),
  };
  internals.stream = stream;

  return { encodings, internals, stream, writes };
}

// Fresh canvases the recorder swaps in get the same stand-ins as the take's first one.
function prepareFreshCanvases(
  { context }: Pick<ReturnType<typeof recordFrames>, "context">,
  encodings: ReturnType<typeof prepareFrameCapture>["encodings"],
) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (callback, type, quality) => {
      encodings.push({ callback, type, quality });
    },
  );
}

async function flushFrameEncoding() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// Stands in for the recorder's SocketStream. write() decides whether the socket keeps up.
function createFakeStream(
  write: (buffer: Uint8Array, onFlushed?: () => void) => boolean = () => true,
) {
  const stream = {
    destroyed: false,
    destroy: vi.fn(() => {
      stream.destroyed = true;
    }),
    write: vi.fn(write),
    getDiagnostics: vi.fn(() => ({ readyState: 1 })),
    getSendBufferFill: vi.fn(() => 0),
  };

  return stream;
}

// Every WebSocket the recorder opens becomes a FakeWebSocket the test can drive.
function stubWebSockets() {
  const sockets: FakeWebSocket[] = [];

  vi.stubGlobal(
    "WebSocket",
    class extends FakeWebSocket {
      public constructor() {
        super();
        sockets.push(this);
      }
    },
  );

  return sockets;
}

function createRecoveryFixture() {
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const fixture = recordFrames();
  vi.spyOn(fixture.userMedia, "stop").mockRestore();
  fixture.options.reportErrors = false;
  const internals = fixture.recorder as unknown as RecorderInternals;
  const loop = internals.loop;
  if (!loop) {
    throw new Error("Expected a recorder loop");
  }
  const stoppedTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stoppedTrack }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(() => Promise.resolve(stream));
  vi.stubGlobal("navigator", {
    userAgent: navigator.userAgent,
    mediaDevices: {
      getUserMedia,
      getSupportedConstraints: () => ({}),
    },
  });
  const live = vi.spyOn(fixture.userMedia, "hasLiveStream").mockReturnValue(false);
  const restorePlayback = vi
    .spyOn(fixture.userMedia, "restorePlayback")
    .mockResolvedValue();
  const initialize = vi
    .spyOn(fixture.userMedia, "init")
    .mockImplementation((_stream, ready) => {
      live.mockReturnValue(true);
      ready();
    });
  fixture.recorder.pause();
  vi.mocked(loop.start).mockClear();

  return {
    ...fixture,
    getUserMedia,
    initialize,
    internals,
    live,
    loop,
    restorePlayback,
    stoppedTrack,
    stream,
  };
}

describe("Recorder", () => {
  const PREVIEW_KEY = "00000000-0000-6000-8000-000000000001";
  const CAMERA_STALL_WARNING = "Recorder: camera preview stalled; recovering.";

  afterEach(() => {
    if (vi.isFakeTimers()) {
      vi.clearAllTimers();
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("prepares muted inline autoplay before requesting the camera", () => {
    const { recorder, element } = createFixture();

    buildWithoutConnecting(recorder);

    expect(element.querySelector("video")).toMatchObject({
      muted: true,
      defaultMuted: true,
      autoplay: true,
      playsInline: true,
    });
  });

  it("fits the live camera into the configured frame without sizing from metadata", () => {
    const { recorder, element, options } = createFixture();
    options.video.stretch = false;

    buildWithoutConnecting(recorder);

    expect(element.querySelector("video")).toMatchObject({
      style: { width: "100%", height: "100%" },
    });
  });

  it("initializes a lazy silent camera without starting a recording", async () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const userMedia = internals.userMedia;
    if (!userMedia) {
      throw new Error("Expected the lazy camera to be built.");
    }
    const live = vi.spyOn(userMedia, "hasLiveStream").mockReturnValue(false);
    const mediaStream = {
      getTracks: () => [{ stop: vi.fn() }],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValue(mediaStream);
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        getUserMedia,
        getSupportedConstraints: () => ({}),
      },
    });
    vi.spyOn(userMedia, "init").mockImplementation((_stream, ready) => {
      live.mockReturnValue(true);
      ready();
    });

    // This opens the first preview, rather than restoring an already-recorded take.
    const restored = await recorder.recoverCamera();

    expect({
      restored,
      hasRecordingLoop: Boolean(internals.loop),
      recording: recorder.isRecording(),
      audio: getUserMedia.mock.calls[0]?.[0]?.audio,
    }).toEqual({
      restored: true,
      hasRecordingLoop: true,
      recording: false,
      audio: false,
    });
  });

  it("stops a late initial camera stream after reset", async () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const userMedia = internals.userMedia;
    if (!userMedia) {
      throw new Error("Expected user media to be built.");
    }

    const pending = Promise.withResolvers<MediaStream>();
    const stoppedTrack = vi.fn();
    const stream = {
      getTracks: () => [{ stop: stoppedTrack }],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(() => pending.promise);
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        getUserMedia,
        getSupportedConstraints: () => ({}),
      },
    });
    const initialize = vi.spyOn(userMedia, "init");
    internals.loadUserMedia();
    recorder.reset();
    pending.resolve(stream);
    await pending.promise;

    expect({
      requests: getUserMedia.mock.calls.length,
      initialized: initialize.mock.calls.length,
      stopped: stoppedTrack.mock.calls.length,
      loading: internals.userMediaLoading,
    }).toEqual({ requests: 1, initialized: 0, stopped: 1, loading: false });
  });

  // A first launch on iOS asks for camera and microphone, and some people read slowly.
  it("keeps waiting for a slow Allow and uses its late camera stream", async () => {
    vi.useFakeTimers();
    const { recorder, options } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const userMedia = internals.userMedia;
    if (!userMedia) {
      throw new Error("Expected user media to be built.");
    }

    const pending = Promise.withResolvers<MediaStream>();
    const stoppedTrack = vi.fn();
    const stream = {
      getTracks: () => [{ stop: stoppedTrack }],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(() => pending.promise);
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        getUserMedia,
        getSupportedConstraints: () => ({}),
      },
    });
    const initialize = vi.spyOn(userMedia, "init").mockImplementation(() => undefined);
    const waiting = vi.fn();
    recorder.on("WAITING_FOR_WEBCAM_PERMISSION", waiting);
    internals.loadUserMedia();

    await vi.advanceTimersByTimeAsync(options.timeouts.userMedia);
    pending.resolve(stream);
    await pending.promise;

    expect({
      waiting: waiting.mock.calls.length,
      initialized: initialize.mock.calls.length,
      stopped: stoppedTrack.mock.calls.length,
    }).toEqual({ waiting: 1, initialized: 1, stopped: 0 });
  });

  it("gives up on a camera request that never gets an answer", async () => {
    vi.useFakeTimers();
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    vi.stubGlobal("navigator", {
      userAgent: navigator.userAgent,
      mediaDevices: {
        // A browser that never answers, e.g. with a camera that hangs.
        getUserMedia: vi.fn(() => Promise.withResolvers<MediaStream>().promise),
        getSupportedConstraints: () => ({}),
      },
    });
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.loadUserMedia();

    await vi.advanceTimersByTimeAsync(120_000);

    expect(reported.mock.calls[0]?.[0].err.message).toBe("Unable to access webcam");
  });

  it.each([
    ["granted", true],
    ["denied", false],
  ] as const)(
    "reports effective audio when microphone permission is %s",
    async (permission, audioEnabled) => {
      const { recorder, options } = createFixture();
      options.audio.followPermissions = true;
      options.audio.getPermission = () => Promise.resolve(permission);
      buildWithoutConnecting(recorder);
      const mediaStream = {
        getTracks: () => [],
        getAudioTracks: () =>
          audioEnabled ? [{ readyState: "live", enabled: true }] : [],
      };
      vi.stubGlobal("navigator", {
        userAgent: navigator.userAgent,
        mediaDevices: {
          getUserMedia: vi.fn(() => Promise.resolve(mediaStream)),
          getSupportedConstraints: () => ({}),
        },
      });
      vi.spyOn(UserMedia.prototype, "hasLiveStream").mockReturnValue(true);
      vi.spyOn(UserMedia.prototype, "init").mockImplementation((_stream, ready) => {
        ready();
      });
      const onReady = vi.fn();
      recorder.on("USER_MEDIA_READY", onReady);

      await recorder.recoverCamera();

      expect(onReady).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ audioEnabled }),
      );
    },
  );

  it("keeps the active capture loop when media reports ready during a take", () => {
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    const loop = internals.loop;

    internals.recordingActive = true;
    internals.framesCount = 115;
    internals.onUserMediaReady();

    expect({
      loopChanged: internals.loop !== loop,
      framesCount: internals.framesCount,
    }).toEqual({
      loopChanged: false,
      framesCount: 115,
    });
  });

  it("includes WebSocket backpressure in the measured recording FPS", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    let running = true;
    internals.loop = {
      isRunning: () => running,
      start: () => {
        running = true;
      },
      stop: () => {
        running = false;
      },
      dispose: vi.fn(),
    };
    const stream = createFakeStream(() => false);
    internals.stream = stream;
    internals.framesCount = 145;
    clock.mockReturnValue(100);
    internals.writeStream(Buffer.from("frame"));
    clock.mockReturnValue(14_592);
    internals.handleStreamDrain(stream);

    expect({
      elapsedTime: internals.getIntervalSum(),
      fps: internals.getAvgFps(),
    }).toEqual({ elapsedTime: 14_592, fps: (145 / 14_592) * 1000 });
  });

  it("excludes an explicit pause from the recording clock", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const { recorder, userMedia } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    vi.spyOn(userMedia, "hasLiveStream").mockReturnValue(true);
    clock.mockReturnValue(1000);
    recorder.pause();
    clock.mockReturnValue(6000);
    recorder.resume();
    clock.mockReturnValue(7000);

    expect(internals.getIntervalSum()).toBe(2000);
  });

  it("does not reset timing when Record is called again during a take", () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    clock.mockReturnValue(1000);
    recorder.record();
    clock.mockReturnValue(2000);

    expect(internals.getIntervalSum()).toBe(2000);
  });

  it("uses asynchronous format fallback and preserves frame metadata", async () => {
    const fixture = recordFrames();
    const { canvas, context, options, recorder } = fixture;
    const { encodings, internals, writes } = prepareFrameCapture(fixture);
    const toDataUrl = vi.spyOn(canvas, "toDataURL");

    internals.draw(0, 0);
    internals.draw(0, 0);

    const firstEncoding = encodings[0];
    if (!firstEncoding) {
      throw new Error("Expected the first image encoding request");
    }
    firstEncoding.callback(new Blob(["unsupported"], { type: "image/png" }));
    await flushFrameEncoding();

    const fallbackEncoding = encodings[1];
    if (!fallbackEncoding) {
      throw new Error("Expected the JPEG fallback encoding request");
    }
    fallbackEncoding.callback(new Blob(["jpeg-frame"], { type: "image/jpeg" }));
    await flushFrameEncoding();

    expect({
      encodingTypes: encodings.map(({ type }) => type),
      encodingQualities: encodings.map(({ quality }) => quality),
      frameBytes: writes[0]?.toString(),
      framesCount: internals.framesCount,
      drawCalls: context.drawImage.mock.calls.length,
      toDataUrlCalls: toDataUrl.mock.calls.length,
      expectedQuality: options.image.quality,
      recordingDimensions: recorder.getRecordingDimensions(),
    }).toEqual({
      encodingTypes: ["image/webp", "image/jpeg"],
      encodingQualities: [options.image.quality, options.image.quality],
      frameBytes: 'jpeg-frame{"frameNumber":1}',
      framesCount: 1,
      drawCalls: 1,
      toDataUrlCalls: 0,
      expectedQuality: options.image.quality,
      recordingDimensions: { width: 320, height: 240 },
    });
  });

  // Safari answers WebP requests with PNG. Paying for that throwaway PNG once is enough.
  it("asks for the fallback image type straight away after the browser returned another format", async () => {
    const fixture = recordFrames();
    const { encodings, internals } = prepareFrameCapture(fixture);

    internals.draw(0, 0);
    encodings[0]?.callback(new Blob(["unsupported"], { type: "image/png" }));
    await flushFrameEncoding();
    encodings[1]?.callback(new Blob(["jpeg-frame"], { type: "image/jpeg" }));
    await internals.frameEncoding;
    internals.draw(0, 0);

    expect(encodings.map(({ type }) => type)).toEqual([
      "image/webp",
      "image/jpeg",
      "image/jpeg",
    ]);
  });

  it("keeps asking for the preferred image type after a frame failed without an answer", async () => {
    const fixture = recordFrames();
    const { encodings, internals } = prepareFrameCapture(fixture);

    internals.draw(0, 0);
    encodings[0]?.callback(null);
    await flushFrameEncoding();
    encodings[1]?.callback(new Blob(["jpeg-frame"], { type: "image/jpeg" }));
    await internals.frameEncoding;
    internals.draw(0, 0);

    expect(encodings.map(({ type }) => type)).toEqual([
      "image/webp",
      "image/jpeg",
      "image/webp",
    ]);
  });

  /*
   * iOS 27 can lose a canvas' backing store, e.g. behind its full-screen screenshot
   * preview. Every toBlob() on that canvas then hands back null, whatever the type.
   */
  describe("frames without a picture", () => {
    // A take whose frames all come back without a picture, one per time given to dropFramesAt().
    function captureWithoutPictures() {
      vi.useFakeTimers();
      let nowMs = 0;
      vi.spyOn(performance, "now").mockImplementation(() => nowMs);
      const fixture = recordFrames();
      // One type, so every frame asks toBlob() once.
      fixture.options.image.types = ["jpeg"];
      const { recorder, userMedia } = fixture;
      const { encodings, internals } = prepareFrameCapture(fixture);
      prepareFreshCanvases(fixture, encodings);
      vi.spyOn(userMedia, "hasLiveStream").mockReturnValue(true);
      const notices = vi.fn<(params: VideomailCameraRecoveryFailedParams) => void>();
      const pauses = vi.fn();
      const errors = vi.fn();
      recorder.on("CAMERA_RECOVERY_FAILED", notices);
      recorder.on("PAUSED", pauses);
      recorder.on("ERROR", errors);

      async function dropFramesAt(times: number[]) {
        const [time, ...laterTimes] = times;

        if (time === undefined) {
          return;
        }

        nowMs = time;
        internals.draw(0, 0);
        encodings.at(-1)?.callback(null);
        await internals.frameEncoding;
        await dropFramesAt(laterTimes);
      }

      return { dropFramesAt, errors, internals, notices, pauses, recorder };
    }

    it("drops the frame and sends the next one from a fresh canvas", async () => {
      const fixture = recordFrames();
      const { canvas, recorder } = fixture;
      const { encodings, internals, writes } = prepareFrameCapture(fixture);
      prepareFreshCanvases(fixture, encodings);
      const errors = vi.fn();
      recorder.on("ERROR", errors);

      internals.draw(0, 0);
      encodings[0]?.callback(null);
      await flushFrameEncoding();
      encodings[1]?.callback(null);
      await internals.frameEncoding;
      const freshCanvas = internals.canvas;
      internals.draw(0, 0);
      encodings[2]?.callback(new Blob(["fresh-frame"], { type: "image/webp" }));
      await internals.frameEncoding;

      expect({
        errors: errors.mock.calls.length,
        swapped: freshCanvas !== canvas,
        oldCanvasSize: [canvas.width, canvas.height],
        freshCanvasSize: [freshCanvas?.width, freshCanvas?.height],
        writtenFrames: writes.map((buffer) => buffer.toString()),
      }).toEqual({
        errors: 0,
        swapped: true,
        oldCanvasSize: [0, 0],
        freshCanvasSize: [320, 240],
        writtenFrames: ['fresh-frame{"frameNumber":1}'],
      });
    });

    // An ERROR on every frame, 18 a second, kept phones vibrating non-stop.
    it("pauses the take once, keeping it, after three seconds", async () => {
      const { dropFramesAt, errors, internals, notices, pauses } =
        captureWithoutPictures();

      await dropFramesAt([0, 1000, 2000, 2999]);
      const pausesWithinThreeSeconds = pauses.mock.calls.length;
      await dropFramesAt([3000]);

      expect({
        pausesWithinThreeSeconds,
        pauses: pauses.mock.calls.length,
        notices: notices.mock.calls.map(([{ err }]) => err.message),
        errors: errors.mock.calls.length,
        takeKept: internals.recordingActive,
      }).toEqual({
        pausesWithinThreeSeconds: 0,
        pauses: 1,
        notices: ["Failed to extract webcam data."],
        errors: 0,
        takeKept: true,
      });
    });

    it("gives a resumed take another three seconds", async () => {
      const { dropFramesAt, pauses, recorder } = captureWithoutPictures();
      await dropFramesAt([0, 3000]);
      recorder.resume();

      await dropFramesAt([10_000]);
      const pausesAfterResume = pauses.mock.calls.length;
      await dropFramesAt([13_000]);

      expect({ pausesAfterResume, pauses: pauses.mock.calls.length }).toEqual({
        pausesAfterResume: 1,
        pauses: 2,
      });
    });

    // Not a missing picture: every type answered with another format, so it's about formats.
    it("still reports image types the browser can't encode at all", async () => {
      const fixture = recordFrames();
      fixture.options.image.types = ["webp"];
      const { encodings, internals } = prepareFrameCapture(fixture);
      const errors = vi.fn<(params: VideomailErrorParams) => void>();
      fixture.recorder.on("ERROR", errors);

      internals.draw(0, 0);
      encodings[0]?.callback(new Blob(["unsupported"], { type: "image/png" }));
      await internals.frameEncoding;

      expect(
        errors.mock.calls.map(
          ([{ exc }]) => exc instanceof VideomailError && exc.explanation,
        ),
      ).toEqual(["The browser could not encode a frame as image/webp."]);
    });
  });

  // A busy encoder used to cost a whole frame interval. Now the loop asks again next tick.
  it("asks the frame loop to retry while the previous frame is still encoding", () => {
    const fixture = recordFrames();
    const { internals } = prepareFrameCapture(fixture);

    internals.draw(0, 0);

    expect(internals.draw(0, 0)).toBe(false);
  });

  // Turning a phone swaps the camera's width and height in the middle of a take.
  it("fits a turned camera picture into the take's frame instead of squeezing it", () => {
    const fixture = recordFrames(224, 300);
    const { context, userMedia } = fixture;
    const { internals } = prepareFrameCapture(fixture);
    const turnedVideo = document.createElement("video");
    Object.defineProperties(turnedVideo, {
      videoWidth: { value: 640 },
      videoHeight: { value: 480 },
    });
    vi.spyOn(userMedia, "getRawVisuals").mockReturnValue(turnedVideo);
    // Black bars need fillRect(), which the minimal test context lacks.
    Object.assign(context, { fillRect: vi.fn() });

    internals.draw(0, 0);

    expect(context.drawImage).toHaveBeenCalledWith(turnedVideo, 0, 66, 224, 168);
  });

  describe("timing image encodes", () => {
    // At the default 15 fps, a frame interval is 67 ms, and half of it 33 ms.
    const SLOW_ENCODE_MS = 100;
    const FAST_ENCODE_MS = 10;
    // Two seconds of SLOW_ENCODE_MS encodes, so the slowness lasts long enough to count.
    const FRAMES_TO_JUDGE = 20;

    function repeatEncodeTime(frames: number, encodeMs: number) {
      return Array.from({ length: frames }, () => encodeMs);
    }

    // Encodes a frame per encode time, then returns the type the next frame asks for.
    async function getTypeAfterEncodes(encodeTimesMs: number[], types?: string[]) {
      let nowMs = 0;
      vi.spyOn(performance, "now").mockImplementation(() => nowMs);
      const fixture = recordFrames();
      if (types) {
        fixture.options.image.types = types;
      }
      const { encodings, internals } = prepareFrameCapture(fixture);

      // One frame after the other, as capture only ever encodes one frame at a time.
      async function encodeFrames([encodeMs, ...laterEncodeTimesMs]: number[]) {
        if (encodeMs === undefined) {
          return;
        }

        internals.draw(0, 0);
        nowMs += encodeMs;
        const encoding = encodings.at(-1);
        encoding?.callback(new Blob(["frame"], { type: encoding.type ?? "" }));
        await internals.frameEncoding;
        await encodeFrames(laterEncodeTimesMs);
      }

      await encodeFrames(encodeTimesMs);
      internals.draw(0, 0);

      return encodings.at(-1)?.type;
    }

    it("moves on to JPEG once WebP encodes too slowly for the frame rate", async () => {
      await expect(
        getTypeAfterEncodes(repeatEncodeTime(FRAMES_TO_JUDGE, SLOW_ENCODE_MS)),
      ).resolves.toBe("image/jpeg");
    });

    it("stays on WebP while it encodes fast enough", async () => {
      await expect(
        getTypeAfterEncodes(repeatEncodeTime(FRAMES_TO_JUDGE, FAST_ENCODE_MS)),
      ).resolves.toBe("image/webp");
    });

    // A screenshot or a notification sliding in: about a second of slow encodes, then fast again.
    it("stays on WebP through a short hiccup", async () => {
      const encodeTimesMs = [
        ...repeatEncodeTime(FRAMES_TO_JUDGE, FAST_ENCODE_MS),
        ...repeatEncodeTime(FRAMES_TO_JUDGE / 2, SLOW_ENCODE_MS),
        ...repeatEncodeTime(FRAMES_TO_JUDGE, FAST_ENCODE_MS),
      ];

      await expect(getTypeAfterEncodes(encodeTimesMs)).resolves.toBe("image/webp");
    });

    // Skipping the only type would leave nothing to encode with at all.
    it("keeps the last image type, however slow it is", async () => {
      await expect(
        getTypeAfterEncodes(repeatEncodeTime(FRAMES_TO_JUDGE, SLOW_ENCODE_MS), ["webp"]),
      ).resolves.toBe("image/webp");
    });

    /*
     * From an error report: an iPhone screenshot slowed JPEG down, so frames moved on to
     * WebP. Safari answers WebP with PNG, which left no type, and every frame failed with
     * "could not encode a frame as image/jpeg or image/webp".
     */
    describe("when the next type can't encode after a slow one", () => {
      // Takes JPEG first, as the Videomail app does, and answers like Safari.
      function recordLikeSafari() {
        let nowMs = 0;
        vi.spyOn(performance, "now").mockImplementation(() => nowMs);
        const fixture = recordFrames();
        fixture.options.image.types = ["jpeg", "webp"];
        const { encodings, internals, writes } = prepareFrameCapture(fixture);
        const errors = vi.fn();
        fixture.recorder.on("ERROR", errors);
        let answeredEncodes = 0;

        // Answers every encode a frame asks for, each taking SLOW_ENCODE_MS.
        async function answerEncodes() {
          const encoding = encodings[answeredEncodes];

          if (!encoding) {
            await internals.frameEncoding;
            return;
          }

          answeredEncodes++;
          nowMs += SLOW_ENCODE_MS;
          const answerType =
            encoding.type === "image/webp" ? "image/png" : (encoding.type ?? "");
          encoding.callback(new Blob(["frame"], { type: answerType }));
          await flushFrameEncoding();
          await answerEncodes();
        }

        async function captureFrames(remainingFrames: number) {
          if (remainingFrames === 0) {
            return;
          }

          internals.draw(0, 0);
          await answerEncodes();
          await captureFrames(remainingFrames - 1);
        }

        return { captureFrames, encodings, errors, writes };
      }

      it("goes back to the slow type within the same frame, instead of failing it", async () => {
        const { captureFrames, encodings, errors, writes } = recordLikeSafari();

        await captureFrames(FRAMES_TO_JUDGE + 1);

        expect({
          errors: errors.mock.calls.length,
          sentFrames: writes.length,
          lastFrameTypes: encodings.slice(FRAMES_TO_JUDGE).map(({ type }) => type),
        }).toEqual({
          errors: 0,
          sentFrames: FRAMES_TO_JUDGE + 1,
          lastFrameTypes: ["image/webp", "image/jpeg"],
        });
      });

      // Swinging back to WebP each time would cost a throwaway PNG on every swing.
      it("stays on the slow type for good", async () => {
        const { captureFrames, encodings, writes } = recordLikeSafari();

        await captureFrames(FRAMES_TO_JUDGE * 3);

        expect({
          webpRequests: encodings.filter(({ type }) => type === "image/webp").length,
          sentFrames: writes.length,
        }).toEqual({ webpRequests: 1, sentFrames: FRAMES_TO_JUDGE * 3 });
      });
    });
  });

  // Smaller frames let a slow upload keep up, rather than freezing the video.
  it("encodes frames at half the quality once the upload falls behind to backpressure", () => {
    const fixture = recordFrames();
    const { encodings, internals, stream } = prepareFrameCapture(fixture);
    stream.getSendBufferFill.mockReturnValue(1);

    internals.draw(0, 0);

    expect(encodings[0]?.quality).toBeCloseTo(fixture.options.image.quality / 2);
  });

  it("waits for the accepted frame before sending Stop", async () => {
    vi.useFakeTimers();
    const fixture = recordFrames();
    const { recorder, userMedia } = fixture;
    const { encodings, internals, writes } = prepareFrameCapture(fixture);
    vi.spyOn(userMedia, "pause").mockImplementation(() => undefined);

    internals.draw(0, 0);
    recorder.stop();
    await vi.advanceTimersByTimeAsync(60);
    const writesBeforeEncoding = writes.length;

    const encoding = encodings[0];
    if (!encoding) {
      throw new Error("Expected an image encoding request");
    }
    encoding.callback(new Blob(["last-frame"], { type: "image/webp" }));
    await flushFrameEncoding();

    expect({
      writesBeforeEncoding,
      frameBytes: writes[0]?.toString(),
      stopCommand: writes[1]?.toString().includes('"command":"stop"'),
      framesCount: internals.framesCount,
    }).toEqual({
      writesBeforeEncoding: 0,
      frameBytes: 'last-frame{"frameNumber":1}',
      stopCommand: true,
      framesCount: 1,
    });
  });

  it("discards a late frame after reset before encoding the next take", async () => {
    const fixture = recordFrames();
    const { canvas, context, recorder } = fixture;
    const { encodings, internals, writes } = prepareFrameCapture(fixture);

    internals.draw(0, 0);
    recorder.reset();
    internals.userMediaLoaded = true;
    internals.recordingActive = true;
    internals.canvas = canvas;
    internals.ctx = context as unknown as CanvasRenderingContext2D;
    internals.draw(0, 0);

    const firstEncoding = encodings[0];
    if (!firstEncoding) {
      throw new Error("Expected the first image encoding request");
    }
    firstEncoding.callback(new Blob(["old-frame"], { type: "image/webp" }));
    await flushFrameEncoding();
    internals.draw(0, 0);

    const nextEncoding = encodings[1];
    if (!nextEncoding) {
      throw new Error("Expected the next take's image encoding request");
    }
    nextEncoding.callback(new Blob(["new-frame"], { type: "image/webp" }));
    await flushFrameEncoding();

    expect({
      encodingRequests: encodings.length,
      writtenFrames: writes.map((buffer) => buffer.toString()),
      framesCount: internals.framesCount,
    }).toEqual({
      encodingRequests: 2,
      writtenFrames: ['new-frame{"frameNumber":1}'],
      framesCount: 1,
    });
  });

  it("freezes the take's clock immediately when Stop is pressed", () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    clock.mockReturnValue(2000);
    recorder.stop();
    clock.mockReturnValue(2060);

    expect(internals.getIntervalSum()).toBe(2000);
  });

  it("does not resume recording without a live camera stream", () => {
    vi.useFakeTimers();

    try {
      const { recorder } = recordFrames();
      recorder.pause();

      recorder.resume();

      expect(recorder.isPaused()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers the camera without resetting or resuming the paused take", async () => {
    const { recorder, internals, loop, canvas, resetReplay } = createRecoveryFixture();
    internals.framesCount = 42;
    internals.samplesCount = 17;
    internals.confirmedFrameNumber = 40;
    const resetsBefore = resetReplay.mock.calls.length;

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      paused: recorder.isPaused(),
      frames: internals.framesCount,
      samples: internals.samplesCount,
      confirmed: internals.confirmedFrameNumber,
      dimensions: recorder.getRecordingDimensions(),
      canvasWidth: canvas.width,
      loopStarts: vi.mocked(loop.start).mock.calls.length,
      previewResets: resetReplay.mock.calls.length - resetsBefore,
    }).toEqual({
      restored: true,
      paused: true,
      frames: 42,
      samples: 17,
      confirmed: 40,
      dimensions: { width: 320, height: 240 },
      canvasWidth: 320,
      loopStarts: 0,
      previewResets: 0,
    });
  });

  it("shares one camera request across repeated recovery calls", async () => {
    const { recorder, getUserMedia } = createRecoveryFixture();

    const first = recorder.recoverCamera();
    const second = recorder.recoverCamera();
    await first;

    expect({
      sameRequest: first === second,
      requests: getUserMedia.mock.calls.length,
    }).toEqual({ sameRequest: true, requests: 1 });
  });

  it("releases the old capture session before requesting its replacement", async () => {
    const { recorder, userMedia, getUserMedia } = createRecoveryFixture();
    const stop = vi.spyOn(userMedia, "stop");

    await recorder.recoverCamera();

    expect(stop).toHaveBeenCalledBefore(getUserMedia);
  });

  it("resumes the same running take after replacing live but frozen camera tracks", async () => {
    const { recorder, options, userMedia, live, getUserMedia, internals, loop } =
      createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    live.mockReturnValue(true);
    userMedia.resume();
    internals.framesCount = 42;
    internals.samplesCount = 17;

    const restored = await recorder.recoverCameraAfterStall();

    expect({
      restored,
      requests: getUserMedia.mock.calls.length,
      paused: recorder.isPaused(),
      frames: internals.framesCount,
      samples: internals.samplesCount,
      starts: vi.mocked(loop.start).mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      restored: true,
      requests: 1,
      paused: false,
      frames: 42,
      samples: 17,
      starts: 1,
      warnings: [[CAMERA_STALL_WARNING]],
    });
  });

  it("does not resume a recovery that went through the background", async () => {
    const { recorder, options, userMedia, live, getUserMedia, stream, internals, loop } =
      createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    live.mockReturnValue(true);
    userMedia.resume();
    const pending = Promise.withResolvers<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);

    const recovery = recorder.recoverCameraAfterStall();
    internals.emit("INVISIBLE");
    internals.emit("VISIBLE");
    pending.resolve(stream);
    const restored = await recovery;

    expect({
      restored,
      paused: recorder.isPaused(),
      starts: vi.mocked(loop.start).mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      restored: true,
      paused: true,
      starts: 0,
      warnings: [[CAMERA_STALL_WARNING]],
    });
  });

  it("limits repeated stalls to one automatic restart and keeps the take retryable", async () => {
    const { recorder, options, getUserMedia, internals } = createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    const failed = vi.fn();
    const fatal = vi.fn();
    recorder.on("CAMERA_RECOVERY_FAILED", failed);
    recorder.on("ERROR", fatal);
    internals.framesCount = 42;
    await recorder.recoverCameraAfterStall();

    const restored = await recorder.recoverCameraAfterStall();

    expect({
      restored,
      requests: getUserMedia.mock.calls.length,
      recoverable: failed.mock.calls.length,
      fatal: fatal.mock.calls.length,
      frames: internals.framesCount,
      paused: recorder.isPaused(),
      warnings: warn.mock.calls,
    }).toEqual({
      restored: false,
      requests: 1,
      recoverable: 1,
      fatal: 0,
      frames: 42,
      paused: true,
      warnings: [[CAMERA_STALL_WARNING]],
    });
  });

  it("allows an explicit recovery to reset the automatic retry budget", async () => {
    const { recorder, options, getUserMedia } = createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    await recorder.recoverCameraAfterStall();
    await recorder.recoverCameraAfterStall();
    await recorder.recoverCamera();

    await recorder.recoverCameraAfterStall();

    expect({
      requests: getUserMedia.mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      requests: 2,
      warnings: [[CAMERA_STALL_WARNING], [CAMERA_STALL_WARNING]],
    });
  });

  it("retries a separate interruption after stable playback without resuming a manual pause", async () => {
    const { recorder, options, getUserMedia, loop } = createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    await recorder.recoverCameraAfterStall();
    recorder.noteStableCameraPlayback();

    const restored = await recorder.recoverCameraAfterStall();

    expect({
      restored,
      requests: getUserMedia.mock.calls.length,
      paused: recorder.isPaused(),
      starts: vi.mocked(loop.start).mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      restored: true,
      requests: 2,
      paused: true,
      starts: 0,
      warnings: [[CAMERA_STALL_WARNING], [CAMERA_STALL_WARNING]],
    });
  });

  it("gives a fresh camera request its own automatic retry budget", async () => {
    const { recorder, options, getUserMedia, internals } = createRecoveryFixture();
    const warn = vi.spyOn(options.logger, "warn").mockImplementation(() => undefined);
    await recorder.recoverCameraAfterStall();
    await recorder.recoverCameraAfterStall();

    internals.loadGenuineUserMedia();
    await Promise.resolve();
    await recorder.recoverCameraAfterStall();

    expect({
      requests: getUserMedia.mock.calls.length,
      warnings: warn.mock.calls,
    }).toEqual({
      requests: 3,
      warnings: [[CAMERA_STALL_WARNING], [CAMERA_STALL_WARNING]],
    });
  });

  it("never replaces an unsent preview after a stale stall callback", async () => {
    const { recorder, getUserMedia, internals } = createRecoveryFixture();
    internals.key = PREVIEW_KEY;

    const restored = await recorder.recoverCameraAfterStall();

    expect({ restored, requests: getUserMedia.mock.calls.length }).toEqual({
      restored: false,
      requests: 0,
    });
  });

  it("pauses an interrupted active take before reopening its camera", async () => {
    const { recorder, userMedia, loop } = createRecoveryFixture();
    userMedia.resume();

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      paused: recorder.isPaused(),
      starts: vi.mocked(loop.start).mock.calls.length,
    }).toEqual({ restored: true, paused: true, starts: 0 });
  });

  it("restores an idle camera without starting a recording", async () => {
    const { recorder, userMedia, internals, loop } = createRecoveryFixture();
    internals.recordingActive = false;
    userMedia.resume();

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      recording: internals.recordingActive,
      starts: vi.mocked(loop.start).mock.calls.length,
    }).toEqual({ restored: true, recording: false, starts: 0 });
  });

  it("does not reacquire a healthy camera", async () => {
    const { recorder, getUserMedia, live, restorePlayback } = createRecoveryFixture();
    live.mockReturnValue(true);

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      requests: getUserMedia.mock.calls.length,
      playback: restorePlayback.mock.calls.length,
      paused: recorder.isPaused(),
    }).toEqual({ restored: true, requests: 0, playback: 1, paused: true });
  });

  it("reports playback failure without reacquiring healthy camera tracks", async () => {
    const { recorder, getUserMedia, live, restorePlayback } = createRecoveryFixture();
    live.mockReturnValue(true);
    restorePlayback.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    const failed = vi.fn();
    recorder.on("CAMERA_RECOVERY_FAILED", failed);

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      requests: getUserMedia.mock.calls.length,
      errors: failed.mock.calls.length,
      paused: recorder.isPaused(),
    }).toEqual({ restored: false, requests: 0, errors: 1, paused: true });
  });

  it("waits for camera recovery after an explicit Resume request", async () => {
    const { recorder, getUserMedia, stream, loop } = createRecoveryFixture();
    const pending = Promise.withResolvers<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);

    recorder.resume();
    const pausedWhileWaiting = recorder.isPaused();
    pending.resolve(stream);
    await pending.promise;

    expect({
      pausedWhileWaiting,
      pausedAfterReady: recorder.isPaused(),
      loopStarts: vi.mocked(loop.start).mock.calls.length,
    }).toEqual({ pausedWhileWaiting: true, pausedAfterReady: false, loopStarts: 1 });
  });

  it("waits for media initialization even when the new tracks are already live", async () => {
    const { recorder, initialize, live, loop } = createRecoveryFixture();
    const initialization: { ready?: () => void } = {};
    initialize.mockImplementation((_stream, ready) => {
      live.mockReturnValue(true);
      initialization.ready = ready;
    });

    const recovery = recorder.recoverCamera();
    await Promise.resolve();
    recorder.resume();
    const startsBeforeReady = vi.mocked(loop.start).mock.calls.length;
    initialization.ready?.();
    await recovery;

    expect({
      startsBeforeReady,
      startsAfterReady: vi.mocked(loop.start).mock.calls.length,
    }).toEqual({ startsBeforeReady: 0, startsAfterReady: 1 });
  });

  it("rejects a changed audio sample rate without losing the original PCM metadata", async () => {
    const { recorder, internals, userMedia } = createRecoveryFixture();
    internals.recordingAudioSampleRate = 48_000;
    internals.samplesCount = 17;
    vi.spyOn(userMedia, "getAudioSampleRate").mockReturnValue(44_100);

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      paused: recorder.isPaused(),
      sampleRate: recorder.getAudioSampleRate(),
      samples: internals.samplesCount,
    }).toEqual({ restored: false, paused: true, sampleRate: 48_000, samples: 17 });
  });

  it("reports denied permissions without resetting the captured take", async () => {
    const { recorder, getUserMedia, internals } = createRecoveryFixture();
    internals.framesCount = 42;
    internals.samplesCount = 17;
    getUserMedia.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    const failed = vi.fn();
    const fatal = vi.fn();
    recorder.on("CAMERA_RECOVERY_FAILED", failed);
    recorder.on("ERROR", fatal);

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      paused: recorder.isPaused(),
      frames: internals.framesCount,
      samples: internals.samplesCount,
      recoverableErrors: failed.mock.calls.length,
      fatalErrors: fatal.mock.calls.length,
    }).toEqual({
      restored: false,
      paused: true,
      frames: 42,
      samples: 17,
      recoverableErrors: 1,
      fatalErrors: 0,
    });
  });

  it("allows a camera retry after permission failure", async () => {
    const { recorder, getUserMedia, stream } = createRecoveryFixture();
    getUserMedia.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));

    await recorder.recoverCamera();
    getUserMedia.mockResolvedValue(stream);
    const restored = await recorder.recoverCamera();

    expect({ restored, requests: getUserMedia.mock.calls.length }).toEqual({
      restored: true,
      requests: 2,
    });
  });

  it.each(["pause", "stop", "reset", "unload", "submission", "blocking"])(
    "stops a late camera stream after %s cancels recovery",
    async (action) => {
      const { recorder, getUserMedia, stream, initialize, stoppedTrack, internals } =
        createRecoveryFixture();
      const pending = Promise.withResolvers<MediaStream>();
      getUserMedia.mockReturnValue(pending.promise);

      const recovery = recorder.recoverCamera();
      if (action === "pause") {
        recorder.pause();
      }
      if (action === "stop") {
        recorder.stop();
      }
      if (action === "reset") {
        recorder.reset();
      }
      if (action === "unload") {
        recorder.unload();
      }
      if (action === "submission") {
        internals.emit("SUBMITTING");
      }
      if (action === "blocking") {
        internals.emit("BLOCKING");
      }
      pending.resolve(stream);
      await pending.promise;
      const restored = await recovery;

      expect({
        restored,
        attached: initialize.mock.calls.length,
        stopped: stoppedTrack.mock.calls.length,
      }).toEqual({ restored: false, attached: 0, stopped: 1 });
    },
  );

  it("times out camera recovery and stops a stream that arrives later", async () => {
    const { recorder, options, getUserMedia, stream, stoppedTrack } =
      createRecoveryFixture();
    const pending = Promise.withResolvers<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);

    const recovery = recorder.recoverCamera();
    await vi.advanceTimersByTimeAsync(options.timeouts.userMedia);
    const restored = await recovery;
    pending.resolve(stream);
    await pending.promise;

    expect({
      restored,
      paused: recorder.isPaused(),
      stopped: stoppedTrack.mock.calls.length,
    }).toEqual({ restored: false, paused: true, stopped: 1 });
  });

  it("leaves an unsent preview untouched without requesting the camera", async () => {
    const { recorder, internals, getUserMedia } = createRecoveryFixture();
    internals.key = PREVIEW_KEY;

    const restored = await recorder.recoverCamera();

    expect({
      restored,
      key: internals.key,
      requests: getUserMedia.mock.calls.length,
    }).toEqual({ restored: false, key: PREVIEW_KEY, requests: 0 });
  });

  it("does not request the camera during submission", async () => {
    const { recorder, internals, getUserMedia } = createRecoveryFixture();
    internals.submitting = true;

    const restored = await recorder.recoverCamera();

    expect({ restored, requests: getUserMedia.mock.calls.length }).toEqual({
      restored: false,
      requests: 0,
    });
  });

  it("retains captured frame dimensions after the camera and canvas are reset", () => {
    const { recorder } = recordFrames();

    recorder.reset();

    expect(recorder.getRecordingDimensions()).toEqual({ width: 320, height: 240 });
  });

  it("retains portrait frame dimensions without assuming a landscape ratio", () => {
    const { recorder } = recordFrames(240, 320);

    recorder.reset();

    expect(recorder.getRecordingDimensions()).toEqual({ width: 240, height: 320 });
  });

  it("does not expose mutable captured frame dimensions", () => {
    const { recorder } = recordFrames();
    const dimensions = recorder.getRecordingDimensions();
    if (!dimensions) {
      throw new Error("Expected recorded frame dimensions");
    }
    dimensions.height = 863;

    expect(recorder.getRecordingDimensions()).toEqual({ width: 320, height: 240 });
  });

  it("clears captured dimensions when the recorder is unloaded", () => {
    const { recorder } = recordFrames();

    recorder.unload();

    expect(recorder.getRecordingDimensions()).toBeUndefined();
  });

  it("closes the WebSocket when unloaded during submission", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const destroy = vi.fn();
    buildWithoutConnecting(recorder);
    internals.stream = {
      destroyed: false,
      write: vi.fn(() => true),
      destroy,
    };
    internals.submitting = true;

    recorder.unload();

    expect(destroy).toHaveBeenCalledOnce();
  });

  it("updates captured dimensions when recording again", () => {
    const { recorder, canvas } = recordFrames();
    canvas.width = 640;
    canvas.height = 360;

    recorder.record();

    expect(recorder.getRecordingDimensions()).toEqual({ width: 640, height: 360 });
  });

  it("clears previous dimensions when a new canvas is invalid", () => {
    const { recorder, canvas } = recordFrames();
    canvas.width = 0;

    recorder.record();

    expect(recorder.getRecordingDimensions()).toBeUndefined();
  });

  it("starts disconnected", () => {
    const { recorder } = createFixture();

    expect(recorder.isConnected()).toBe(false);
  });

  it("starts without loaded user media", () => {
    const { recorder } = createFixture();

    expect(recorder.isUserMediaLoaded()).toBeUndefined();
  });

  it("starts invalid for submission", () => {
    const { recorder } = createFixture();

    expect(recorder.validate()).toBe(false);
  });

  it("does not validate an empty recorder just because its socket is connected", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    internals.connectionPhase = "connected";

    expect(recorder.validate()).toBe(false);
  });

  it("returns the configured non-responsive width", () => {
    const { recorder } = createFixture();

    expect(recorder.getRecorderWidth(false)).toEqual({ unit: "px", value: 400 });
  });

  it("delegates responsive width limiting", () => {
    const { limitWidth, recorder } = createFixture();

    recorder.getRecorderWidth(true);

    expect(limitWidth).toHaveBeenCalledWith(400);
  });

  it("returns the configured non-responsive height", () => {
    const { recorder } = createFixture();

    expect(recorder.getRecorderHeight(false)).toEqual({ unit: "px", value: 300 });
  });

  it("calculates a ratio from configured dimensions", () => {
    const { recorder } = createFixture();

    expect(recorder.getRatio()).toBe(0.75);
  });

  it("builds a muted inline user-media video", () => {
    const { element, recorder } = createFixture();

    buildWithoutConnecting(recorder);

    expect(element.querySelector<HTMLVideoElement>("video.userMedia")).toMatchObject({
      muted: true,
      playsInline: true,
    });
  });

  it("mirrors the built user-media video", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);

    expect(recorder.getRawVisualUserMedia()?.style.transform).toBe("rotateY(180deg)");
  });

  // A back camera films what's in front of the user, so text must not read backwards.
  it("stops mirroring once a back camera is ready", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const { userMedia } = internals;
    if (!userMedia) {
      throw new Error("Expected user media after building");
    }
    vi.spyOn(userMedia, "getVideoFacingMode").mockReturnValue("environment");

    internals.onUserMediaReady();

    expect(recorder.getRawVisualUserMedia()?.style.transform).toBe("");
  });

  describe("switching cameras", () => {
    // Phones get the camera switch; jsdom passes as a desktop.
    function createSwitchFixture() {
      vi.spyOn(Browser.prototype, "isMobile").mockReturnValue(true);
      const { recorder } = createFixture();
      buildWithoutConnecting(recorder);
      const internals = recorder as unknown as RecorderInternals;
      const { userMedia } = internals;
      if (!userMedia) {
        throw new Error("Expected user media after building");
      }
      const steps: string[] = [];
      vi.spyOn(userMedia, "releaseCamera").mockImplementation(() => {
        steps.push("released");
      });
      vi.spyOn(internals, "loadGenuineUserMedia").mockImplementation(() => {
        steps.push("requested");
      });

      return { internals, recorder, steps };
    }

    // iOS runs one camera capture at a time, just like recovery takes into account.
    it("frees the current camera before asking for the other one", () => {
      const { internals, steps } = createSwitchFixture();

      internals.emit("SWITCH_FACING_MODE");

      expect(steps).toEqual(["released", "requested"]);
    });

    it("refuses to switch in the middle of a take", () => {
      const { internals, recorder, steps } = createSwitchFixture();
      vi.spyOn(recorder, "isRecording").mockReturnValue(true);

      internals.emit("SWITCH_FACING_MODE");

      expect(steps).toEqual([]);
    });
  });

  it("returns a bounding-box recorder height", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const video = recorder.getRawVisualUserMedia();
    if (!video) {
      throw new Error("Expected a built user-media video");
    }
    const rectMock = vi.spyOn(video, "getBoundingClientRect").mockReturnValue({
      bottom: 300,
      height: 300,
      left: 0,
      right: 400,
      top: 0,
      width: 400,
      x: 0,
      y: 0,
      toJSON: () => undefined,
    });

    const dimension = recorder.getRecorderHeight(true, true);
    rectMock.mockRestore();

    expect(dimension).toEqual({ unit: "px", value: 300 });
  });

  it("hides the user-media video", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);

    recorder.hide();

    expect(recorder.getRawVisualUserMedia()?.style.display).toBe("none");
  });

  it("shows the camera before requesting canvas frames after replay", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const video = recorder.getRawVisualUserMedia();
    if (!video) {
      throw new Error("Expected a built camera preview");
    }
    recorder.hide();
    const displayWhenRequested: string[] = [];
    vi.spyOn(UserMedia.prototype, "showCanvasPreview").mockImplementation(() => {
      displayWhenRequested.push(video.style.display);
    });

    recorder.show();

    expect(displayWhenRequested).toEqual([""]);
  });

  it("resets replay state", () => {
    const { recorder, resetReplay } = createFixture();

    recorder.reset();

    expect(resetReplay).toHaveBeenCalledOnce();
  });

  it("reports an unloaded state after unloading a built recorder", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);

    recorder.unload();

    expect(recorder.isUnloaded()).toBe(true);
  });

  it("returns no recording stats before recording", () => {
    const { recorder } = createFixture();

    expect(recorder.getRecordingStats()).toBeUndefined();
  });

  it("returns its raw video element after building", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);

    expect(recorder.getRawVisualUserMedia()).toBeInstanceOf(HTMLVideoElement);
  });

  it("reports structured WebSocket connection diagnostics", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;

    const internals = recorder as unknown as RecorderInternals;
    internals.connectingStartedAt = Date.now() - 120;
    internals.lastCloseEvent = {
      code: 1006,
      reason: "",
      wasClean: false,
    };
    internals.lastSocketError = {
      type: "error",
      isTrusted: true,
    };

    let reportedError: Error | undefined;
    recorder.on("ERROR", ({ err }) => {
      reportedError = err;
    });

    internals.failConnection({
      url2Connect: "wss://videomail.io/ws",
      cause: "error",
    });

    expect(reportedError?.cause).toMatchObject({
      cause: "error",
      closeCode: 1006,
      closeReason: "",
      online: navigator.onLine,
      secureContext: globalThis.isSecureContext,
      socketError: { type: "error", isTrusted: true },
      timeoutMs: options.timeouts.connection,
      url: "wss://videomail.io/ws",
      wasClean: false,
      elapsedMs: expect.any(Number),
    });
  });

  it("retries reconnect failures without reporting an error", () => {
    vi.useFakeTimers();

    try {
      const { options, recorder } = createFixture();
      options.reportErrors = false;

      const internals = recorder as unknown as RecorderInternals;
      internals.reconnecting = true;
      internals.userMediaLoaded = true;

      const initSocket = vi.spyOn(internals, "initSocket");
      let reportedError: Error | undefined;
      recorder.on("ERROR", ({ err }) => {
        reportedError = err;
      });

      internals.handleConnectionFailure({
        url2Connect: "wss://videomail.io/ws",
        cause: "error",
      });

      const attemptsBeforeRetry = initSocket.mock.calls.length;
      vi.advanceTimersByTime(1000);

      expect({
        attemptsBeforeRetry,
        attemptsAfterRetry: initSocket.mock.calls.length,
        reportedError,
        reconnecting: internals.reconnecting,
      }).toEqual({
        attemptsBeforeRetry: 0,
        attemptsAfterRetry: 1,
        reportedError: undefined,
        reconnecting: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["initial", "idle"])(
    "raises %s constructor failures with structured runtime diagnostics",
    (phase) => {
      const { recorder } = createFixture();
      const internals = recorder as unknown as RecorderInternals;
      if (phase === "idle") {
        internals.connectionOpenedAt = 0;
      }
      // Rejects every URL, valid ones included, like the browsers reported in Dec 2026.
      vi.stubGlobal("WebSocket", function WrappedSocket() {
        throw new DOMException("The provided URL is invalid.", "SyntaxError");
      });
      const errorListener = vi.fn();
      recorder.on("ERROR", errorListener);

      internals.initSocket();

      // The container reports whatever the recorder raises (see its tests).
      expect(errorListener).toHaveBeenCalledWith(
        expect.objectContaining({
          err: expect.objectContaining({
            message: "Your browser blocked the connection to the server",
            cause: expect.objectContaining({
              transportStage: "constructor",
              transportPhase: phase,
              mediaTransmissionStarted: false,
              webSocketDiagnostic: expect.objectContaining({
                version: 5,
                constructor: expect.objectContaining({ nativeLike: false }),
                endpoint: "wss://videomail.io/ws",
                rejectsValidUrls: true,
              }),
            }),
            err: expect.objectContaining({ name: "SyntaxError", code: 12 }),
          }),
        }),
      );
    },
  );

  // People read explanations on screen, so the technical details stay in the cause.
  it("keeps diagnostics off screen when only our own URL fails to construct", () => {
    const { recorder } = createFixture();
    vi.stubGlobal("WebSocket", function WrappedSocket(url: string) {
      if (url.startsWith("wss://videomail.io/ws")) {
        throw new DOMException("The provided URL is invalid.", "SyntaxError");
      }

      return { close: vi.fn() };
    });
    const errorListener = vi.fn();
    recorder.on("ERROR", errorListener);

    (recorder as unknown as RecorderInternals).initSocket();

    expect(errorListener.mock.calls[0]?.[0].err).toMatchObject({
      message: expect.stringContaining("Failed to construct WebSocket"),
      explanation:
        "Please check your connection and try again. If the problem persists, contact us.",
      cause: { webSocketDiagnostic: { rejectsValidUrls: false } },
    });
  });

  // A browser whose WebSocket refuses valid URLs won't change its mind before a reload 🧱
  it("shows the blocked notice again on Record instead of constructing another socket", () => {
    const { recorder } = createFixture();
    let constructions = 0;
    vi.stubGlobal("WebSocket", function WrappedSocket() {
      constructions++;
      throw new DOMException("The provided URL is invalid.", "SyntaxError");
    });
    const errors: VideomailErrorParams[] = [];
    recorder.on("ERROR", (params) => {
      errors.push(params);
    });
    const cancelled = vi.fn();
    recorder.on("RECORDING_CANCELLED", cancelled);
    (recorder as unknown as RecorderInternals).initSocket();
    const constructionsBeforeRecord = constructions;

    recorder.record();

    expect({
      constructionsOnRecord: constructions - constructionsBeforeRecord,
      sameNotice: errors[1]?.err === errors[0]?.err,
      recoverable: errors.map(({ recoverable }) => recoverable),
      takesCancelled: cancelled.mock.calls.length,
    }).toEqual({
      constructionsOnRecord: 0,
      sameNotice: true,
      recoverable: [true, true],
      takesCancelled: 1,
    });
  });

  // E.g. back on the tab after the host hid the recorder: no notice may pop up again.
  it("stays quiet when recovering a connection the browser blocks", () => {
    const { recorder } = createFixture();
    vi.stubGlobal("WebSocket", function WrappedSocket() {
      throw new DOMException("The provided URL is invalid.", "SyntaxError");
    });
    (recorder as unknown as RecorderInternals).initSocket();
    const errorListener = vi.fn();
    recorder.on("ERROR", errorListener);

    recorder.recoverConnection();

    expect(errorListener).not.toHaveBeenCalled();
  });

  // A crawler never connects, but a misdetected person must see why, and we must hear of it.
  it("raises a recoverable crawler error instead of connecting", async () => {
    const { recorder } = createFixture();
    const sockets = stubWebSockets();
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      webdriver: false,
    });
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    (recorder as unknown as RecorderInternals).initSocket();
    await Promise.resolve();

    expect({
      sockets: sockets.length,
      recoverable: reported.mock.calls[0]?.[0].recoverable,
      message: reported.mock.calls[0]?.[0].err.message,
    }).toEqual({
      sockets: 0,
      recoverable: true,
      message: expect.stringMatching(/^Automated crawler:/u),
    });
  });

  it("drops the crawler error when the recorder unloads first", async () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    internals.connectionPhase = "disconnected";
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 HeadlessChrome/152.0.0.0 Safari/537.36",
      webdriver: false,
    });
    const emit = vi.spyOn(internals, "emit");

    internals.initSocket();
    recorder.unload();
    await Promise.resolve();

    expect(emit.mock.calls.map(([eventName]) => eventName)).not.toContain("ERROR");
  });

  // The connection timeout decides about such an attempt, not this early close.
  it("keeps a pending connection attempt when its socket closes before opening", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    internals.connectionPhase = "connecting";

    internals.handleStreamClose("wss://videomail.io/ws");

    expect(internals.connectionPhase).toBe("connecting");
  });

  // One slow handshake on mobile data shouldn't greet people with an error straight away.
  it("retries a first connection twice, then reports it as a recoverable connection problem", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    // Every retry fails straight away, like a server that keeps refusing.
    const retry = vi.spyOn(internals, "initSocket").mockImplementation(() => {
      internals.handleConnectionFailure({
        url2Connect: options.socketUrl,
        cause: "error",
      });
    });
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    internals.handleConnectionFailure({ url2Connect: options.socketUrl, cause: "error" });
    // The existing backoff: one second, then two.
    vi.advanceTimersByTime(3000);

    expect({
      retries: retry.mock.calls.length,
      errors: reported.mock.calls.length,
      message: reported.mock.calls[0]?.[0].err.message,
      recoverable: reported.mock.calls[0]?.[0].recoverable,
      connectionProblem: reported.mock.calls[0]?.[0].err.isConnectionProblem(),
    }).toEqual({
      retries: 2,
      errors: 1,
      message: "Unable to connect to the server",
      recoverable: true,
      connectionProblem: true,
    });
  });

  it("marks initial transport failures separately from recorded-media failures", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    internals.failConnection({ url2Connect: options.socketUrl, cause: "error" });

    expect(reported).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.objectContaining({
          cause: expect.objectContaining({
            transportPhase: "initial",
            mediaTransmissionStarted: false,
            framesCount: 0,
            samplesCount: 0,
            automation: { webdriver: false, userAgentMatched: false },
          }),
        }),
      }),
    );
  });

  it("keeps camera denial as the primary error and closes the idle socket", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const destroy = vi.fn();
    internals.stream = { destroyed: false, destroy, write: vi.fn(() => true) };
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    internals.userMediaErrorCallback(
      new DOMException("Camera access denied", "NotAllowedError"),
      { video: true },
    );

    expect({
      message: reported.mock.calls[0]?.[0].err.message,
      errors: reported.mock.calls.length,
      closed: destroy.mock.calls.length,
      connected: internals.connected,
    }).toEqual({ message: "Permission denied", errors: 1, closed: 1, connected: false });
  });

  it("logs the refused setting next to the constraints for the error report", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    const usedConstraints = { audio: true, video: { facingMode: "user" } };
    // Safari names no constraint when there is no camera at all.
    const noCamera = Object.assign(
      new DOMException("Invalid constraint", VideomailError.OVERCONSTRAINED),
      { constraint: "" },
    );

    internals.userMediaErrorCallback(noCamera, usedConstraints);

    const logLines: string[] = reported.mock.calls[0]?.[0].err.logLines ?? [];
    const failure = logLines.find((line) => line.includes("userMediaErrorCallback()"));

    expect(failure).toContain(
      `  • constraint: ""\n  • usedConstraints: ${JSON.stringify(usedConstraints)}`,
    );
  });

  it("does not replace a blocking camera error with a later idle socket error", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.emit("BLOCKING");

    internals.handleStreamError(options.socketUrl, new Event("error"));
    internals.handleStreamClose(options.socketUrl);

    expect(reported).not.toHaveBeenCalled();
  });

  it("reconnects an idle camera-ready socket error without emitting a fatal error", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    internals.connectionPhase = "connected";
    internals.userMediaLoaded = true;
    const reconnect = vi
      .spyOn(internals, "initSocket")
      .mockImplementation(() => undefined);
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    internals.handleStreamError(options.socketUrl, new Event("error"));
    vi.advanceTimersByTime(1000);

    expect({
      attempts: reconnect.mock.calls.length,
      errors: reported.mock.calls.length,
    }).toEqual({ attempts: 1, errors: 0 });
  });

  it("preserves backoff when a reconnection attempt emits an error", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    internals.reconnecting = true;
    internals.userMediaLoaded = true;
    const reconnect = vi
      .spyOn(internals, "initSocket")
      .mockImplementation(() => undefined);

    internals.handleStreamError(options.socketUrl, new Event("error"));
    vi.advanceTimersByTime(1000);

    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("cancels a pending idle reconnect when an error becomes blocking", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    internals.userMediaLoaded = true;
    internals.reconnecting = true;
    const reconnect = vi
      .spyOn(internals, "initSocket")
      .mockImplementation(() => undefined);
    internals.handleConnectionFailure({ url2Connect: options.socketUrl, cause: "error" });

    internals.emit("BLOCKING");
    vi.advanceTimersByTime(1000);

    expect(reconnect).not.toHaveBeenCalled();
  });

  it("closes an unused socket when the app backgrounds before camera consent", () => {
    const { recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    const destroy = vi.fn();
    internals.stream = { destroyed: false, destroy, write: vi.fn(() => true) };

    recorder.suspendConnection();

    expect({
      closed: destroy.mock.calls.length,
      connected: internals.connected,
      connecting: internals.connecting,
      stream: internals.stream,
    }).toEqual({ closed: 1, connected: false, connecting: false, stream: undefined });
  });

  it("recovers an unused connection without enabling the camera or duplicating sockets", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const reconnect = vi.spyOn(internals, "initSocket").mockImplementation(() => {
      internals.connectionPhase = "connecting";
    });
    const loadCamera = vi.spyOn(internals, "loadGenuineUserMedia");

    recorder.recoverConnection();
    recorder.recoverConnection();

    expect({
      attempts: reconnect.mock.calls.length,
      cameraRequests: loadCamera.mock.calls.length,
    }).toEqual({ attempts: 1, cameraRequests: 0 });
  });

  it("does not replace a socket after media transmission has started", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    internals.mediaTransmissionStarted = true;
    const destroy = vi.fn();
    internals.stream = { destroyed: false, destroy, write: vi.fn(() => true) };
    const reconnect = vi.spyOn(internals, "initSocket");

    recorder.suspendConnection();
    recorder.recoverConnection();

    expect({
      closed: destroy.mock.calls.length,
      attempts: reconnect.mock.calls.length,
    }).toEqual({ closed: 0, attempts: 0 });
  });

  it("defers foreground recovery while offline", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const reconnect = vi
      .spyOn(internals, "initSocket")
      .mockImplementation(() => undefined);

    recorder.recoverConnection();
    const attemptsWhileOffline = reconnect.mock.calls.length;
    online.mockReturnValue(true);
    recorder.recoverConnection();

    expect({ attemptsWhileOffline, attempts: reconnect.mock.calls.length }).toEqual({
      attemptsWhileOffline: 0,
      attempts: 1,
    });
  });

  it.each(["close", "error"])(
    "reconnects an idle %s before the user has enabled the camera",
    (event) => {
      vi.useFakeTimers();
      const { options, recorder } = createFixture();
      options.reportErrors = false;
      const internals = recorder as unknown as RecorderInternals;
      internals.connectionPhase = "connected";
      internals.userMediaLoaded = false;
      const reconnect = vi
        .spyOn(internals, "initSocket")
        .mockImplementation(() => undefined);
      const reported = vi.fn();
      recorder.on("ERROR", reported);

      if (event === "error") {
        internals.handleStreamError(options.socketUrl, new Event("error"));
      } else {
        internals.handleStreamClose(options.socketUrl);
      }
      vi.advanceTimersByTime(1000);

      expect({
        attempts: reconnect.mock.calls.length,
        errors: reported.mock.calls.length,
      }).toEqual({ attempts: 1, errors: 0 });
    },
  );

  describe("while a connection is on its way", () => {
    // A recorder whose WebSockets the test opens, fails and closes itself.
    function createConnectingFixture() {
      vi.useFakeTimers();
      const fixture = createFixture();
      fixture.options.reportErrors = false;
      const sockets = stubWebSockets();
      const internals = fixture.recorder as unknown as RecorderInternals;

      return { ...fixture, sockets, internals };
    }

    // A Record tap during a reconnect used to count down into nothing.
    it("calls back a second caller once the connection opens", () => {
      const { sockets, internals } = createConnectingFixture();
      const connected = vi.fn();
      internals.initSocket();

      internals.initSocket(connected);
      sockets[0]?.open();

      expect(connected).toHaveBeenCalledOnce();
    });

    it("calls back once a retried connection opens", () => {
      const { sockets, internals } = createConnectingFixture();
      const connected = vi.fn();
      internals.initSocket(connected);

      sockets[0]?.fail();
      vi.advanceTimersByTime(1000);
      sockets[1]?.open();

      expect(connected).toHaveBeenCalledOnce();
    });

    // A take must never start out of the blue, long after connecting failed.
    it("forgets its callbacks once connecting fails for good", () => {
      const { options, sockets, internals } = createConnectingFixture();
      const connected = vi.fn();
      internals.initSocket(connected);
      internals.failConnection({ url2Connect: options.socketUrl, cause: "timeout" });

      internals.initSocket();
      sockets[1]?.open();

      expect(connected).not.toHaveBeenCalled();
    });

    it.each(["close", "error"])(
      "announces an established connection lost to a %s",
      (event) => {
        const { recorder, sockets, internals } = createConnectingFixture();
        const disconnected = vi.fn();
        recorder.on("DISCONNECTED", disconnected);
        internals.initSocket();
        sockets[0]?.open();

        if (event === "error") {
          sockets[0]?.fail();
        } else {
          sockets[0]?.closeFromServer(1001);
        }

        expect(disconnected).toHaveBeenCalledOnce();
      },
    );

    // Asks for a take while disconnected. Only that first call runs for real: a take
    // itself needs a camera, see recordFrames().
    function requestTake(recorder: Recorder) {
      const record = vi.spyOn(recorder, "record");
      recorder.record();
      record.mockImplementation(() => undefined);

      return record;
    }

    it("starts a take asked for meanwhile once the server is ready", () => {
      const { recorder, sockets, internals } = createConnectingFixture();
      const record = requestTake(recorder);

      sockets[0]?.open();
      internals.executeCommand({ command: "ready" });

      // Once for asking, once for starting the take.
      expect(record).toHaveBeenCalledTimes(2);
    });

    // The controls mustn't wait for it forever, and it mustn't start out of the blue later.
    it.each(["fails for good", "gets closed in the background"])(
      "cancels a take asked for meanwhile when connecting %s",
      (outcome) => {
        const { options, recorder, sockets, internals } = createConnectingFixture();
        const cancelled = vi.fn();
        recorder.on("RECORDING_CANCELLED", cancelled);
        const record = requestTake(recorder);

        if (outcome === "fails for good") {
          internals.failConnection({ url2Connect: options.socketUrl, cause: "timeout" });
        } else {
          internals.closeIdleConnection("background");
        }
        // Back later, when nobody asks for a take any more.
        internals.initSocket();
        sockets[1]?.open();
        internals.executeCommand({ command: "ready" });

        expect({
          cancellations: cancelled.mock.calls.length,
          records: record.mock.calls.length,
        }).toEqual({ cancellations: 1, records: 1 });
      },
    );
  });

  it("ignores late error, connect and data events from a discarded socket", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const sockets = stubWebSockets();
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.initSocket();
    const previous = internals.stream;
    internals.closeIdleConnection("test-camera-denial");
    internals.initSocket();

    const discarded = sockets[0];
    discarded?.receive("invalid command");
    discarded?.open();
    discarded?.fail();

    expect({
      errors: reported.mock.calls.length,
      connected: internals.connected,
      connecting: internals.connecting,
      replaced: internals.stream !== previous,
    }).toEqual({ errors: 0, connected: false, connecting: true, replaced: true });
    internals.closeIdleConnection("test-cleanup");
  });

  it("does not fail a replacement socket from an already queued close callback", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.stream = { destroyed: false, destroy: vi.fn(), write: vi.fn(() => true) };
    internals.handleStreamClose(options.socketUrl);
    internals.closeIdleConnection("test-camera-denial");
    internals.stream = { destroyed: false, destroy: vi.fn(), write: vi.fn(() => true) };

    vi.runAllTimers();

    expect(reported).not.toHaveBeenCalled();
  });

  it("does not hide an unfinished recording failure behind a blocking notification", () => {
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const internals = recorder as unknown as RecorderInternals;
    internals.blocking = true;
    internals.connectionPhase = "connected";
    internals.mediaTransmissionStarted = true;
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    internals.handleStreamError(options.socketUrl, new Event("error"));

    expect(reported).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.objectContaining({ message: "Recording interrupted" }),
      }),
    );
  });

  it("pauses video writes under backpressure and resumes after queued writes drain", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const writtenBuffers: Uint8Array[] = [];
    let isRunning = true;
    let writeCount = 0;
    const loop = {
      isRunning: vi.fn(() => isRunning),
      start: vi.fn(() => {
        isRunning = true;
      }),
      stop: vi.fn(() => {
        isRunning = false;
      }),
    };
    const stream = createFakeStream((buffer) => {
      writtenBuffers.push(buffer);
      writeCount++;
      return writeCount > 1;
    });
    internals.loop = { ...loop, dispose: vi.fn() };
    internals.recordingActive = true;
    internals.stream = stream;

    const firstBuffer = Buffer.from("first");
    const secondBuffer = Buffer.from("second");
    internals.writeStream(firstBuffer);
    internals.writeStream(secondBuffer);
    const buffersBeforeDrain = [...writtenBuffers];
    const stopsBeforeDrain = loop.stop.mock.calls.length;

    internals.handleStreamDrain(stream);

    expect({
      buffersBeforeDrain,
      buffersAfterDrain: writtenBuffers,
      stopsBeforeDrain,
      startsAfterDrain: loop.start.mock.calls.length,
      streamBackpressured: internals.streamBackpressured,
    }).toEqual({
      buffersBeforeDrain: [firstBuffer],
      buffersAfterDrain: [firstBuffer, secondBuffer],
      stopsBeforeDrain: 1,
      startsAfterDrain: 1,
      streamBackpressured: false,
    });
  });

  // Space and auto-pause ask isRecording(), so a stalled take must not look idle to them.
  it("keeps a take recording while its capture waits for the upload", () => {
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    let running = true;
    internals.loop = {
      isRunning: () => running,
      start: () => {
        running = true;
      },
      stop: () => {
        running = false;
      },
      dispose: vi.fn(),
    };
    internals.stream = createFakeStream(() => false);

    internals.writeStream(Buffer.from("frame"));

    expect(recorder.isRecording()).toBe(true);
  });

  it("keeps a stalled take's capture stopped when the frame scheduler switches", () => {
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    let running = true;
    const loop = {
      isRunning: () => running,
      start: vi.fn(() => {
        running = true;
      }),
      stop: () => {
        running = false;
      },
      dispose: vi.fn(),
      setScheduler: vi.fn(),
    };
    internals.loop = loop;
    internals.stream = createFakeStream(() => false);
    internals.writeStream(Buffer.from("frame"));

    internals.emit("INVISIBLE");

    expect(loop.start).not.toHaveBeenCalled();
  });

  // No frames get encoded while the upload catches up, yet the take's clock runs on.
  it("keeps the record timer ticking while capture waits for a slow upload", () => {
    vi.useFakeTimers();
    const { checkTimer, recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    let running = true;
    internals.loop = {
      isRunning: () => running,
      start: () => {
        running = true;
      },
      stop: () => {
        running = false;
      },
      dispose: vi.fn(),
    };
    internals.stream = createFakeStream(() => false);
    internals.writeStream(Buffer.from("frame"));

    vi.advanceTimersByTime(1000);

    expect(checkTimer).toHaveBeenCalledTimes(4);
  });

  it("stops the extra timer ticks once the upload has caught up", () => {
    vi.useFakeTimers();
    const { checkTimer, recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    let running = true;
    internals.loop = {
      isRunning: () => running,
      start: () => {
        running = true;
      },
      stop: () => {
        running = false;
      },
      dispose: vi.fn(),
    };
    const stream = createFakeStream(() => false);
    internals.stream = stream;
    internals.writeStream(Buffer.from("frame"));

    internals.handleStreamDrain(stream);
    vi.advanceTimersByTime(1000);

    expect(checkTimer).not.toHaveBeenCalled();
  });

  it("queues audio samples in order while the socket is backpressured", () => {
    const { recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const writtenBuffers: Uint8Array[] = [];
    let writeCount = 0;
    const stream = createFakeStream((buffer) => {
      writtenBuffers.push(buffer);
      writeCount++;
      return writeCount > 1;
    });
    internals.recordingActive = true;
    internals.stream = stream;
    const firstBuffer = Buffer.from("sample one");
    const secondBuffer = Buffer.from("sample two");

    internals.onAudioSample(firstBuffer);
    internals.onAudioSample(secondBuffer);
    const buffersBeforeDrain = [...writtenBuffers];
    const samplesCount = internals.samplesCount;

    internals.handleStreamDrain(stream);

    expect({
      buffersBeforeDrain,
      buffersAfterDrain: writtenBuffers,
      samplesCount,
    }).toEqual({
      buffersBeforeDrain: [firstBuffer],
      buffersAfterDrain: [firstBuffer, secondBuffer],
      samplesCount: 2,
    });
  });

  it("warns and sends Stop behind queued audio without counting the sample that would not fit", async () => {
    vi.useFakeTimers();
    const fixture = recordFrames();
    const { options, recorder, stop, userMedia } = fixture;
    const { encodings, internals, stream, writes } = prepareFrameCapture(fixture);
    const recordingBudget = { remainingBytes: 1000, mediaCount: 0, maxFrameBytes: 800 };
    const near = vi.fn();
    recorder.on("RECORDING_LIMIT_NEAR", near);
    options.audio.enabled = true;
    vi.spyOn(userMedia, "getAudioSampleRate").mockReturnValue(48_000);
    internals.executeCommand({ command: "ready", args: { recordingBudget } });
    internals.draw(0, 0);
    encodings[0]?.callback(new Blob([new Uint8Array(600)], { type: "image/webp" }));
    await internals.frameEncoding;
    internals.executeCommand({
      command: "confirmFrame",
      args: {
        frame: 1,
        recordingBudget: { ...recordingBudget, remainingBytes: 400, mediaCount: 1 },
      },
    });

    internals.streamBackpressured = true;
    internals.onAudioSample(new Uint8Array(200));
    internals.onAudioSample(new Uint8Array(120));
    const stopsAtWarning = stop.mock.calls.length;
    internals.onAudioSample(new Uint8Array(100));
    await vi.advanceTimersByTimeAsync(60);
    const writesBeforeDrain = writes.length;
    internals.handleStreamDrain(stream);

    expect({
      warnings: near.mock.calls.length,
      stopsAtWarning,
      stop: stop.mock.calls,
      writesBeforeDrain,
      audio: writes.slice(1, -1).map((write) => write.length),
      command: JSON.parse(writes.at(-1)?.toString() ?? ""),
    }).toMatchObject({
      warnings: 1,
      stopsAtWarning: 0,
      stop: [[{ limitReached: true }]],
      writesBeforeDrain: 1,
      audio: [200, 120],
      command: {
        command: "stop",
        args: { framesCount: 1, samplesCount: 2, sampleRate: 48_000 },
      },
    });
  });

  it("stops before sending a frame that would exceed the byte budget", async () => {
    vi.useFakeTimers();
    const fixture = recordFrames();
    const { encodings, internals, writes } = prepareFrameCapture(fixture);
    internals.executeCommand({
      command: "ready",
      args: {
        recordingBudget: { remainingBytes: 1000, mediaCount: 0, maxFrameBytes: 800 },
      },
    });
    internals.draw(0, 0);
    encodings[0]?.callback(new Blob([new Uint8Array(600)], { type: "image/webp" }));
    await internals.frameEncoding;
    internals.draw(0, 0);
    encodings[1]?.callback(new Blob([new Uint8Array(401)], { type: "image/webp" }));
    await internals.frameEncoding;
    await vi.advanceTimersByTimeAsync(60);

    expect({
      writes: writes.length,
      command: JSON.parse(writes.at(-1)?.toString() ?? ""),
    }).toMatchObject({
      writes: 2,
      command: { command: "stop", args: { framesCount: 1 } },
    });
  });

  it("stops a recording when the bounded write queue fills", () => {
    const { options, recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    const stream = createFakeStream(() => false);
    options.reportErrors = false;
    internals.stream = stream;
    internals.streamBackpressured = true;
    internals.mediaTransmissionStarted = true;

    let reportedError: Error | undefined;
    recorder.on("ERROR", ({ err }) => {
      reportedError = err;
    });

    internals.writeStream(Buffer.alloc(1_048_577));

    expect({
      error: reportedError?.message,
      failed: internals.recordingTransportFailed,
      streamBackpressured: internals.streamBackpressured,
      destroyCalls: stream.destroy.mock.calls.length,
    }).toEqual({
      error: "WebSocket send buffer limit exceeded",
      failed: true,
      streamBackpressured: false,
      destroyCalls: 1,
    });
  });

  it("fails a video-only recording when backpressure never drains", () => {
    vi.useFakeTimers();

    try {
      const { options, recorder } = createFixture();
      const internals = recorder as unknown as RecorderInternals;
      const stream = createFakeStream(() => false);
      options.reportErrors = false;
      options.timeouts.uploadStall = 100;
      internals.stream = stream;
      internals.mediaTransmissionStarted = true;

      let reportedError: Error | undefined;
      recorder.on("ERROR", ({ err }) => {
        reportedError = err;
      });

      internals.writeStream(Buffer.from("frame"));
      vi.advanceTimersByTime(100);

      expect({
        error: reportedError?.message,
        failed: internals.recordingTransportFailed,
        destroyCalls: stream.destroy.mock.calls.length,
      }).toEqual({
        error: "WebSocket write timed out",
        failed: true,
        destroyCalls: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails instead of reconnecting when the socket closes after media was sent", () => {
    const { options, recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    options.reportErrors = false;
    internals.connectionPhase = "connected";
    internals.userMediaLoaded = true;
    internals.mediaTransmissionStarted = true;
    internals.framesCount = 4;
    internals.confirmedFrameNumber = 2;

    let reportedError: Error | undefined;
    recorder.on("ERROR", ({ err }) => {
      reportedError = err;
    });

    internals.handleStreamClose("wss://videomail.io/ws");

    expect({
      error: reportedError?.message,
      connected: internals.connected,
      failed: internals.recordingTransportFailed,
      reconnecting: internals.reconnecting,
    }).toEqual({
      error: "Recording interrupted",
      connected: false,
      failed: true,
      reconnecting: false,
    });
  });

  // iOS suspends hidden pages, and their socket often closes as soon as they run again.
  it.each([
    {
      when: "while the page is still away",
      events: ["INVISIBLE"] as const,
      closedAfterMs: 0,
      hint: "stay on this screen",
    },
    {
      when: "right after the page came back",
      events: ["INVISIBLE", "VISIBLE"] as const,
      closedAfterMs: 1000,
      hint: "stay on this screen",
    },
    {
      when: "long after the page came back",
      events: ["INVISIBLE", "VISIBLE"] as const,
      closedAfterMs: 60_000,
      hint: "Please start a new recording",
    },
  ])("explains a take lost $when", ({ events, closedAfterMs, hint }) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    const { options, recorder } = createFixture();
    buildWithoutConnecting(recorder);
    const internals = recorder as unknown as RecorderInternals;
    options.reportErrors = false;
    internals.mediaTransmissionStarted = true;
    let explanation: string | undefined;
    recorder.on("ERROR", ({ err }) => {
      explanation = err?.explanation;
    });
    for (const eventName of events) {
      internals.emit(eventName);
    }
    clock.mockReturnValue(closedAfterMs);

    internals.handleStreamClose("wss://videomail.io/ws");

    expect(explanation).toContain(hint);
  });

  it("fails a take with the server's own reason, not with a later Recording interrupted", () => {
    const { options, recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    options.reportErrors = false;
    internals.connectionPhase = "connected";
    internals.mediaTransmissionStarted = true;
    internals.stream = createFakeStream();
    const reported = vi.fn();
    recorder.on("ERROR", reported);

    // The server sends its reason, then closes the socket.
    internals.executeCommand({
      command: "error",
      args: { err: { name: "ClientError", message: "Recording input was rejected." } },
    });
    internals.handleStreamClose(options.socketUrl);

    expect(
      reported.mock.calls.map(([{ err }]) => [err.message, err.explanation]),
    ).toEqual([
      ["WebSocket error from the Videomail server", "Recording input was rejected."],
    ]);
  });

  it("reports the close code and reason when a take is interrupted", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const sockets = stubWebSockets();
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.initSocket();
    sockets[0]?.open();
    internals.mediaTransmissionStarted = true;

    sockets[0]?.closeFromServer(1001, "Server shutting down.");

    expect(reported).toHaveBeenCalledWith({
      err: expect.objectContaining({
        message: "Recording interrupted",
        cause: expect.objectContaining({
          socket: expect.objectContaining({
            close: { code: 1001, reason: "Server shutting down.", wasClean: true },
          }),
        }),
      }),
    });
  });

  it("reports a server message without a command name as invalid", () => {
    vi.useFakeTimers();
    const { options, recorder } = createFixture();
    options.reportErrors = false;
    const logError = vi
      .spyOn(options.logger, "error")
      .mockImplementation(() => undefined);
    const sockets = stubWebSockets();
    const internals = recorder as unknown as RecorderInternals;
    const reported = vi.fn();
    recorder.on("ERROR", reported);
    internals.initSocket();
    sockets[0]?.open();

    sockets[0]?.receive("null");

    expect({ errors: reported.mock.calls, logs: logError.mock.calls }).toEqual({
      errors: [[{ err: expect.objectContaining({ message: "Invalid server command" }) }]],
      logs: [
        ["Failed to parse command: TypeError: The server message has no command name."],
      ],
    });
    internals.closeIdleConnection("test-cleanup");
  });

  it("keeps an encoded preview usable after an abnormal socket close", () => {
    vi.useFakeTimers();

    try {
      const { options, recorder } = recordFrames();
      const internals = recorder as unknown as RecorderInternals;
      options.reportErrors = false;
      internals.mediaTransmissionStarted = true;
      recorder.reset();
      internals.preview({ key: PREVIEW_KEY, duration: 182.031 });
      internals.lastCloseEvent = { code: 1006, reason: "", wasClean: false };

      let reportedError: Error | undefined;
      recorder.on("ERROR", ({ err }) => {
        reportedError = err;
      });

      internals.handleStreamClose("wss://videomail.io/ws");
      vi.runOnlyPendingTimers();

      expect({
        connected: recorder.isConnected(),
        key: internals.key,
        valid: recorder.validate(),
        reportedError,
      }).toEqual({
        connected: false,
        key: PREVIEW_KEY,
        valid: true,
        reportedError: undefined,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidates the previous preview when the recorder is reset", () => {
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    recorder.reset();
    internals.preview({ key: PREVIEW_KEY, duration: 182.031 });

    recorder.reset();

    expect(recorder.validate()).toBe(false);
  });

  it("reconnects and clears the old preview when recording again after disconnect", () => {
    const { recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    recorder.reset();
    internals.preview({ key: PREVIEW_KEY, duration: 182.031 });
    internals.handleStreamClose("wss://videomail.io/ws");
    const initSocket = vi
      .spyOn(internals, "initSocket")
      .mockImplementation(() => undefined);

    recorder.back(() => undefined);

    expect({
      connectionAttempts: initSocket.mock.calls.length,
      key: internals.key,
      valid: recorder.validate(),
    }).toEqual({ connectionAttempts: 1, key: undefined, valid: false });
  });

  it("stops pause heartbeats when the preview socket closes", () => {
    vi.useFakeTimers();

    try {
      const { recorder } = recordFrames();
      const internals = recorder as unknown as RecorderInternals;
      recorder.pause();
      recorder.reset();
      internals.preview({ key: PREVIEW_KEY, duration: 182.031 });

      internals.handleStreamClose("wss://videomail.io/ws");

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["before", "after"])(
    "preserves a completed preview when a stream error arrives %s close",
    (order) => {
      const { options, recorder } = recordFrames();
      const internals = recorder as unknown as RecorderInternals;
      options.reportErrors = false;
      recorder.reset();
      internals.preview({ key: PREVIEW_KEY, duration: 182.031 });
      const stream = {
        destroyed: false,
        destroy: vi.fn(() => {
          stream.destroyed = true;
        }),
        write: vi.fn(() => true),
      };
      internals.stream = stream;

      let reportedError: Error | undefined;
      recorder.on("ERROR", ({ err }) => {
        reportedError = err;
      });

      if (order === "after") {
        internals.handleStreamClose("wss://videomail.io/ws");
      }

      internals.handleStreamError("wss://videomail.io/ws", new Error("ECONNRESET"));

      if (order === "before") {
        internals.handleStreamClose("wss://videomail.io/ws");
      }

      expect({
        connected: recorder.isConnected(),
        key: internals.key,
        valid: recorder.validate(),
        reportedError,
        destroyCalls: stream.destroy.mock.calls.length,
      }).toEqual({
        connected: false,
        key: PREVIEW_KEY,
        valid: true,
        reportedError: undefined,
        destroyCalls: 1,
      });
    },
  );

  it("ignores a deferred connection failure after the server completed a preview", () => {
    const { options, recorder } = recordFrames();
    const internals = recorder as unknown as RecorderInternals;
    options.reportErrors = false;
    recorder.reset();
    internals.preview({ key: PREVIEW_KEY, duration: 182.031 });
    internals.connectionPhase = "disconnected";

    let reportedError: Error | undefined;
    recorder.on("ERROR", ({ err }) => {
      reportedError = err;
    });

    internals.failConnection({ url2Connect: "wss://videomail.io/ws", cause: "closed" });

    expect({ valid: recorder.validate(), reportedError }).toEqual({
      valid: true,
      reportedError: undefined,
    });
  });

  it("still fails an unfinished recording when its stream emits an error", () => {
    const { options, recorder } = createFixture();
    const internals = recorder as unknown as RecorderInternals;
    options.reportErrors = false;
    internals.connectionPhase = "connected";
    internals.mediaTransmissionStarted = true;
    internals.framesCount = 4;
    internals.confirmedFrameNumber = 2;

    let reportedError: Error | undefined;
    recorder.on("ERROR", ({ err }) => {
      reportedError = err;
    });

    internals.handleStreamError("wss://videomail.io/ws", new Error("ECONNRESET"));

    expect(reportedError?.message).toBe("Recording interrupted");
  });
});
