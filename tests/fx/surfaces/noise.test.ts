import { describe, expect, it } from "vitest";
import {
  clamp01,
  fbm,
  gradientNoise,
  hash2,
  hash3,
  hashSeeded,
  lerp,
  NOISE_BUDGETS,
  puddleShape,
  ridgedNoise,
  smoothstep,
  snowBreakup,
  valueNoise,
  valueNoiseSeeded,
  worley,
  worleyPuddle,
  worleySnow,
  domainWarp,
  curlNoise,
  snowStreak,
  seedFromPosition,
  seedFromInstanceMatrix,
} from "../../../src/fx/surfaces/noise";
import {
  dirtMask,
  icePatchMask,
  puddleMask,
  snowMask,
  wetPatchMask,
  surfaceStateAt,
} from "../../../src/fx/surfaces/masks";

describe("noise determinism", () => {
  it("hash2 returns identical values for same inputs", () => {
    const v1 = hash2(10.5, 20.3);
    const v2 = hash2(10.5, 20.3);
    expect(v1).toBe(v2);
  });

  it("hash3 returns identical values for same inputs", () => {
    const v1 = hash3(10.5, 20.3, 5.7);
    const v2 = hash3(10.5, 20.3, 5.7);
    expect(v1).toBe(v2);
  });

  it("hashSeeded returns identical values for same inputs", () => {
    const v1 = hashSeeded(10.5, 20.3, 42);
    const v2 = hashSeeded(10.5, 20.3, 42);
    expect(v1).toBe(v2);
  });

  it("valueNoise is deterministic", () => {
    const v1 = valueNoise(15.7, 28.4);
    const v2 = valueNoise(15.7, 28.4);
    expect(v1).toBe(v2);
  });

  it("gradientNoise is deterministic", () => {
    const v1 = gradientNoise(15.7, 28.4);
    const v2 = gradientNoise(15.7, 28.4);
    expect(v1).toBe(v2);
  });

  it("fbm is deterministic", () => {
    const v1 = fbm(15.7, 28.4, { octaves: 4 });
    const v2 = fbm(15.7, 28.4, { octaves: 4 });
    expect(v1).toBe(v2);
  });

  it("ridgedNoise is deterministic", () => {
    const v1 = ridgedNoise(15.7, 28.4);
    const v2 = ridgedNoise(15.7, 28.4);
    expect(v1).toBe(v2);
  });

  it("worley is deterministic", () => {
    const v1 = worley(15.7, 28.4);
    const v2 = worley(15.7, 28.4);
    expect(v1.f1).toBe(v2.f1);
    expect(v1.f2).toBe(v2.f2);
    expect(v1.cellId).toBe(v2.cellId);
  });

  it("worleyPuddle is deterministic", () => {
    const v1 = worleyPuddle(15.7, 28.4);
    const v2 = worleyPuddle(15.7, 28.4);
    expect(v1).toBe(v2);
  });

  it("snowBreakup is deterministic", () => {
    const v1 = snowBreakup(15.7, 28.4, 0.6, { seed: 123 });
    const v2 = snowBreakup(15.7, 28.4, 0.6, { seed: 123 });
    expect(v1).toBe(v2);
  });

  it("puddleShape is deterministic", () => {
    const v1 = puddleShape(15.7, 28.4, 0.5, { seed: 456 });
    const v2 = puddleShape(15.7, 28.4, 0.5, { seed: 456 });
    expect(v1).toBe(v2);
  });

  it("seedFromPosition is deterministic", () => {
    const s1 = seedFromPosition(100, 50, 200);
    const s2 = seedFromPosition(100, 50, 200);
    expect(s1).toBe(s2);
  });

  it("seedFromInstanceMatrix is deterministic", () => {
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 50, 200, 1];
    const s1 = seedFromInstanceMatrix(matrix);
    const s2 = seedFromInstanceMatrix(matrix);
    expect(s1).toBe(s2);
  });
});

