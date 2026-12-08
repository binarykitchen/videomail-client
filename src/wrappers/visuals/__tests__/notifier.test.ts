import mergeWithDefaultOptions from "../../../util/options/mergeWithDefaultOptions";
import type Visuals from "../../visuals";
import Notifier from "../notifier";

function createFixture() {
  const element = document.createElement("div");
  const endWaiting = vi.fn();
  const hideRecorder = vi.fn();
  const visuals = {
    appendChild: (child: HTMLElement) => element.appendChild(child),
    beginWaiting: vi.fn(),
    endWaiting,
    getElement: () => element,
    getRecorderHeight: vi.fn(() => ({ unit: "px", value: 300 })),
    getRecorderWidth: vi.fn(() => ({ unit: "px", value: 400 })),
    hideRecorder,
    hideReplay: vi.fn(),
    showVisuals: vi.fn(),
  } as unknown as Visuals;
  const options = mergeWithDefaultOptions();
  const notifier = new Notifier(visuals, options);

  return { element, endWaiting, hideRecorder, notifier, options, visuals };
}

function emit(
  notifier: Notifier,
  eventName:
    | "BEGIN_VIDEO_ENCODING"
    | "CONNECTED"
    | "CONNECTING"
    | "LOADING_USER_MEDIA"
    | "PROGRESS"
    | "STOPPING"
    | "USER_MEDIA_READY"
    | "WAITING_FOR_WEBCAM_PERMISSION",
  params?,
) {
  const emitter = notifier as unknown as {
    emit: (name: string, eventParams?: unknown) => void;
  };
  emitter.emit(eventName, params);
}

