import getOrCreateChild from "../../../../util/html/getOrCreateChild";
import hideElement from "../../../../util/html/hideElement";
import showElement from "../../../../util/html/showElement";
import type Visuals from "../../../visuals";

class RecordNote {
  private readonly visuals: Visuals;
  private recordNoteElement: HTMLElement | null | undefined;
  private limitNoteElement: HTMLElement | undefined;

  constructor(visuals: Visuals) {
    this.visuals = visuals;
  }

  public build() {
    this.recordNoteElement = getOrCreateChild(
      this.visuals.getElement(),
      "p",
      "recordNote",
    );
    this.limitNoteElement = getOrCreateChild(
      this.visuals.getElement(),
      "p",
      "recordLimitNote",
      (element) => {
        element.setAttribute("role", "status");
      },
    );
    this.hide();
  }

  public stop() {
    this.hide();

    this.recordNoteElement?.classList.remove("near");
    this.recordNoteElement?.classList.remove("nigh");
    this.setLimitNote("");
  }

  public setLimitNote(message: string) {
    if (this.limitNoteElement) {
      this.limitNoteElement.textContent = message;
    }
  }

  public setNear() {
    this.recordNoteElement?.classList.add("near");
  }

  public setNigh() {
    this.recordNoteElement?.classList.add("nigh");
  }

  public hide() {
    hideElement(this.recordNoteElement);
  }

  public show() {
    showElement(this.recordNoteElement);
  }
}

export default RecordNote;
