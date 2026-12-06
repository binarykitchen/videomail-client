import getFrameDrawRect from "../getFrameDrawRect";

describe("getFrameDrawRect fn", () => {
  // A portrait iPhone camera picture, captured at 400×300 at most.
  const PORTRAIT_FRAME = { width: 224, height: 300 };

  it("fills the frame when the picture keeps its shape", () => {
    expect(getFrameDrawRect({ width: 480, height: 640 }, PORTRAIT_FRAME)).toEqual({
      x: 0,
      y: 0,
      width: 224,
      height: 300,
    });
  });

  it.each([
    {
      turn: "portrait to landscape",
      picture: { width: 640, height: 480 },
      frame: PORTRAIT_FRAME,
      rect: { x: 0, y: 66, width: 224, height: 168 },
    },
    {
      turn: "landscape to portrait",
      picture: { width: 480, height: 640 },
      frame: { width: 400, height: 300 },
      rect: { x: 88, y: 0, width: 225, height: 300 },
    },
  ])("fits the picture inside after a turn from $turn", ({ picture, frame, rect }) => {
    expect(getFrameDrawRect(picture, frame)).toEqual(rect);
  });
});
