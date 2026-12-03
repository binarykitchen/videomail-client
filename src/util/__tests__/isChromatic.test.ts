import isChromatic from "../isChromatic";

describe("isChromatic", () => {
  it("detects Chromatic user agent", () => {
    const agent =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 (Chromatic capture)";

    expect(isChromatic(agent)).toBe(true);
  });

  it("does not detect non-Chromatic user agent", () => {
    const agent =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

    expect(isChromatic(agent)).toBe(false);
  });
});