describe("Notifier", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("builds a hidden notifier element", () => {
    const { element, notifier } = createFixture();

    notifier.build();

    expect((element.firstElementChild as HTMLElement | null)?.style.display).toBe("none");
  });

  it("shows a notification message", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    notifier.notify("Connecting …");

    expect(element.querySelector(".notifierMessage")?.textContent).toBe("Connecting …");
  });

  // Screen reader users jump between headings, and a passing status isn't one.
  it("keeps notices out of the page's headings", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    notifier.notify("Encoding …");

    expect(element.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
  });

  // Not an error: the camera request keeps waiting for a late Allow.
  it("asks people to answer the camera prompt while it waits", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    emit(notifier, "WAITING_FOR_WEBCAM_PERMISSION");

    expect(element.querySelector(".explanation")?.textContent).toBe(
      "Please choose Allow when you're asked for camera access.",
    );
  });

  it("keeps notices local to each mounted widget", () => {
    const first = createFixture();
    const second = createFixture();
    document.body.append(first.element, second.element);
    first.notifier.build();
    second.notifier.build();

    first.notifier.notify("First notice");
    second.notifier.notify("Second notice");
    first.notifier.hide();

    expect({
      firstMessageDisplay:
        first.element.querySelector<HTMLElement>(".notifierMessage")?.style.display,
      secondMessage: second.element.querySelector(".notifierMessage")?.textContent,
      secondVisible: second.notifier.isVisible(),
    }).toEqual({
      firstMessageDisplay: "none",
      secondMessage: "Second notice",
      secondVisible: true,
    });
  });

  it("keeps encoding notices inside the fixed frame after portrait camera metadata", () => {
    const { element, notifier, options, visuals } = createFixture();
    options.video.width = 400;
    options.video.height = 300;
    vi.spyOn(visuals, "getRecorderWidth").mockReturnValue({ value: 300, unit: "px" });
    vi.spyOn(visuals, "getRecorderHeight").mockReturnValue({ value: 400, unit: "px" });
    notifier.build();

    emit(notifier, "USER_MEDIA_READY");
    notifier.notify("Encoding");

    expect(element.querySelector(".notifier")).toMatchObject({
      style: { width: "100%", height: "100%" },
    });
  });

  it("shows an optional explanation", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    notifier.notify("Unable to record", "Camera access was denied");

    expect(element.querySelector(".explanation")?.textContent).toBe(
      "Camera access was denied",
    );
  });

  // Reconnecting showed "Connecting …" above the offline hint of the error before.
  it("drops the previous explanation for a notice without one", () => {
    const { element, notifier } = createFixture();
    notifier.build();
    notifier.notify(
      "Unable to connect to the server",
      "Your device appears to be offline.",
    );

    emit(notifier, "CONNECTING");

    expect(element.querySelector<HTMLElement>(".explanation")?.style.display).toBe(
      "none",
    );
  });

  it("reports a visible state after notifying", () => {
    const { notifier } = createFixture();
    notifier.build();

    notifier.notify("Connected");

    expect(notifier.isVisible()).toBe(true);
  });

  it("hides the recorder while notifying", () => {
    const { hideRecorder, notifier } = createFixture();
    notifier.build();

    notifier.notify("Connected");

    expect(hideRecorder).toHaveBeenCalledOnce();
  });

  it("ends waiting for an ordinary notification", () => {
    const { endWaiting, notifier } = createFixture();
    notifier.build();

    notifier.notify("Connected");

    expect(endWaiting).toHaveBeenCalledOnce();
  });

  it("renders errors as blocking problem notifications", () => {
    const { element, notifier } = createFixture();
    const error = {
      explanation: "Allow camera access and try again",
      getClassList: () => ["webcam-problem"],
      message: "Camera unavailable",
    };
    notifier.build();

    notifier.error(error);

    expect(element.querySelector(".notifier")).toMatchObject({
      className: "notifier webcam-problem blocking",
      textContent: "☹ Camera unavailableAllow camera access and try again",
    });
  });

  it("emits BLOCKING for an error notification", () => {
    const { notifier } = createFixture();
    const listener = vi.fn();
    const error = {
      getClassList: () => undefined,
      message: "Camera unavailable",
    };
    notifier.on("BLOCKING", listener);
    notifier.build();

    notifier.error(error);

    expect(listener).toHaveBeenCalledOnce();
  });

  it("announces notices politely to screen readers", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    notifier.notify("Connecting …");

    const notifierElement = element.querySelector(".notifier");

    expect({
      role: notifierElement?.getAttribute("role"),
      live: notifierElement?.getAttribute("aria-live"),
    }).toEqual({ role: "status", live: "polite" });
  });

  it("announces blocking errors to screen readers right away", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    notifier.error({ getClassList: () => undefined, message: "Camera unavailable" });

    const notifierElement = element.querySelector(".notifier");

    expect({
      role: notifierElement?.getAttribute("role"),
      live: notifierElement?.getAttribute("aria-live"),
    }).toEqual({ role: "alert", live: "assertive" });
  });

  it("responds to the connecting event", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    emit(notifier, "CONNECTING");

    expect(element.querySelector(".notifierMessage")?.textContent).toBe("Connecting …");
  });

  // Sites for Deaf communities elsewhere translate them, and apps may say "camera".
  it.each([
    { eventName: "CONNECTING", text: { connecting: "Verbinde" }, message: "Verbinde …" },
    {
      eventName: "LOADING_USER_MEDIA",
      text: { loadingCamera: "Loading camera" },
      message: "Loading camera …",
    },
    { eventName: "CONNECTED", text: { connected: "Verbunden" }, message: "Verbunden" },
  ] as const)(
    "shows the configured text on $eventName",
    ({ eventName, text, message }) => {
      const { element, notifier, options } = createFixture();
      Object.assign(options.text, text);
      notifier.build();

      emit(notifier, eventName);

      expect(element.querySelector(".notifierMessage")?.textContent).toBe(message);
    },
  );

  it("explains the camera prompt in the configured words", () => {
    const { element, notifier, options } = createFixture();
    options.text.waitingForCameraHint = "Bitte tippe auf Erlauben.";
    notifier.build();

    emit(notifier, "WAITING_FOR_WEBCAM_PERMISSION");

    expect(element.querySelector(".explanation")?.textContent).toBe(
      "Bitte tippe auf Erlauben.",
    );
  });

  it("explains in plain text that the recording limit was reached", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    emit(notifier, "STOPPING", { limitReached: true });

    expect(element.querySelector(".notifierMessage")?.textContent).toBe(
      "Limit reached.\nTeleporting …",
    );
  });

  // After Stop, the "Teleporting …" notice shows how much the server has confirmed.
  it("shows combined audio and video progress in whole percentages", () => {
    const { element, notifier, options } = createFixture();
    options.audio.enabled = true;
    notifier.build();
    emit(notifier, "STOPPING", {});

    emit(notifier, "PROGRESS", {
      frameProgress: "50.75%",
      sampleProgress: "25.5%",
    });

    expect(element.querySelector(".explanation")?.textContent).toBe(
      "Video: 50%, Audio: 25%",
    );
  });

  it("hides the upload progress once encoding begins", () => {
    const { element, notifier } = createFixture();
    notifier.build();
    emit(notifier, "STOPPING", {});
    emit(notifier, "PROGRESS", { frameProgress: "100%" });

    emit(notifier, "BEGIN_VIDEO_ENCODING");

    expect(element.querySelector<HTMLElement>(".explanation")?.style.display).toBe(
      "none",
    );
  });

  it("leaves the hidden notice alone while recording", () => {
    const { element, notifier } = createFixture();
    notifier.build();

    emit(notifier, "PROGRESS", { frameProgress: "50.75%" });

    expect(element.querySelector(".explanation")).toBeNull();
  });

  // Every rewrite of the live region would be announced again, even with the same text.
  it("keeps the explanation untouched while the whole percentage stays the same", () => {
    const { element, notifier } = createFixture();
    notifier.build();
    emit(notifier, "STOPPING", {});
    emit(notifier, "PROGRESS", { frameProgress: "87.23%" });
    const textNode = element.querySelector(".explanation")?.firstChild;

    emit(notifier, "PROGRESS", { frameProgress: "87.91%" });

    expect(element.querySelector(".explanation")?.firstChild).toBe(textNode);
  });

  it("applies an entertainment background class", () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const { element, notifier, options } = createFixture();
    options.notifier.entertain = true;
    notifier.build();

    notifier.notify("Encoding …", undefined, { entertain: true });
    random.mockRestore();

    expect(element.querySelector(".notifier")?.className).toBe("notifier entertain bg1");
  });

  // Long waits get a fresh animation every interval, never the one on screen 🎞️
  it("keeps changing the entertainment background while the wait lasts", () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const { element, notifier, options } = createFixture();
    options.notifier.entertain = true;
    notifier.build();
    notifier.notify("Encoding …", undefined, { entertain: true });

    vi.advanceTimersByTime(options.notifier.entertainInterval * 2);
    random.mockRestore();

    expect(element.querySelector(".notifier")?.className).toBe("notifier entertain bg3");
  });

  // A leftover swap would turn a later notice, like an error, into a wait animation.
  it("stops changing the background once the wait is over", () => {
    vi.useFakeTimers();
    const { element, notifier, options } = createFixture();
    options.notifier.entertain = true;
    notifier.build();
    notifier.notify("Encoding …", undefined, { entertain: true });
    notifier.notify("Connected");

    vi.advanceTimersByTime(options.notifier.entertainInterval);

    expect(element.querySelector(".notifier")?.className).toBe("notifier");
  });

  it("hides the notifier", () => {
    const { notifier } = createFixture();
    notifier.build();
    notifier.notify("Connected");

    notifier.hide();

    expect(notifier.isVisible()).toBe(false);
  });
});
