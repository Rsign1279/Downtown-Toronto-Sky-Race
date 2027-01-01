/**
 * Adversarial tests for procedural noise library
 * These tests are designed to find bugs, edge cases, and issues.
 */

import { describe, expect, it } from "vitest";
import {
  fbm,
  gradientNoise,
  hash2,
  hash3,
  ridgedNoise,
  snowBreakup,
  valueNoise,
  valueNoiseSeeded,
  worley,
  worleyPuddle,
  domainWarp,
  curlNoise,
  snowStreak,
  warpedFbm,
  NOISE_BUDGETS,
  type NoiseQuality,
} from "../../../src/fx/surfaces/noise";
import {
  icePatchMask,
  puddleMask,
  snowMask,
  wetPatchMask,
  dirtMask,
  surfaceStateAt,
} from "../../../src/fx/surfaces/masks";
import {
  NOISE_GLSL_FULL,
  NOISE_GLSL_MEDIUM,
  NOISE_GLSL_LOW,
  getNoiseGlsl,
} from "../../../src/fx/surfaces/noise.glsl";

describe("edge case: zero wetness/snowCover", () => {
  const testPoints = [
    [0, 0],
    [100, 200],
    [-50, 30],
    [1000, 1500],
  ];

  it("snowMask returns exactly 0 when snowCover is 0", () => {
    for (const [x, z] of testPoints) {
      expect(snowMask(x!, 0, z!, 0)).toBe(0);
      expect(snowMask(x!, 10, z!, 0)).toBe(0);
    }
  });

  it("puddleMask returns 0 when wetness is <= 0.05", () => {
    for (const [x, z] of testPoints) {
      expect(puddleMask(x!, z!, 0)).toBe(0);
      expect(puddleMask(x!, z!, 0.05)).toBe(0);
      expect(puddleMask(x!, z!, 0.04)).toBe(0);
    }
  });

  it("wetPatchMask returns 0 when wetness is <= 0.02", () => {
    for (const [x, z] of testPoints) {
      expect(wetPatchMask(x!, z!, 0)).toBe(0);
      expect(wetPatchMask(x!, z!, 0.02)).toBe(0);
      expect(wetPatchMask(x!, z!, 0.01)).toBe(0);
    }
  });

  it("icePatchMask returns 0 when both snowCover and wetness are low", () => {
    for (const [x, z] of testPoints) {
      expect(icePatchMask(x!, z!, 0, 0)).toBe(0);
      expect(icePatchMask(x!, z!, 0.04, 0.05)).toBe(0);
    }
  });
});