describe("noise range", () => {
  const testPoints = [
    [0, 0], [10, 10], [-50, 30], [100.5, -200.3], [1000, 1500],
    [0.001, 0.002], [-0.5, 0.5], [123.456, 789.012],
  ];

  it("hash2 returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = hash2(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("hash3 returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = hash3(x!, y!, 42);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("valueNoise returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = valueNoise(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("gradientNoise returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = gradientNoise(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("fbm returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = fbm(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("ridgedNoise returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = ridgedNoise(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("worley f1 and f2 return values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const { f1, f2 } = worley(x!, y!);
      expect(f1).toBeGreaterThanOrEqual(0);
      expect(f1).toBeLessThanOrEqual(1);
      expect(f2).toBeGreaterThanOrEqual(0);
      expect(f2).toBeLessThanOrEqual(1);
    }
  });

  it("worleyPuddle returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      const v = worleyPuddle(x!, y!);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("snowBreakup returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      for (const coverage of [0, 0.3, 0.5, 0.8, 1]) {
        const v = snowBreakup(x!, y!, coverage);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it("puddleShape returns values in [0,1]", () => {
    for (const [x, y] of testPoints) {
      for (const wetness of [0, 0.3, 0.5, 0.8, 1]) {
        const v = puddleShape(x!, y!, wetness);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("noise continuity", () => {
  const epsilon = 0.001;
  const maxDelta = 0.1; // Small input change should cause small output change

  it("valueNoise is continuous", () => {
    const x = 15.7;
    const y = 28.4;
    const v1 = valueNoise(x, y);
    const v2 = valueNoise(x + epsilon, y);
    const v3 = valueNoise(x, y + epsilon);
    expect(Math.abs(v1 - v2)).toBeLessThan(maxDelta);
    expect(Math.abs(v1 - v3)).toBeLessThan(maxDelta);
  });

  it("gradientNoise is continuous", () => {
    const x = 15.7;
    const y = 28.4;
    const v1 = gradientNoise(x, y);
    const v2 = gradientNoise(x + epsilon, y);
    const v3 = gradientNoise(x, y + epsilon);
    expect(Math.abs(v1 - v2)).toBeLessThan(maxDelta);
    expect(Math.abs(v1 - v3)).toBeLessThan(maxDelta);
  });

  it("fbm is continuous", () => {
    const x = 15.7;
    const y = 28.4;
    const v1 = fbm(x, y);
    const v2 = fbm(x + epsilon, y);
    const v3 = fbm(x, y + epsilon);
    expect(Math.abs(v1 - v2)).toBeLessThan(maxDelta);
    expect(Math.abs(v1 - v3)).toBeLessThan(maxDelta);
  });

  it("ridgedNoise is continuous", () => {
    const x = 15.7;
    const y = 28.4;
    const v1 = ridgedNoise(x, y);
    const v2 = ridgedNoise(x + epsilon, y);
    const v3 = ridgedNoise(x, y + epsilon);
    expect(Math.abs(v1 - v2)).toBeLessThan(maxDelta);
    expect(Math.abs(v1 - v3)).toBeLessThan(maxDelta);
  });
});

describe("octave budgets per preset", () => {
  it("low quality uses 2 octaves", () => {
    expect(NOISE_BUDGETS.low.octaves).toBe(2);
    expect(NOISE_BUDGETS.low.textureSize).toBe(256);
  });

  it("medium quality uses 3 octaves", () => {
    expect(NOISE_BUDGETS.medium.octaves).toBe(3);
    expect(NOISE_BUDGETS.medium.textureSize).toBe(512);
  });

  it("high quality uses 4 octaves", () => {
    expect(NOISE_BUDGETS.high.octaves).toBe(4);
    expect(NOISE_BUDGETS.high.textureSize).toBe(1024);
  });
});

describe("mask coverage monotonicity", () => {
  it("snowMask increases with snowCover", () => {
    const x = 50;
    const z = 100;
    let prev = 0;
    for (const snowCover of [0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
      const mask = snowMask(x, 0, z, snowCover);
      expect(mask).toBeGreaterThanOrEqual(prev * 0.8); // Allow some variation
      prev = mask;
    }
  });

  it("puddleMask increases with wetness", () => {
    const x = 50;
    const z = 100;
    // Check that higher wetness values produce higher puddle masks on average
    const lowWet = Array.from({ length: 10 }, (_, i) => puddleMask(x + i * 5, z + i * 5, 0.2)).reduce((a, b) => a + b, 0) / 10;
    const highWet = Array.from({ length: 10 }, (_, i) => puddleMask(x + i * 5, z + i * 5, 0.8)).reduce((a, b) => a + b, 0) / 10;
    expect(highWet).toBeGreaterThan(lowWet);
  });

  it("wetPatchMask increases with wetness", () => {
    const x = 50;
    const z = 100;
    const lowWet = Array.from({ length: 10 }, (_, i) => wetPatchMask(x + i * 5, z + i * 5, 0.1)).reduce((a, b) => a + b, 0) / 10;
    const highWet = Array.from({ length: 10 }, (_, i) => wetPatchMask(x + i * 5, z + i * 5, 0.7)).reduce((a, b) => a + b, 0) / 10;
    expect(highWet).toBeGreaterThan(lowWet);
  });

  it("icePatchMask is present with snow", () => {
    const x = 50;
    const z = 100;
    const noIce = icePatchMask(x, z, 0, 0);
    const withSnow = icePatchMask(x, z, 0.5, 0.3);
    expect(noIce).toBe(0);
    expect(withSnow).toBeGreaterThan(0);
  });
});

describe("surface state", () => {
  it("returns all mask values in [0,1]", () => {
    const state = surfaceStateAt(50, 1, 100, 0.5, 0.6);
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
  });

  it("returns zero snow when snowCover is 0", () => {
    const state = surfaceStateAt(50, 1, 100, 0.5, 0);
    expect(state.snow).toBe(0);
  });

  it("returns zero puddles when wetness is very low", () => {
    const state = surfaceStateAt(50, 1, 100, 0.01, 0);
    expect(state.puddle).toBe(0);
  });
});

describe("utility functions", () => {
  it("clamp01 constrains values to [0,1]", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(0.5)).toBe(0.5);
    expect(clamp01(1.5)).toBe(1);
  });

  it("lerp interpolates correctly", () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(0, 10, 1)).toBe(10);
  });

  it("smoothstep creates smooth transition", () => {
    expect(smoothstep(0, 1, -0.5)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 1);
    expect(smoothstep(0, 1, 1.5)).toBe(1);
  });
});

describe("domain warp", () => {
  it("produces offset coordinates", () => {
    const { x, y } = domainWarp(10, 20, 5);
    expect(x).not.toBe(10);
    expect(y).not.toBe(20);
  });

  it("is deterministic", () => {
    const w1 = domainWarp(10, 20, 5);
    const w2 = domainWarp(10, 20, 5);
    expect(w1.x).toBe(w2.x);
    expect(w1.y).toBe(w2.y);
  });
});

describe("curl noise", () => {
  it("produces non-zero vectors", () => {
    const { x, y } = curlNoise(10, 20);
    expect(x !== 0 || y !== 0).toBe(true);
  });

  it("is deterministic", () => {
    const c1 = curlNoise(10, 20);
    const c2 = curlNoise(10, 20);
    expect(c1.x).toBe(c2.x);
    expect(c1.y).toBe(c2.y);
  });
});

describe("snow streak", () => {
  it("returns values in [0,1]", () => {
    for (let i = 0; i < 10; i++) {
      const v = snowStreak(i * 10, i * 15);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const s1 = snowStreak(50, 100);
    const s2 = snowStreak(50, 100);
    expect(s1).toBe(s2);
  });
});

describe("worley variants", () => {
  it("worleySnow returns values in [0,1]", () => {
    for (let i = 0; i < 10; i++) {
      const v = worleySnow(i * 10, i * 15);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("worley f2 is always >= f1", () => {
    for (let i = 0; i < 10; i++) {
      const { f1, f2 } = worley(i * 10 + 5.5, i * 15 + 3.3);
      expect(f2).toBeGreaterThanOrEqual(f1);
    }
  });
});

describe("seeded noise variation", () => {
  it("different seeds produce different values", () => {
    const v1 = valueNoiseSeeded(10, 20, 1);
    const v2 = valueNoiseSeeded(10, 20, 2);
    expect(v1).not.toBe(v2);
  });

  it("same seed produces same values", () => {
    const v1 = valueNoiseSeeded(10, 20, 42);
    const v2 = valueNoiseSeeded(10, 20, 42);
    expect(v1).toBe(v2);
  });
});
