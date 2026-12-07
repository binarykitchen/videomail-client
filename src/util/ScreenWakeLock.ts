import type { VideomailClientOptions } from "../types/options";
import pretty from "./string/pretty";

type Logger = VideomailClientOptions["logger"];

// Hidden pages can't hold a lock, and older browsers have no Screen Wake Lock API at all.
function canRequestWakeLock() {
  return "wakeLock" in navigator && document.visibilityState !== "hidden";
}

/*
 * Keeps the screen on while a take is in progress 🔆
 *
 * Phones lock themselves when nobody touches the screen, but signers have their hands
 * busy. WebKit only keeps the display awake for audible video, never for our muted camera
 * preview. A locked screen pauses the take and lets iOS suspend the page, which can drop
 * its socket and lose the whole take.
 *
 * Browsers let go of the lock whenever the page hides, so keep() simply asks again. Without
 * the API, or when a browser says no, there's only a debug line: the take goes on anyway.
 */
class ScreenWakeLock {
  private readonly logger: Logger;

  private sentinel: WakeLockSentinel | undefined;

  private requesting = false;

  // What the recorder wants, even while a request is still pending.
  private wanted = false;

  public constructor(logger: Logger) {
    this.logger = logger;
  }

  /*
   * Call it from a tap, such as Record or Resume, for the first time: WebKit only grants
   * a lock to a recent user gesture. Later requests, e.g. back in the foreground, pass.
   */
  public keep() {
    this.wanted = true;

    if (this.sentinel || this.requesting || !canRequestWakeLock()) {
      return;
    }

    void this.request();
  }

  public release() {
    this.wanted = false;

    const sentinel = this.sentinel;
    this.sentinel = undefined;

    sentinel?.release().catch((exc: unknown) => {
      this.logger.error(`ScreenWakeLock: failed to release the lock: ${pretty(exc)}`);
    });
  }

  private async request() {
    this.requesting = true;

    try {
      // Only iOS 16.4 and newer have it, so keep() asks canRequestWakeLock() first.
      // eslint-disable-next-line compat/compat -- guarded, see above
      const sentinel = await navigator.wakeLock.request("screen");

      // The take ended while the browser was still deciding, so let go right away.
      if (!this.wanted) {
        await sentinel.release();
        return;
      }

      this.sentinel = sentinel;

      // The browser lets go on its own when the page hides. Forget it, so keep() asks again.
      sentinel.addEventListener(
        "release",
        () => {
          if (this.sentinel === sentinel) {
            this.sentinel = undefined;
          }
        },
        { once: true },
      );

      this.logger.debug("ScreenWakeLock: keeping the screen awake");
    } catch (exc) {
      this.logger.error(
        `ScreenWakeLock: the browser refused to keep the screen awake: ${pretty(exc)}`,
      );
    } finally {
      this.requesting = false;
    }
  }
}

export default ScreenWakeLock;
