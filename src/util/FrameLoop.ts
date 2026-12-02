/*
 * The recorder's frame loop, replacing animitter 🎞️
 *
 * animitter needed Node's events module, so our browser bundles had to carry Node
 * polyfills. This keeps just what the recorder uses:
 *
 * - It runs on animation frames and calls onFrame at most `fps` times a second.
 * - Its scheduler can be swapped: background tabs pause animation frames, so the
 *   recorder switches to timeouts there.
 * - Only one frame request is ever pending. animitter left the old scheduler's
 *   request behind on every swap, which piled up extra callbacks.
 */

// What the loop needs from window's own requestAnimationFrame and cancelAnimationFrame.
export interface FrameScheduler {
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(handle: number): void;
}

interface FrameLoopOptions {
  fps: number;
  onFrame: () => void;
}

interface PendingFrame {
  scheduler: FrameScheduler;
  handle: number;
}

/*
 * Animation frames tick at about 60 Hz. A frame arriving up to half a tick early
 * still counts, or the next one would come too late. Same tolerance as animitter.
 */
const EARLY_FRAME_TOLERANCE_MS = Math.ceil(1000 / 60) / 2;

class FrameLoop {
  private readonly frameIntervalMs: number;
  private onFrame: (() => void) | undefined;
  private scheduler: FrameScheduler;
  private running = false;
  private pendingFrame: PendingFrame | undefined;
  private lastFrameAtMs = Date.now();

  public constructor(
    { fps, onFrame }: FrameLoopOptions,
    scheduler: FrameScheduler = window,
  ) {
    // Like animitter, a missing or endless frame rate means every animation frame.
    this.frameIntervalMs = fps > 0 ? 1000 / fps : 0;
    this.onFrame = onFrame;
    this.scheduler = scheduler;
  }

  public start() {
    if (this.running) {
      return;
    }

    this.running = true;
    this.requestFrame();
  }

  public stop() {
    this.running = false;
    this.cancelPendingFrame();
  }

  // For good: a disposed loop never calls onFrame again, even when started.
  public dispose() {
    this.stop();
    this.onFrame = undefined;
  }

  public isRunning() {
    return this.running;
  }

  public getScheduler() {
    return this.scheduler;
  }

  // Takes effect with the next frame request, so restart a running loop to switch now.
  public setScheduler(scheduler: FrameScheduler) {
    this.scheduler = scheduler;
  }

  private requestFrame() {
    const scheduler = this.scheduler;
    const handle = scheduler.requestAnimationFrame(() => {
      this.pendingFrame = undefined;
      this.handleFrame();
    });

    this.pendingFrame = { scheduler, handle };
  }

  private cancelPendingFrame() {
    const pendingFrame = this.pendingFrame;
    this.pendingFrame = undefined;

    // Only the scheduler that made a request can cancel it: their handles don't mix.
    pendingFrame?.scheduler.cancelAnimationFrame(pendingFrame.handle);
  }

  private isFrameDue() {
    return (
      Date.now() - this.lastFrameAtMs >= this.frameIntervalMs - EARLY_FRAME_TOLERANCE_MS
    );
  }

  private handleFrame() {
    if (!this.running) {
      return;
    }

    if (this.isFrameDue()) {
      this.lastFrameAtMs = Date.now();
      this.onFrame?.();
    }

    // onFrame may have stopped the loop, or restarted it with a fresh request already.
    // Ask isRunning() again, as the narrowed `this.running` above can be out of date.
    if (this.isRunning() && !this.pendingFrame) {
      this.requestFrame();
    }
  }
}

export default FrameLoop;