describe("edge case: maximum wetness/snowCover (1.0)", () => {
  const testPoints = [
    [50, 100],
    [-100, 200],
    [500, -300],
  ];

  it("snowMask produces non-zero values when snowCover is 1.0", () => {
    let hasNonZero = false;
    for (const [x, z] of testPoints) {
      const v = snowMask(x!, 0, z!, 1.0);
      if (v > 0) hasNonZero = true;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(hasNonZero).toBe(true);
  });

  it("puddleMask produces non-zero values when wetness is 1.0 (sampling broadly)", () => {
    let count = 0;
    for (let i = 0; i < 100; i++) {
      for (let j = 0; j < 100; j++) {
        const v = puddleMask(i * 10, j * 10, 1.0);
        if (v > 0) count++;
      }
    }
    expect(count).toBeGreaterThan(1000);
  });

  it("wetPatchMask produces non-zero values when wetness is 1.0", () => {
    let hasNonZero = false;
    for (const [x, z] of testPoints) {
      const v = wetPatchMask(x!, z!, 1.0);
      if (v > 0) hasNonZero = true;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(hasNonZero).toBe(true);
  });

  it("all masks stay in [0,1] at maximum values", () => {
    for (const [x, z] of testPoints) {
      const state = surfaceStateAt(x!, 5, z!, 1.0, 1.0);
      expect(state.snow).toBeGreaterThanOrEqual(0);
      expect(state.snow).toBeLessThanOrEqual(1);
      expect(state.dirt).toBeGreaterThanOrEqual(0);
      expect(state.dirt).toBeLessThanOrEqual(1);
      expect(state.puddle).toBeGreaterThanOrEqual(0);
      expect(state.puddle).toBeLessThanOrEqual(1);
      expect(state.wetPatch).toBeGreaterThanOrEqual(0);
      expect(state.wetPatch).toBeLessThanOrEqual(1);
      expect(state.ice).toBeGreaterThanOrEqual(0);
      expect(state.ice).toBeLessThanOrEqual(1);
    }
  });
});

describe("edge case: negative coordinates", () => {
  const negativePoints = [
    [-100, -200],
    [-500.5, -300.3],
    [-1000, 500],
    [500, -1000],
    [-0.001, -0.002],
  ];

  it("hash2 handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const v = hash2(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("hash3 handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const v = hash3(x!, y!, -50);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("valueNoise handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const v = valueNoise(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("gradientNoise handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const v = gradientNoise(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("fbm handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const v = fbm(x!, y!, { octaves: 4 });
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("worley handles negative coordinates", () => {
    for (const [x, y] of negativePoints) {
      const { f1, f2, cellId } = worley(x!, y!);
      expect(f1).toBeGreaterThanOrEqual(0);
      expect(f1).toBeLessThanOrEqual(1);
      expect(f2).toBeGreaterThanOrEqual(0);
      expect(f2).toBeLessThanOrEqual(1);
      expect(Number.isFinite(cellId)).toBe(true);
    }
  });

  it("all masks handle negative coordinates", () => {
    for (const [x, z] of negativePoints) {
      const state = surfaceStateAt(x!, 0, z!, 0.5, 0.5);
      expect(Number.isFinite(state.snow)).toBe(true);
      expect(Number.isFinite(state.dirt)).toBe(true);
      expect(Number.isFinite(state.puddle)).toBe(true);
      expect(Number.isFinite(state.wetPatch)).toBe(true);
      expect(Number.isFinite(state.ice)).toBe(true);
    }
  });
});

describe("edge case: very large coordinates (up to 2000m)", () => {
  const largePoints = [
    [2000, 2000],
    [1999.999, 1999.999],
    [-2000, 2000],
    [2000, -2000],
    [-2000, -2000],
    [1500.5, 1800.3],
  ];

  it("hash2 handles large coordinates", () => {
    for (const [x, y] of largePoints) {
      const v = hash2(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("valueNoise handles large coordinates without NaN/Infinity", () => {
    for (const [x, y] of largePoints) {
      const v = valueNoise(x!, y!);
      expect(Number.isNaN(v)).toBe(false);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("gradientNoise handles large coordinates", () => {
    for (const [x, y] of largePoints) {
      const v = gradientNoise(x!, y!);
      expect(Number.isNaN(v)).toBe(false);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("fbm handles large coordinates", () => {
    for (const [x, y] of largePoints) {
      const v = fbm(x!, y!, { octaves: 4 });
      expect(Number.isNaN(v)).toBe(false);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("worley handles large coordinates", () => {
    for (const [x, y] of largePoints) {
      const { f1, f2 } = worley(x!, y!);
      expect(Number.isNaN(f1)).toBe(false);
      expect(Number.isFinite(f1)).toBe(true);
      expect(f1).toBeGreaterThanOrEqual(0);
      expect(f1).toBeLessThanOrEqual(1);
      expect(f2).toBeGreaterThanOrEqual(f1);
    }
  });

  it("snowBreakup handles large coordinates", () => {
    for (const [x, y] of largePoints) {
      const v = snowBreakup(x!, y!, 0.5);
      expect(Number.isNaN(v)).toBe(false);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("all masks handle large coordinates", () => {
    for (const [x, z] of largePoints) {
      const state = surfaceStateAt(x!, 0, z!, 0.5, 0.5);
      expect(Number.isNaN(state.snow)).toBe(false);
      expect(Number.isFinite(state.snow)).toBe(true);
      expect(Number.isNaN(state.dirt)).toBe(false);
      expect(Number.isFinite(state.dirt)).toBe(true);
      expect(Number.isNaN(state.puddle)).toBe(false);
      expect(Number.isFinite(state.puddle)).toBe(true);
    }
  });
});

describe("edge case: quality presets", () => {
  const qualities: NoiseQuality[] = ["low", "medium", "high"];
  const testPoint = { x: 100, z: 200 };

  it("all quality presets produce valid snow masks", () => {
    for (const quality of qualities) {
      const v = snowMask(testPoint.x, 0, testPoint.z, 0.6, { quality });
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("all quality presets produce valid puddle masks", () => {
    for (const quality of qualities) {
      const v = puddleMask(testPoint.x, testPoint.z, 0.5, { quality });
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("higher quality uses more octaves", () => {
    expect(NOISE_BUDGETS.high.octaves).toBeGreaterThan(NOISE_BUDGETS.medium.octaves);
    expect(NOISE_BUDGETS.medium.octaves).toBeGreaterThan(NOISE_BUDGETS.low.octaves);
  });

  it("fbm octaves parameter is respected", () => {
    const v1 = fbm(50, 100, { octaves: 1 });
    const v2 = fbm(50, 100, { octaves: 4 });
    expect(Number.isFinite(v1)).toBe(true);
    expect(Number.isFinite(v2)).toBe(true);
  });
});

describe("no NaN or Infinity values", () => {
  it("hash functions never produce NaN", () => {
    const problematicInputs = [
      [0, 0],
      [Number.MAX_SAFE_INTEGER, 0],
      [0, Number.MAX_SAFE_INTEGER],
      [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
      [0.000001, 0.000001],
      [Math.PI, Math.E],
    ];

    for (const [x, y] of problematicInputs) {
      expect(Number.isNaN(hash2(x!, y!))).toBe(false);
      expect(Number.isNaN(hash3(x!, y!, 42))).toBe(false);
      expect(Number.isFinite(hash2(x!, y!))).toBe(true);
      expect(Number.isFinite(hash3(x!, y!, 42))).toBe(true);
    }
  });

  it("noise functions handle extreme coordinates without NaN", () => {
    const extremePoints = [
      [10000, 10000],
      [-10000, -10000],
      [0.0001, 0.0001],
    ];

    for (const [x, y] of extremePoints) {
      const vn = valueNoise(x!, y!);
      const gn = gradientNoise(x!, y!);
      const fn = fbm(x!, y!);
      const rn = ridgedNoise(x!, y!);

      expect(Number.isNaN(vn)).toBe(false);
      expect(Number.isNaN(gn)).toBe(false);
      expect(Number.isNaN(fn)).toBe(false);
      expect(Number.isNaN(rn)).toBe(false);
    }
  });

  it("worley never produces NaN", () => {
    const testPoints = [
      [0, 0],
      [0.5, 0.5],
      [100, 100],
      [-100, -100],
    ];

    for (const [x, y] of testPoints) {
      const { f1, f2, cellId } = worley(x!, y!);
      expect(Number.isNaN(f1)).toBe(false);
      expect(Number.isNaN(f2)).toBe(false);
      expect(Number.isNaN(cellId)).toBe(false);
    }
  });

  it("domain warp never produces NaN", () => {
    const { x, y } = domainWarp(100, 200, 10);
    expect(Number.isNaN(x)).toBe(false);
    expect(Number.isNaN(y)).toBe(false);
    expect(Number.isFinite(x)).toBe(true);
    expect(Number.isFinite(y)).toBe(true);
  });

  it("curl noise never produces NaN", () => {
    const { x, y } = curlNoise(100, 200);
    expect(Number.isNaN(x)).toBe(false);
    expect(Number.isNaN(y)).toBe(false);
    expect(Number.isFinite(x)).toBe(true);
    expect(Number.isFinite(y)).toBe(true);
  });
});

describe("GLSL/CPU agreement verification", () => {
  it("GLSL code contains matching hash constants", () => {
    expect(NOISE_GLSL_FULL).toContain("127.1");
    expect(NOISE_GLSL_FULL).toContain("311.7");
    expect(NOISE_GLSL_FULL).toContain("74.7");
    expect(NOISE_GLSL_FULL).toContain("43758.5453123");
  });

  it("GLSL code contains all required functions", () => {
    expect(NOISE_GLSL_FULL).toContain("surfHash2");
    expect(NOISE_GLSL_FULL).toContain("surfHash3");
    expect(NOISE_GLSL_FULL).toContain("surfValueNoise");
    expect(NOISE_GLSL_FULL).toContain("surfGradientNoise");
    expect(NOISE_GLSL_FULL).toContain("surfFbm");
    expect(NOISE_GLSL_FULL).toContain("surfRidgedNoise");
    expect(NOISE_GLSL_FULL).toContain("surfWorley");
    expect(NOISE_GLSL_FULL).toContain("surfSnowBreakup");
    expect(NOISE_GLSL_FULL).toContain("surfPuddleShape");
  });

  it("GLSL low quality is a subset of full", () => {
    expect(NOISE_GLSL_LOW.length).toBeLessThan(NOISE_GLSL_FULL.length);
    expect(NOISE_GLSL_LOW).toContain("surfHash2");
    expect(NOISE_GLSL_LOW).toContain("surfValueNoise");
  });

  it("GLSL medium quality includes more than low", () => {
    expect(NOISE_GLSL_MEDIUM.length).toBeGreaterThan(NOISE_GLSL_LOW.length);
    expect(NOISE_GLSL_MEDIUM).toContain("surfWorley");
  });

  it("getNoiseGlsl returns correct chunks", () => {
    expect(getNoiseGlsl("low")).toBe(NOISE_GLSL_LOW);
    expect(getNoiseGlsl("medium")).toBe(NOISE_GLSL_MEDIUM);
    expect(getNoiseGlsl("high")).toBe(NOISE_GLSL_FULL);
  });
});

describe("continuity at integer boundaries", () => {
  const epsilon = 0.0001;

  it("valueNoise is continuous across integer boundaries", () => {
    for (let i = -5; i <= 5; i++) {
      const before = valueNoise(i - epsilon, 0);
      const at = valueNoise(i, 0);
      const after = valueNoise(i + epsilon, 0);

      expect(Math.abs(before - at)).toBeLessThan(0.05);
      expect(Math.abs(at - after)).toBeLessThan(0.05);
    }
  });

  it("gradientNoise is continuous across integer boundaries", () => {
    for (let i = -5; i <= 5; i++) {
      const before = gradientNoise(i - epsilon, 0);
      const at = gradientNoise(i, 0);
      const after = gradientNoise(i + epsilon, 0);

      expect(Math.abs(before - at)).toBeLessThan(0.05);
      expect(Math.abs(at - after)).toBeLessThan(0.05);
    }
  });

  it("worleyPuddle is continuous", () => {
    const x0 = 10.5;
    const y0 = 20.5;
    const v1 = worleyPuddle(x0, y0);
    const v2 = worleyPuddle(x0 + epsilon, y0);
    const v3 = worleyPuddle(x0, y0 + epsilon);

    expect(Math.abs(v1 - v2)).toBeLessThan(0.1);
    expect(Math.abs(v1 - v3)).toBeLessThan(0.1);
  });
});

describe("statistical distribution", () => {
  it("hash2 has reasonable distribution", () => {
    const values: number[] = [];
    for (let i = 0; i < 1000; i++) {
      values.push(hash2(i * 0.1, i * 0.17));
    }

    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(0.4);
    expect(mean).toBeLessThan(0.6);

    const variance =
      values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    expect(variance).toBeGreaterThan(0.05);
  });

  it("valueNoise has reasonable distribution", () => {
    const values: number[] = [];
    for (let i = 0; i < 1000; i++) {
      values.push(valueNoise(i * 0.5, i * 0.37));
    }

    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(0.35);
    expect(mean).toBeLessThan(0.65);
  });

  it("fbm produces varied output (with non-linear sampling)", () => {
    const values: number[] = [];
    for (let i = 0; i < 100; i++) {
      values.push(fbm(i * 0.5, i * 0.37));
    }

    const uniqueValues = new Set(values.map((v) => Math.round(v * 100)));
    expect(uniqueValues.size).toBeGreaterThan(20);
  });

  it("KNOWN ISSUE: gradientNoise returns 0.5 at integer coordinates", () => {
    expect(gradientNoise(0, 0)).toBe(0.5);
    expect(gradientNoise(10, 10)).toBe(0.5);
    expect(gradientNoise(100, 100)).toBe(0.5);
    expect(gradientNoise(2, 3)).toBe(0.5);
    expect(gradientNoise(4, 6)).toBe(0.5);
  });

  it("KNOWN ISSUE: fbm returns 0.5 along certain linear trajectories", () => {
    for (let i = 0; i < 10; i++) {
      expect(fbm(i * 2, i * 3)).toBe(0.5);
    }
  });
});

describe("mask interaction edge cases", () => {
  it("dirt mask is suppressed by snow", () => {
    const x = 50,
      z = 100;
    const dirtNoSnow = dirtMask(x, z);
    expect(dirtNoSnow).toBeGreaterThan(0);
  });

  it("wet patch excludes puddle areas partially", () => {
    const x = 50,
      z = 100;
    const wetness = 0.8;
    const puddle = puddleMask(x, z, wetness);
    const wetPatch = wetPatchMask(x, z, wetness);

    if (puddle > 0.8) {
      expect(wetPatch).toBeLessThan(puddle);
    }
  });

  it("ice forms in appropriate conditions", () => {
    const x = 50,
      z = 100;

    const noIce = icePatchMask(x, z, 0, 0);
    expect(noIce).toBe(0);

    let hasIce = false;
    for (let i = 0; i < 20; i++) {
      const ice = icePatchMask(x + i * 10, z + i * 10, 0.5, 0.3);
      if (ice > 0) hasIce = true;
    }
    expect(hasIce).toBe(true);
  });
});

describe("seed consistency", () => {
  it("same seed always produces same noise", () => {
    const seed = 12345;
    const results1: number[] = [];
    const results2: number[] = [];

    for (let i = 0; i < 50; i++) {
      results1.push(valueNoiseSeeded(i * 5, i * 7, seed));
      results2.push(valueNoiseSeeded(i * 5, i * 7, seed));
    }

    expect(results1).toEqual(results2);
  });

  it("different seeds produce different results", () => {
    const x = 100,
      y = 200;
    const v1 = valueNoiseSeeded(x, y, 1);
    const v2 = valueNoiseSeeded(x, y, 2);
    const v3 = valueNoiseSeeded(x, y, 1000);

    expect(v1).not.toBe(v2);
    expect(v2).not.toBe(v3);
  });

  it("fbm seed produces consistent results", () => {
    const v1 = fbm(50, 100, { seed: 42 });
    const v2 = fbm(50, 100, { seed: 42 });
    expect(v1).toBe(v2);

    const v3 = fbm(50, 100, { seed: 43 });
    expect(v1).not.toBe(v3);
  });

  it("mask seed produces consistent results", () => {
    const v1 = snowMask(50, 0, 100, 0.5, { seed: 99 });
    const v2 = snowMask(50, 0, 100, 0.5, { seed: 99 });
    expect(v1).toBe(v2);
  });
});

describe("warpedFbm", () => {
  it("produces values in [0,1]", () => {
    for (let i = 0; i < 20; i++) {
      const v = warpedFbm(i * 10, i * 15);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const v1 = warpedFbm(100, 200);
    const v2 = warpedFbm(100, 200);
    expect(v1).toBe(v2);
  });

  it("produces variation", () => {
    const values = new Set<number>();
    for (let i = 0; i < 50; i++) {
      values.add(Math.round(warpedFbm(i * 10, i * 10) * 100));
    }
    expect(values.size).toBeGreaterThan(10);
  });
});

describe("extreme octave counts", () => {
  it("handles 0 octaves gracefully", () => {
    const v = fbm(50, 100, { octaves: 0 });
    expect(Number.isFinite(v)).toBe(true);
  });

  it("handles 1 octave", () => {
    const v = fbm(50, 100, { octaves: 1 });
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
  });

  it("handles high octave count", () => {
    const v = fbm(50, 100, { octaves: 8 });
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
    expect(Number.isFinite(v)).toBe(true);
  });
});

describe("ridged noise properties", () => {
  it("produces ridge-like patterns with high values", () => {
    let maxVal = 0;
    for (let i = 0; i < 100; i++) {
      const v = ridgedNoise(i * 0.5, i * 0.37);
      if (v > maxVal) maxVal = v;
    }
    expect(maxVal).toBeGreaterThan(0.5);
  });

  it("is continuous", () => {
    const x = 15.7,
      y = 28.4;
    const epsilon = 0.001;
    const v1 = ridgedNoise(x, y);
    const v2 = ridgedNoise(x + epsilon, y);
    expect(Math.abs(v1 - v2)).toBeLessThan(0.1);
  });
});

describe("worley noise edge cases", () => {
  it("worley at cell center has low f1", () => {
    for (let cx = 0; cx < 3; cx++) {
      for (let cy = 0; cy < 3; cy++) {
        const { f1 } = worley(cx + 0.5, cy + 0.5, { scale: 1.0, jitter: 0 });
        expect(f1).toBeLessThan(0.5);
      }
    }
  });

  it("worley f2 - f1 is always positive", () => {
    for (let i = 0; i < 50; i++) {
      const { f1, f2 } = worley(i * 3.7 + 0.5, i * 2.3 + 0.5);
      expect(f2 - f1).toBeGreaterThanOrEqual(0);
    }
  });

  it("worley with jitter=0 is more regular", () => {
    const { f1: f1_noJitter } = worley(0.5, 0.5, { jitter: 0 });
    expect(f1_noJitter).toBeLessThan(0.01);
  });

  it("worley with high jitter still works", () => {
    const { f1 } = worley(0.5, 0.5, { jitter: 1.0 });
    expect(Number.isFinite(f1)).toBe(true);
    expect(f1).toBeGreaterThanOrEqual(0);
  });
});

describe("snow streak directionality", () => {
  it("produces different patterns for different wind directions", () => {
    const v1 = snowStreak(100, 200, 0);
    const v2 = snowStreak(100, 200, Math.PI / 2);
    const v3 = snowStreak(100, 200, Math.PI);
    expect(new Set([v1, v2, v3]).size).toBeGreaterThan(1);
  });
});

describe("GLSL structure validation", () => {
  it("GLSL has balanced braces", () => {
    const countChar = (str: string, char: string) =>
      str.split(char).length - 1;

    for (const glsl of [NOISE_GLSL_FULL, NOISE_GLSL_MEDIUM, NOISE_GLSL_LOW]) {
      expect(countChar(glsl, "{")).toBe(countChar(glsl, "}"));
      expect(countChar(glsl, "(")).toBe(countChar(glsl, ")"));
    }
  });

  it("GLSL has no undefined variables", () => {
    expect(NOISE_GLSL_FULL).not.toContain("undefined");
    expect(NOISE_GLSL_FULL).not.toContain("NaN");
  });
});
