import stringifyJson from "../stringifyJson";

describe("stringifyJson", () => {
  it("replaces circular references with [Circular], like fast-safe-stringify", () => {
    const report: { status: number; self?: unknown } = { status: 503 };
    report.self = report;

    expect(stringifyJson(report)).toBe('{"status":503,"self":"[Circular]"}');
  });

  it("writes shared references that aren't circular in full", () => {
    const device = { label: "Logitech BRIO" };

    expect(stringifyJson({ camera: device, devices: [device] })).toBe(
      '{"camera":{"label":"Logitech BRIO"},"devices":[{"label":"Logitech BRIO"}]}',
    );
  });
});
