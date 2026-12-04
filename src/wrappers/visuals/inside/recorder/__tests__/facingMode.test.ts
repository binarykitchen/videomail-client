import mergeWithDefaultOptions from "../../../../../util/options/mergeWithDefaultOptions";
import FacingMode from "../facingMode";
import createVisuals from "./createVisuals";

describe("FacingMode", () => {
  it("builds a hidden camera-switch button", () => {
    const { element, visuals } = createVisuals();
    const facingMode = new FacingMode(visuals, mergeWithDefaultOptions());

    facingMode.build();

    expect(element.querySelector<HTMLButtonElement>(".facingMode")).toMatchObject({
      style: expect.objectContaining({ display: "none" }),
    });
  });

  it("renders a decorative SVG for the camera-switch icon", () => {
    const { element, visuals } = createVisuals();
    const facingMode = new FacingMode(visuals, mergeWithDefaultOptions());

    facingMode.build();

    expect(
      element.querySelector(".facingMode > svg[aria-hidden='true'] > path"),
    ).toBeInstanceOf(SVGElement);
  });

  it("shows the camera-switch button", () => {
    const { element, visuals } = createVisuals();
    const facingMode = new FacingMode(visuals, mergeWithDefaultOptions());
    facingMode.build();

    facingMode.show();

    expect(element.querySelector<HTMLElement>(".facingMode")?.style.display).toBe("");
  });

  it("gives the camera-switch button a name and keeps it from submitting forms", () => {
    const { element, visuals } = createVisuals();
    const facingMode = new FacingMode(visuals, mergeWithDefaultOptions());

    facingMode.build();

    const button = element.querySelector<HTMLButtonElement>(".facingMode");

    expect({
      type: button?.type,
      label: button?.getAttribute("aria-label"),
      title: button?.title,
    }).toEqual({ type: "button", label: "Switch camera", title: "Switch camera" });
  });

  it("emits a switch event when clicked", () => {
    const { element, visuals } = createVisuals();
    const facingMode = new FacingMode(visuals, mergeWithDefaultOptions());
    const listener = vi.fn();
    facingMode.on("SWITCH_FACING_MODE", listener);
    facingMode.build();

    element.querySelector<HTMLButtonElement>(".facingMode")?.click();

    expect(listener).toHaveBeenCalledOnce();
  });
});
