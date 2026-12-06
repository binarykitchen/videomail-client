import RecordingBudget from "../RecordingBudget";

describe("RecordingBudget", () => {
  const INITIAL = { remainingBytes: 1000, mediaCount: 0, maxFrameBytes: 400 };

  it("reserves the largest possible conversion until the server confirms the write", () => {
    const budget = new RecordingBudget(INITIAL);

    budget.reserve(200, "image/webp");
    budget.reserve(150, "image/jpeg");
    budget.reserve(160);
    const beforeConfirmation = budget.reserve(150, "image/jpeg");

    budget.acknowledge({ ...INITIAL, remainingBytes: 590, mediaCount: 2 });
    const afterConfirmation = budget.reserve(150, "image/jpeg");

    expect({
      beforeConfirmation,
      afterConfirmation,
      overLimit: budget.reserve(31),
    }).toEqual({
      beforeConfirmation: "full",
      afterConfirmation: "near",
      overLimit: "full",
    });
  });

  it("warns once at 10% remaining and lets the next message use exactly the room left", () => {
    const budget = new RecordingBudget(INITIAL);

    expect([
      budget.reserve(899),
      budget.reserve(1),
      budget.reserve(100),
      budget.reserve(1),
    ]).toEqual(["ok", "near", "ok", "full"]);
  });

  it("rejects a budget that confirms media the recorder has not sent", () => {
    const budget = new RecordingBudget(INITIAL);

    expect(() => {
      budget.acknowledge({ ...INITIAL, remainingBytes: 900, mediaCount: 1 });
    }).toThrow("inconsistent recording budget");
  });
});
