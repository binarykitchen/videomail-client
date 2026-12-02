import FrameLoop from "../FrameLoop";

// A scheduler the test ticks by hand, instead of the browser's animation frames.
function createManualScheduler() {
  const callbacks = new Map<number, () => void>();
  let nextHandle = 1;

  return {
    requestAnimationFrame: vi.fn((callback: () => void) => {
      const handle = nextHandle++;
      callbacks.set(handle, callback);

      return handle;
    }),
    cancelAnimationFrame: vi.fn((handle: number) => {
      callbacks.delete(handle);
    }),
    // Runs each pending callback once, like one animation frame.
    tick() {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach((callback) => {
        callback();
      });
    },
    getPendingCount: () => callbacks.size,
  };
}

describe("FrameLoop", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // At 10 fps a frame is due every 100 ms, accepting animation frames up to 8.5 ms early.
  it("calls onFrame at most fps times a second", () => {
    const scheduler = createManualScheduler();
    const onFrame = vi.fn();
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.start();

    for (const nowMs of [50, 95, 150, 190]) {
      vi.setSystemTime(nowMs);
      scheduler.tick();
    }

    expect(onFrame).toHaveBeenCalledTimes(2);
  });

  it("cancels its pending frame when stopped", () => {
    const scheduler = createManualScheduler();
    const loop = new FrameLoop({ fps: 10, onFrame: vi.fn() }, scheduler);

    loop.start();
    loop.stop();

    expect(scheduler.getPendingCount()).toBe(0);
  });

  it("leaves no request behind with the old scheduler after a switch", () => {
    const animationFrames = createManualScheduler();
    const timeouts = createManualScheduler();
    const loop = new FrameLoop({ fps: 10, onFrame: vi.fn() }, animationFrames);

    loop.start();
    loop.stop();
    loop.setScheduler(timeouts);
    loop.start();

    expect({
      animationFrames: animationFrames.getPendingCount(),
      timeouts: timeouts.getPendingCount(),
    }).toEqual({ animationFrames: 0, timeouts: 1 });
  });

  it("never calls onFrame again once disposed", () => {
    const scheduler = createManualScheduler();
    const onFrame = vi.fn();
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.dispose();
    loop.start();
    vi.setSystemTime(1000);
    scheduler.tick();

    expect(onFrame).not.toHaveBeenCalled();
  });
});
