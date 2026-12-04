import type { VideomailClientOptions } from "../../../../types/options";
import type { DespotEmitter } from "../../../../util/Despot";
import Despot from "../../../../util/Despot";
import getOrCreateChild from "../../../../util/html/getOrCreateChild";
import hideElement from "../../../../util/html/hideElement";
import showElement from "../../../../util/html/showElement";
import type Visuals from "../../../visuals";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function createSwitchCameraIcon(ownerDocument: Document) {
  const icon = ownerDocument.createElementNS(SVG_NAMESPACE, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "24");
  icon.setAttribute("height", "24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  icon.setAttribute("pointer-events", "none");
  icon.style.display = "block";
  icon.style.margin = "0 auto";

  const curves = ownerDocument.createElementNS(SVG_NAMESPACE, "path");
  curves.setAttribute("d", "M6 7 A8 8 0 0 1 20 12 M18 17 A8 8 0 0 1 4 12");
  curves.setAttribute("fill", "none");
  curves.setAttribute("stroke", "currentColor");
  curves.setAttribute("stroke-width", "1.75");
  curves.setAttribute("stroke-linecap", "round");

  const arrowheads = ownerDocument.createElementNS(SVG_NAMESPACE, "path");
  arrowheads.setAttribute("d", "M16.5 11 H23.5 L20 16 Z M0.5 13 H7.5 L4 8 Z");
  arrowheads.setAttribute("fill", "currentColor");

  icon.append(curves, arrowheads);

  return icon;
}

class FacingMode extends Despot {
  private readonly visuals: Visuals;
  private facingModeElement?: HTMLElement | null | undefined;

  constructor(
    visuals: Visuals,
    options: VideomailClientOptions,
    emitter?: DespotEmitter,
  ) {
    super("Facing Mode", options, emitter);

    this.visuals = visuals;
  }

  private initEvents() {
    this.on("ERROR", () => {
      this.hide();
    });
  }

  // Host markup keeps its own label and behaviour; only a new button gets ours.
  private setUpButton(button: HTMLButtonElement) {
    const switchCameraLabel = this.options.text.buttons.switchCamera;

    // Without a type, a button inside a form submits it, e.g. on Enter.
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", switchCameraLabel);
    button.title = switchCameraLabel;
    button.append(createSwitchCameraIcon(button.ownerDocument));

    button.onclick = (e?) => {
      e?.preventDefault();

      try {
        this.emit("SWITCH_FACING_MODE");
      } catch (exc) {
        this.emit("ERROR", { exc });
      }
    };
  }

  public build() {
    this.facingModeElement = getOrCreateChild(
      this.visuals.getElement(),
      "button",
      "facingMode",
      (button) => {
        this.setUpButton(button);
      },
    );
    this.hide();

    this.initEvents();
  }

  public hide() {
    hideElement(this.facingModeElement);
  }

  public show() {
    showElement(this.facingModeElement);
  }

  public unload() {
    this.removeAllListeners();
  }
}

export default FacingMode;
