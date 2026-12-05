import getFrameQuality from "../getFrameQuality";

describe("getFrameQuality", () => {
  it("keeps the configured quality while the send buffer is up to a quarter full", () => {
    expect(getFrameQuality(0.42, 0.25)).toBe(0.42);
  });

  it("halves the quality where backpressure stops capture", () => {
    expect(getFrameQuality(0.42, 1)).toBeCloseTo(0.21);
  });

  it("lowers the quality in a straight line in between", () => {
    expect(getFrameQuality(0.4, 0.625)).toBeCloseTo(0.3);
  });
});
