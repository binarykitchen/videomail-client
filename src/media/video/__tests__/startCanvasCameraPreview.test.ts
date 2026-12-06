import startCanvasCameraPreview from "../startCanvasCameraPreview";

describe("startCanvasCameraPreview fn", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // A camera video that has decoded a frame, so the canvas has pixels to copy.
  function createDrawableVideo() {
    const video = document.createElement("video");

    Object.defineProperties(video, {
      readyState: { value: HTMLMediaElement.HAVE_ENOUGH_DATA },
      videoWidth: { value: 640 },
      videoHeight: { value: 480 },
    });

    document.createElement("div").append(video);

    return video;
  }

  it("mirrors the canvas just like its source video", () => {
    // jsdom can't draw, so a context that takes pictures without painting them will do.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const video = createDrawableVideo();
    video.style.transform = "rotateY(180deg)";

    const stop = startCanvasCameraPreview(video, vi.fn());
    frames.shift()?.(0);
    const canvas = video.parentElement?.querySelector("canvas");
    stop?.();

    expect(canvas?.style.transform).toBe("rotateY(180deg)");
  });
});
