import encodePcm16 from "../encodePcm16";

describe("encodePcm16", () => {
  // The server reads little-endian 16-bit PCM, the byte order of every device we run on.
  it("encodes full-scale samples as 16-bit PCM bytes", () => {
    const bytes = encodePcm16(new Float32Array([1, -1, 0, 0.25]));

    expect(Array.from(bytes)).toEqual([0xff, 0x7f, 0x01, 0x80, 0x00, 0x00, 0xff, 0x1f]);
  });

  it("clamps out-of-range samples and turns NaN into silence", () => {
    const bytes = encodePcm16(new Float32Array([2, -2, Number.NaN]));

    expect(Array.from(new Int16Array(bytes.buffer))).toEqual([32_767, -32_767, 0]);
  });
});
