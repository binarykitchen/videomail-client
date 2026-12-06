import mergeWithDefaultOptions from "../options/mergeWithDefaultOptions";
import ScreenWakeLock from "../ScreenWakeLock";

// A stand-in for the browser's lock: release() and its "release" event are all we use.
function createSentinel() {
  return Object.assign(new EventTarget(), {
    release: vi.fn(() => Promise.resolve()),
  });
}

// jsdom has no Screen Wake Lock API, so each test brings its own.
function stubWakeLockRequest(request: () => Promise<unknown>) {
  const requestMock = vi.fn(request);

  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: { request: requestMock },
  });

  return requestMock;
}

// Lets a pending lock request settle.
async function settle() {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createScreenWakeLock() {
  const { logger } = mergeWithDefaultOptions({ reportErrors: false });

  return { logger, screenWakeLock: new ScreenWakeLock(logger) };
}

describe("ScreenWakeLock", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "wakeLock");
    vi.restoreAllMocks();
  });

  it("asks the browser to keep the screen awake", async () => {
    const request = stubWakeLockRequest(() => Promise.resolve(createSentinel()));
    const { screenWakeLock } = createScreenWakeLock();

    screenWakeLock.keep();
    await settle();

    expect(request).toHaveBeenCalledWith("screen");
  });

  it("asks only once while it holds a lock", async () => {
    const request = stubWakeLockRequest(() => Promise.resolve(createSentinel()));
    const { screenWakeLock } = createScreenWakeLock();

    screenWakeLock.keep();
    screenWakeLock.keep();
    await settle();
    screenWakeLock.keep();

    expect(request).toHaveBeenCalledOnce();
  });

  it("lets go when released", async () => {
    const sentinel = createSentinel();
    stubWakeLockRequest(() => Promise.resolve(sentinel));
    const { screenWakeLock } = createScreenWakeLock();
    screenWakeLock.keep();
    await settle();

    screenWakeLock.release();

    expect(sentinel.release).toHaveBeenCalledOnce();
  });

  it("lets go of a lock that only arrives after the take ended", async () => {
    const sentinel = createSentinel();
    stubWakeLockRequest(() => Promise.resolve(sentinel));
    const { screenWakeLock } = createScreenWakeLock();

    screenWakeLock.keep();
    screenWakeLock.release();
    await settle();

    expect(sentinel.release).toHaveBeenCalledOnce();
  });

  it("asks again after the browser let go of a hidden page", async () => {
    const sentinel = createSentinel();
    const request = stubWakeLockRequest(() => Promise.resolve(sentinel));
    const { screenWakeLock } = createScreenWakeLock();
    screenWakeLock.keep();
    await settle();

    sentinel.dispatchEvent(new Event("release"));
    screenWakeLock.keep();
    await settle();

    expect(request).toHaveBeenCalledTimes(2);
  });

  it("waits for the page to be visible", () => {
    const request = stubWakeLockRequest(() => Promise.resolve(createSentinel()));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { screenWakeLock } = createScreenWakeLock();

    screenWakeLock.keep();

    expect(request).not.toHaveBeenCalled();
  });

  it("carries on quietly without the Screen Wake Lock API", () => {
    const { screenWakeLock } = createScreenWakeLock();

    expect(() => {
      screenWakeLock.keep();
    }).not.toThrow();
  });

  it("logs a refusal instead of failing the take", async () => {
    stubWakeLockRequest(() => Promise.reject(new Error("Permission was denied")));
    const { logger, screenWakeLock } = createScreenWakeLock();
    const debug = vi.spyOn(logger, "debug").mockImplementation(() => undefined);

    screenWakeLock.keep();
    await settle();

    expect(debug).toHaveBeenCalledWith(
      expect.stringContaining("refused to keep the screen awake"),
    );
  });
});
