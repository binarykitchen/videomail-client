import FrameLoop from "../FrameLoop";

// The loop reads performance.now(). Tests move this clock by hand.
const clock = { nowMs: 0 };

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

// Ticks like a 60 Hz display, moving the clock along with each animation frame.
function tickAt60Hz(scheduler: ReturnType<typeof createManualScheduler>, count: number) {
  for (let tick = 1; tick <= count; tick++) {
    clock.nowMs = (tick * 1000) / 60;
    scheduler.tick();
  }
}

describe("FrameLoop", () => {
  beforeEach(() => {
    clock.nowMs = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock.nowMs);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // At 10 fps frames are planned 100 ms apart, accepting animation frames up to 8.5 ms early.
  it("calls onFrame at most fps times a second", () => {
    const scheduler = createManualScheduler();
    const onFrame = vi.fn(() => true);
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.start();

    for (const nowMs of [50, 95, 150, 190]) {
      clock.nowMs = nowMs;
      scheduler.tick();
    }

    expect(onFrame).toHaveBeenCalledTimes(2);
  });

  // Videomail records at 18 fps. Snapping frames to 60 Hz animation frames made it 20 fps.
  it("keeps 18 fps on average with 60 Hz animation frames", () => {
    const scheduler = createManualScheduler();
    const frameTimesMs: number[] = [];
    const loop = new FrameLoop(
      {
        fps: 18,
        onFrame: () => {
          frameTimesMs.push(clock.nowMs);
          return true;
        },
      },
      scheduler,
    );

    loop.start();
    // Ten seconds' worth of animation frames.
    tickAt60Hz(scheduler, 600);

    const firstFrameAtMs = frameTimesMs[0] ?? 0;
    const lastFrameAtMs = frameTimesMs.at(-1) ?? 0;
    const averageIntervalMs =
      (lastFrameAtMs - firstFrameAtMs) / (frameTimesMs.length - 1);

    expect(averageIntervalMs).toBeCloseTo(1000 / 18, 0);
  });

  it("tries a frame again on the next tick while the previous one is still encoding", () => {
    const scheduler = createManualScheduler();
    let encoding = true;
    const onFrame = vi.fn(() => !encoding);
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.start();
    clock.nowMs = 100;
    scheduler.tick();
    encoding = false;
    clock.nowMs = 116;
    scheduler.tick();

    expect(onFrame).toHaveBeenCalledTimes(2);
  });

  // After a pause or a slow encoder, a burst of catch-up frames would only waste work.
  it("starts a fresh plan after falling behind instead of bursting to catch up", () => {
    const scheduler = createManualScheduler();
    const onFrame = vi.fn(() => true);
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.start();

    for (const nowMs of [0, 1000, 1016, 1033]) {
      clock.nowMs = nowMs;
      scheduler.tick();
    }

    expect(onFrame).toHaveBeenCalledTimes(2);
  });

  it("cancels its pending frame when stopped", () => {
    const scheduler = createManualScheduler();
    const loop = new FrameLoop({ fps: 10, onFrame: vi.fn(() => true) }, scheduler);

    loop.start();
    loop.stop();

    expect(scheduler.getPendingCount()).toBe(0);
  });

  it("leaves no request behind with the old scheduler after a switch", () => {
    const animationFrames = createManualScheduler();
    const timeouts = createManualScheduler();
    const loop = new FrameLoop({ fps: 10, onFrame: vi.fn(() => true) }, animationFrames);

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
    const onFrame = vi.fn(() => true);
    const loop = new FrameLoop({ fps: 10, onFrame }, scheduler);

    loop.dispose();
    loop.start();
    clock.nowMs = 1000;
    scheduler.tick();

    expect(onFrame).not.toHaveBeenCalled();
  });
});
