import { createRequire } from "node:module";

// Reuse the PNG codec shipped with the project's pinned Playwright build.
export const { PNG } = createRequire(import.meta.url)("playwright-core/lib/utilsBundle");

const CHANNEL_TOLERANCE = 8;
const MAX_CHANGED_RATIO = 0.001;

export function compare(actualBuffer, expectedBuffer, tolerance = CHANNEL_TOLERANCE) {
  const actual = PNG.sync.read(actualBuffer);
  const expected = PNG.sync.read(expectedBuffer);
  const width = Math.max(actual.width, expected.width);
  const height = Math.max(actual.height, expected.height);
  const diff = new PNG({ width, height, fill: true });
  const sameSize = actual.width === expected.width && actual.height === expected.height;
  let changed = 0;
  let total = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inActual = x < actual.width && y < actual.height;
      const inExpected = x < expected.width && y < expected.height;
      if (!inActual && !inExpected) continue;
      total++;
      const offset = 4 * (y * width + x);
      const a = 4 * (y * actual.width + x);
      const b = 4 * (y * expected.width + x);
      let different = !inActual || !inExpected;
      for (let channel = 0; !different && channel < 4; channel++) {
        different = Math.abs(actual.data[a + channel] - expected.data[b + channel]) > tolerance;
      }

      // Highlight regressions in red over a muted grayscale reference.
      if (different) {
        changed++;
        diff.data.writeUInt32BE(0xff0000ff, offset);
      } else {
        const gray = (expected.data[b] + expected.data[b + 1] + expected.data[b + 2]) / 6;
        diff.data.fill(gray, offset, offset + 3);
        diff.data[offset + 3] = 255;
      }
    }
  }

  return { pass: sameSize && changed / total <= MAX_CHANGED_RATIO, changed, total, diff: PNG.sync.write(diff) };
}
