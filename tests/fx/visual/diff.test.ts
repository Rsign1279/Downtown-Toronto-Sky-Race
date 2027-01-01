import { describe, expect, it } from "vitest";
// @ts-expect-error The Node CLI helper is plain JavaScript with no declarations.
import { compare, PNG } from "../../../scripts/visual-diff.mjs";

function frame(width = 100, height = 100) {
  const image = new PNG({ width, height });
  image.data.fill(255);
  return image;
}

describe("visual regression comparison", () => {
  it("accepts identical pixels across PNG encodings", () => {
    const image = frame();
    const actual = PNG.sync.write(image, { deflateLevel: 0 });
    const expected = PNG.sync.write(image);
    expect(actual.equals(expected)).toBe(false);
    expect(compare(actual, expected)).toMatchObject({ pass: true, changed: 0, total: 10000 });
  });

  it("allows small channel noise and up to one changed pixel per thousand", () => {
    const image = frame();
    const expected = PNG.sync.write(image);
    image.data.fill(247);
    for (let i = 0; i < 10; i++) image.data[i * 4 + 2] = 246;
    expect(compare(PNG.sync.write(image), expected)).toMatchObject({ pass: true, changed: 10 });
    image.data[43] = 246;
    expect(compare(PNG.sync.write(image), expected)).toMatchObject({ pass: false, changed: 11 });
  });

  it("rejects a deliberately blacked-out square and marks its exact location in red", () => {
    const image = frame();
    const expected = PNG.sync.write(image);
    for (let y = 40; y < 45; y++) {
      for (let x = 20; x < 25; x++) image.data.writeUInt32BE(0x000000ff, 4 * (100 * y + x));
    }
    const result = compare(PNG.sync.write(image), expected);
    expect(result).toMatchObject({ pass: false, changed: 25, total: 10000 });
    const diff = PNG.sync.read(result.diff);
    expect(diff.data.readUInt32BE(4 * 4020)).toBe(0xff0000ff);
    expect(diff.data.readUInt32BE(4 * 4019)).toBe(0x7f7f7fff);
  });

  it("rejects even a one-column resize below the pixel budget", () => {
    const result = compare(PNG.sync.write(frame(1001, 2)), PNG.sync.write(frame(1000, 2)));
    expect(result).toMatchObject({ pass: false, changed: 2, total: 2002 });
  });

  it("leaves areas outside both frames transparent when the aspect ratio flips", () => {
    const result = compare(PNG.sync.write(frame(3, 2)), PNG.sync.write(frame(2, 3)));
    expect(result).toMatchObject({ pass: false, changed: 4, total: 8 });
    const diff = PNG.sync.read(result.diff);
    expect(diff.data.readUInt32BE(4 * 8)).toBe(0);
  });

  it("rejects corrupt input", () => {
    const expected = PNG.sync.write(frame());
    expect(() => compare(expected.subarray(0, 12), expected)).toThrow();
  });
});
