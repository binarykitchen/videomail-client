import isVirtualCamera from "../isVirtualCamera";

describe("isVirtualCamera", () => {
  it.each([
    "OBS Camera",
    "OBS Virtual Camera",
    "Virtual Camera",
    "ManyCam Video",
    "vCaM",
    "SplitCam",
    "DroidCam",
  ])("detects the virtual-camera label %s without capability APIs", (label) => {
    expect(isVirtualCamera({ label })).toBe(true);
  });

  // Real webcams whose names merely contain a keyword, like OBSBOT's "obs", must pass.
  it.each([
    "Integrated Camera",
    "FaceTime HD Camera",
    "USB Camera",
    "",
    "OBSBOT Tiny 2 StreamCamera",
    "OBSBOT Meet 2",
  ])("does not classify %s as virtual without capability APIs", (label) => {
    expect(isVirtualCamera({ label })).toBe(false);
  });
});
