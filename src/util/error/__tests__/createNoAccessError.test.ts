import mergeWithDefaultOptions from "../../options/mergeWithDefaultOptions";
import createNoAccessError from "../createNoAccessError";

describe("createNoAccessError fn", () => {
  // Nobody answered for minutes, which doesn't mean the system blocks the camera.
  it("asks people to allow camera access", () => {
    const options = mergeWithDefaultOptions({ reportErrors: false });

    expect(createNoAccessError(options)).toMatchObject({
      explanation:
        "Please allow camera access when asked. If you already did, check that no other app is using your webcam.",
      message: "Unable to access webcam",
    });
  });
});
