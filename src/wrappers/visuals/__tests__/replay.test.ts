import type { Videomail } from "../../../types/Videomail";
import mergeWithDefaultOptions from "../../../util/options/mergeWithDefaultOptions";
import type Visuals from "../../visuals";
import Replay from "../replay";

function createFixture(overrides = {}) {
  const parent = document.createElement("div");
  const visualsElement = document.createElement("div");
  parent.appendChild(visualsElement);
  const visuals = {
    getElement: () => visualsElement,
    isHidden: vi.fn(() => false),
    show: vi.fn(),
  } as unknown as Visuals;
  const replay = new Replay(visuals, mergeWithDefaultOptions(overrides));

  return { parent, replay, visuals, visualsElement };
}

describe("Replay", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("builds a hidden replay video", () => {
    const { replay, visualsElement } = createFixture();

    replay.build(visualsElement);

    expect(visualsElement.querySelector<HTMLVideoElement>("video.replay")).toMatchObject({
      style: expect.objectContaining({ display: "none" }),
    });
  });

  it("sets inline playback attributes", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    expect(replay.getElement()?.getAttribute("playsinline")).toBe("true");
  });

  it.each(["mp4", "webm"])("sets CORS before assigning a %s preview source", (type) => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);
    let crossOriginWhenSourceWasAssigned: string | null | undefined;
    vi.spyOn(HTMLSourceElement.prototype, "src", "set").mockImplementation(() => {
      crossOriginWhenSourceWasAssigned = replay.getElement()?.crossOrigin;
    });

    if (type === "mp4") {
      replay.setMp4Source("https://example.test/preview.mp4");
    } else {
      replay.setWebMSource("https://example.test/preview.webm");
    }

    expect(crossOriginWhenSourceWasAssigned).toBe("anonymous");
  });

  it("preserves an existing explicit CORS mode", () => {
    const { replay, visualsElement } = createFixture();
    const element = document.createElement("video");
    element.className = "replay";
    element.crossOrigin = "use-credentials";
    visualsElement.appendChild(element);

    replay.build(visualsElement);

    expect(element.crossOrigin).toBe("use-credentials");
  });

  it("adds an MP4 source", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.setMp4Source("https://example.test/video.mp4");

    expect(replay.getVideoSource("mp4")?.getAttribute("type")).toBe("video/mp4");
  });

  it("adds the iOS thumbnail time fragment to a new source", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.setWebMSource("https://example.test/video.webm");

    expect(replay.getVideoSource("webm")?.src).toMatch(
      /^https:\/\/example\.test\/video\.webm#t=/u,
    );
  });

  // iOS only fires canplaythrough thanks to that fragment, so a reused source needs it, too.
  it("keeps the time fragment when it reuses a source", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);
    replay.setMp4Source("https://example.test/first.mp4");

    replay.setMp4Source("https://example.test/second.mp4");

    expect(replay.getVideoSource("mp4")?.getAttribute("src")).toMatch(
      /^https:\/\/example\.test\/second\.mp4#t=/u,
    );
  });

  it("removes an existing source when its URL is cleared", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);
    replay.setMp4Source("https://example.test/video.mp4");

    replay.setMp4Source(undefined);

    expect(replay.getVideoSource("mp4")).toBeUndefined();
  });

  it("copies videomail attributes into matching containers", () => {
    const { replay, visualsElement } = createFixture();
    const subject = document.createElement("p");
    subject.className = "subject";
    visualsElement.appendChild(subject);
    replay.build(visualsElement);

    replay.setVideomail({ subject: "Hello in Sign Language" } as Videomail);

    expect(subject.textContent).toBe("Hello in Sign Language");
  });

  it("adds captions from a videomail", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.setVideomail({ vtt: "https://example.test/captions.vtt" } as Videomail);

    expect(replay.getElement()?.querySelector("track")?.kind).toBe("captions");
  });

  it("mutes a preview without audio", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.show(undefined, undefined, false);

    expect(replay.getElement()?.getAttribute("muted")).toBe("true");
  });

  it("reports a shown preview", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.show(undefined, undefined);

    expect(replay.isShown()).toBe(true);
  });

  it("fits a portrait replay into the same frame as the live camera", () => {
    const { replay, visualsElement } = createFixture({
      video: { width: 400, height: 300 },
    });
    replay.build(visualsElement);

    replay.setVideomail({
      width: 300,
      height: 400,
      poster: "https://example.test/portrait.jpg",
    } as Videomail);

    expect(replay.getElement()).toMatchObject({
      style: { width: "100%", height: "100%" },
    });
  });

  it("preserves the original dimensions for a standalone portrait player", () => {
    const { replay, visualsElement } = createFixture({
      video: { width: 400, height: 300 },
    });
    replay.build(visualsElement);

    replay.setVideomail(
      {
        width: 300,
        height: 400,
        poster: "https://example.test/portrait.jpg",
      } as Videomail,
      true,
    );

    expect(replay.getElement()).toMatchObject({
      style: { width: "300px", height: "400px" },
    });
  });

  it("emits PREVIEW_SHOWN when preview media can play", () => {
    const { replay, visualsElement } = createFixture();
    const listener = vi.fn();
    replay.on("PREVIEW_SHOWN", listener);
    replay.build(visualsElement);
    replay.show(undefined, undefined);

    replay.getElement()?.dispatchEvent(new Event("canplaythrough"));

    expect(listener).toHaveBeenCalledOnce();
  });

  it("emits REPLAY_SHOWN when videomail media can play", () => {
    const { replay, visualsElement } = createFixture();
    const listener = vi.fn();
    replay.on("REPLAY_SHOWN", listener);
    replay.build(visualsElement);
    replay.setVideomail({ poster: "https://example.test/poster.jpg" } as Videomail);

    replay.getElement()?.dispatchEvent(new Event("canplaythrough"));

    expect(listener).toHaveBeenCalledOnce();
  });

  describe("when its preview fails to load", () => {
    // A preview with both formats, waiting for canplaythrough.
    function showPreview() {
      const fixture = createFixture({ reportErrors: false });
      const { replay, visualsElement } = fixture;
      replay.build(visualsElement);
      replay.setMp4Source("https://example.test/preview.mp4");
      replay.setWebMSource("https://example.test/preview.webm");
      replay.show(undefined, undefined);

      return fixture;
    }

    it("reports it and carries on, so Submit doesn't wait forever", () => {
      const { replay } = showPreview();
      const shown = vi.fn();
      const reported = vi.fn();
      replay.on("PREVIEW_SHOWN", shown);
      replay.on("ERROR", reported);

      // Source failures fire at each <source> and don't bubble.
      replay.getVideoSource("webm")?.dispatchEvent(new Event("error"));

      expect({
        shown: shown.mock.calls.length,
        message: reported.mock.calls[0]?.[0].err.message,
        recoverable: reported.mock.calls[0]?.[0].recoverable,
      }).toEqual({ shown: 1, message: "Preview failed to load", recoverable: true });
    });

    it("waits while the browser still has another source to try", () => {
      const { replay } = showPreview();
      const shown = vi.fn();
      replay.on("PREVIEW_SHOWN", shown);

      replay.getVideoSource("mp4")?.dispatchEvent(new Event("error"));

      expect(shown).not.toHaveBeenCalled();
    });
  });

  it("hides the replay video", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);
    replay.show(undefined, undefined);

    replay.hide();

    expect(replay.isShown()).toBe(false);
  });

  it.each(["touchstart", "click"])(
    "keeps a replay playing which native controls just started, upon %s",
    (type) => {
      const { replay, visualsElement } = createFixture();
      replay.build(visualsElement);
      replay.show(undefined, undefined);
      vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
      // Our test setup stubs pause(), and building the replay hides it with one call.
      const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
      pause.mockClear();

      replay.getElement()?.dispatchEvent(new Event(type));

      expect(pause).not.toHaveBeenCalled();
    },
  );

  it("clears video sources when reset", () => {
    vi.useFakeTimers();
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);
    replay.setMp4Source("https://example.test/video.mp4");

    replay.reset();
    vi.advanceTimersByTime(15);

    expect(replay.getVideoSource("mp4")).toBeUndefined();
  });

  it("removes the replay video when unloaded", () => {
    const { replay, visualsElement } = createFixture();
    replay.build(visualsElement);

    replay.unload();

    expect(replay.getElement()).toBeUndefined();
  });
});
