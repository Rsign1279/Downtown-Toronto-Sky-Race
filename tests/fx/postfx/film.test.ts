import { describe, expect, it } from "vitest";
import { applyGradeRgb, buildLut, gradeFor, LUT_SIZE, sampleLut } from "../../../src/fx/postfx/math";

describe("film grading", () => {
  it("round-trips the full 32 cubed identity grid, off-grid colors and clamped boundaries", () => {
    expect(LUT_SIZE).toBe(32);
    const lut = buildLut(32, null);
    expect(lut).toHaveLength(32 ** 3 * 4);
    let worst = 0;
    function check(r: number, g: number, b: number) {
      const result = sampleLut(lut, 32, r, g, b);
      for (const [index, value] of [r, g, b].entries()) {
        worst = Math.max(worst, Math.abs(result[index]! - Math.min(1, Math.max(0, value))));
      }
    }
    for (let i = 0; i < 32 ** 3; i++) {
      check((i % 32) / 31, (Math.floor(i / 32) % 32) / 31, Math.floor(i / 1024) / 31);
    }
    for (let i = 0; i < 1024; i++) check(i / 1023, ((i * 77) % 1024) / 1023, 1 - i / 1023);
    check(-0.1, 1.2, 0.374);
    expect(worst).toBeLessThan(1 / 255);
  });

  it("uses the correct tetrahedron for all six fractional orderings and ties", () => {
    // At cube corners xy, yz and xz interpolate to pairwise minima inside
    // each tetrahedron. Trilinear interpolation gives products instead.
    const lut = new Float32Array(8 * 4);
    for (let i = 0; i < 8; i++) {
      const x = i & 1, y = (i >> 1) & 1, z = i >> 2;
      lut.set([x * y, y * z, x * z, 1], i * 4);
    }
    const values = [0, 0.125, 0.5, 0.875, 1];
    for (const x of values) for (const y of values) for (const z of values) {
      expect(sampleLut(lut, 2, x, y, z)).toEqual([Math.min(x, y), Math.min(y, z), Math.min(x, z)]);
    }
  });
});

it("grades the actual film LUT for sunlight, blue hour, neon and overcast skies", () => {
  const day = gradeFor("day", "dry", "film");
  const morning = gradeFor("morning", "dry", "film");
  const dusk = gradeFor("dusk", "dry", "film");
  const blue = gradeFor("blueHour", "dry", "film");
  const night = gradeFor("night", "dry", "film");
  const rain = gradeFor("day", "rain", "film");
  const snow = gradeFor("day", "snow", "film");
  expect(gradeFor("unknown" as Parameters<typeof gradeFor>[0], "dry", "film")).toEqual(day);
  expect(gradeFor("night", "rain", "film")).toEqual(rain);
  expect(gradeFor("dusk", "snow", "film")).toEqual(snow);
  expect(night.saturation).toBeGreaterThan(day.saturation);
  expect(snow.saturation).toBeLessThan(rain.saturation);
  expect(rain.saturation).toBeLessThan(day.saturation);

  function warmth(params: typeof day) {
    const lut = buildLut(LUT_SIZE, params);
    expect(lut.every(value => Number.isFinite(value) && value >= 0 && value <= 1)).toBe(true);
    for (const level of [0, 0.08, 0.18, 0.44, 0.75, 0.9, 1]) {
      const rgb = sampleLut(lut, LUT_SIZE, level, level, level);
      const direct = applyGradeRgb(level, level, level, params);
      rgb.forEach((c, i) => expect(Math.abs(c - direct[i]!)).toBeLessThan(1 / 255));
    }
    const [red, , blue] = sampleLut(lut, LUT_SIZE, 0.4, 0.4, 0.4);
    return red - blue;
  }
  const neutral = warmth(day);
  expect(Math.abs(neutral)).toBeLessThan(0.02);
  const warm = warmth(morning);
  expect(warm).toBeGreaterThan(neutral);
  expect(warmth(dusk)).toBeGreaterThan(warm);
  for (const cool of [night, blue, rain, snow]) expect(warmth(cool)).toBeLessThan(neutral);
  const [r, g, b] = applyGradeRgb(0.12, 0.12, 0.12, day);
  expect(Math.min(g, b)).toBeGreaterThan(r);
  const [hr, hg, hb] = applyGradeRgb(0.8, 0.8, 0.8, day);
  expect(hr).toBeGreaterThan(hg);
  expect(hg).toBeGreaterThan(hb);
});
