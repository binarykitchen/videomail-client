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
 * - Frames follow a fixed plan, so the frame rate stays on target. See planNextFrame().
 */

// What the loop needs from window's own requestAnimationFrame and cancelAnimationFrame.
export interface FrameScheduler {
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(handle: number): void;
}

interface FrameLoopOptions {
  fps: number;
  /*
   * Returns false when it couldn't take the frame, e.g. while the previous one is still
   * encoding. The loop then asks again on its next tick, instead of losing a whole frame
   * interval: at 15 fps, a 70 ms encode used to halve capture to 7.5 fps.
   */
  onFrame: () => boolean;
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
  private onFrame: (() => boolean) | undefined;
  private scheduler: FrameScheduler;
  private running = false;
  private pendingFrame: PendingFrame | undefined;
  // When the next frame is planned, on performance.now()'s clock. 0 makes the first one due.
  private nextFrameAtMs = 0;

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

  private isFrameDue(nowMs: number) {
    return nowMs >= this.nextFrameAtMs - EARLY_FRAME_TOLERANCE_MS;
  }

  /*
   * Plans from the frame's own slot, not from now 📐
   *
   * Animation frames rarely line up with the frame interval. Planning from now added
   * that gap to every single frame, so frames snapped to whole animation frames: at
   * 60 Hz, 18 fps came out as 20 fps, 24 fps as 20 and 25 fps as 30. Planning from the
   * slot lets early and late frames even out, so the average stays on target.
   */
  private planNextFrame(nowMs: number) {
    this.nextFrameAtMs += this.frameIntervalMs;

    // A whole frame behind, e.g. after a pause or a slow encoder: start a fresh plan,
    // rather than firing a burst of frames to catch up.
    if (this.nextFrameAtMs <= nowMs) {
      this.nextFrameAtMs = nowMs + this.frameIntervalMs;
    }
  }

  private handleFrame() {
    if (!this.running) {
      return;
    }

    // A monotonic clock. Date.now() jumps whenever the system clock gets adjusted.
    const nowMs = performance.now();

    // A frame the callback couldn't take keeps its slot, so the next tick tries again.
    if (this.isFrameDue(nowMs) && this.onFrame?.() !== false) {
      this.planNextFrame(nowMs);
    }

    // onFrame may have stopped the loop, or restarted it with a fresh request already.
    // Ask isRunning() again, as the narrowed `this.running` above can be out of date.
    if (this.isRunning() && !this.pendingFrame) {
      this.requestFrame();
    }
  }
}

export default FrameLoop;
