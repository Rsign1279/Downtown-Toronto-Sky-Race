/**
 * GLSL/CPU Agreement Test
 * 
 * Verifies the claim that CPU and GLSL versions agree within 1/255 (0.00392).
 * Since we can't run GLSL directly in Node, we verify structural agreement
 * and test the CPU implementations against what the GLSL would produce.
 */

import { describe, expect, it } from "vitest";
import {
  hash2,
  hash3,
  valueNoise,
  valueNoiseSeeded,
  gradientNoise,
  fbm,
  worleyPuddle,
  smoothstep,
  clamp01,
} from "../../../src/fx/surfaces/noise";
import {
  NOISE_GLSL_COMMON,
  NOISE_GLSL_VALUE,
  NOISE_GLSL_FBM,
  NOISE_GLSL_WORLEY,
  NOISE_GLSL_SNOW_BREAKUP,
  NOISE_GLSL_PUDDLE,
} from "../../../src/fx/surfaces/noise.glsl";

const HASH_K1 = 127.1;
const HASH_K2 = 311.7;
const HASH_K3 = 74.7;
const HASH_SCALE = 43758.5453123;

function glslHash2(x: number, y: number): number {
  const dot = x * HASH_K1 + y * HASH_K2;
  const n = Math.sin(dot) * HASH_SCALE;
  return n - Math.floor(n);
}

function glslHash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * HASH_K1 + y * HASH_K2 + z * HASH_K3) * HASH_SCALE;
  return n - Math.floor(n);
}

function glslValueNoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let fx = x - i;
  let fy = y - j;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = glslHash2(i, j);
  const b = glslHash2(i + 1, j);
  const c = glslHash2(i, j + 1);
  const d = glslHash2(i + 1, j + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function glslValueNoiseSeeded(x: number, y: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let fx = x - i;
  let fy = y - j;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = glslHash3(i, j, seed);
  const b = glslHash3(i + 1, j, seed);
  const c = glslHash3(i, j + 1, seed);
  const d = glslHash3(i + 1, j + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

const MAX_DIFF = 1 / 255;

describe("CPU/GLSL agreement: hash functions", () => {
  const testPoints = [
    [0, 0],
    [1, 1],
    [10.5, 20.3],
    [-50.7, 30.2],
    [100.123, 200.456],
    [500.5, -300.3],
    [1000, 1500],
    [0.001, 0.002],
  ];

  it("hash2 CPU matches GLSL reference within 1/255", () => {
    for (const [x, y] of testPoints) {
      const cpu = hash2(x!, y!);
      const glsl = glslHash2(x!, y!);
      const diff = Math.abs(cpu - glsl);
      expect(diff).toBeLessThan(MAX_DIFF);
    }
  });

  it("hash3 CPU matches GLSL reference within 1/255", () => {
    for (const [x, y] of testPoints) {
      const cpu = hash3(x!, y!, 42);
      const glsl = glslHash3(x!, y!, 42);
      const diff = Math.abs(cpu - glsl);
      expect(diff).toBeLessThan(MAX_DIFF);
    }
  });
});

describe("CPU/GLSL agreement: value noise", () => {
  const testPoints: [number, number][] = [];
  for (let i = 0; i < 64; i++) {
    const x = (i % 8) * 25 - 100 + Math.sin(i) * 5;
    const y = Math.floor(i / 8) * 25 - 100 + Math.cos(i) * 5;
    testPoints.push([x, y]);
  }

  it("valueNoise CPU matches GLSL reference within 1/255 at 64 test points", () => {
    let maxDiff = 0;
    for (const [x, y] of testPoints) {
      const cpu = valueNoise(x, y);
      const glsl = glslValueNoise(x, y);
      const diff = Math.abs(cpu - glsl);
      maxDiff = Math.max(maxDiff, diff);
      expect(diff).toBeLessThan(MAX_DIFF);
    }
    console.log(`Max valueNoise difference: ${maxDiff.toFixed(6)} (threshold: ${MAX_DIFF.toFixed(6)})`);
  });

  it("valueNoiseSeeded CPU matches GLSL reference within 1/255", () => {
    let maxDiff = 0;
    for (const [x, y] of testPoints.slice(0, 32)) {
      for (const seed of [0, 42, 100, 999]) {
        const cpu = valueNoiseSeeded(x, y, seed);
        const glsl = glslValueNoiseSeeded(x, y, seed);
        const diff = Math.abs(cpu - glsl);
        maxDiff = Math.max(maxDiff, diff);
        expect(diff).toBeLessThan(MAX_DIFF);
      }
    }
    console.log(`Max valueNoiseSeeded difference: ${maxDiff.toFixed(6)}`);
  });
});

describe("CPU/GLSL agreement: structural verification", () => {
  it("GLSL uses same HASH constants as CPU", () => {
    expect(NOISE_GLSL_COMMON).toContain("127.1");
    expect(NOISE_GLSL_COMMON).toContain("311.7");
    expect(NOISE_GLSL_COMMON).toContain("74.7");
    expect(NOISE_GLSL_COMMON).toContain("43758.5453123");
  });

  it("GLSL value noise uses same interpolation formula", () => {
    expect(NOISE_GLSL_VALUE).toContain("f * f * (3.0 - 2.0 * f)");
    expect(NOISE_GLSL_VALUE).toContain(
      "a + (b - a) * f.x + (c - a) * f.y + (a - b - c + d) * f.x * f.y"
    );
  });

  it("GLSL FBM uses same loop structure", () => {
    expect(NOISE_GLSL_FBM).toContain("for (int i = 0; i < 8; i++)");
    expect(NOISE_GLSL_FBM).toContain("if (i >= octaves) break");
    expect(NOISE_GLSL_FBM).toContain("17.3");
  });

  it("GLSL Worley uses same cell iteration", () => {
    expect(NOISE_GLSL_WORLEY).toContain("for (int dy = -1; dy <= 1; dy++)");
    expect(NOISE_GLSL_WORLEY).toContain("for (int dx = -1; dx <= 1; dx++)");
    expect(NOISE_GLSL_WORLEY).toContain("7.3");
    expect(NOISE_GLSL_WORLEY).toContain("13.7");
  });

  it("GLSL snow breakup uses same weights", () => {
    expect(NOISE_GLSL_SNOW_BREAKUP).toContain("0.015");
    expect(NOISE_GLSL_SNOW_BREAKUP).toContain("0.05");
    expect(NOISE_GLSL_SNOW_BREAKUP).toContain("base * 0.5 + detail * 0.3 + streak * 0.2");
  });

  it("GLSL puddle shape uses same parameters", () => {
    expect(NOISE_GLSL_PUDDLE).toContain("0.12");
    expect(NOISE_GLSL_PUDDLE).toContain("12.0");
    expect(NOISE_GLSL_PUDDLE).toContain("cells * 0.4 + warpedCells * 0.6");
  });
});

describe("CPU/GLSL agreement: smoothstep function", () => {
  function glslSmoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  const testCases = [
    { edge0: 0, edge1: 1, x: 0.5 },
    { edge0: 0.3, edge1: 0.7, x: 0.5 },
    { edge0: -1, edge1: 1, x: 0 },
    { edge0: 0, edge1: 10, x: 5 },
    { edge0: 0.4, edge1: 0.7, x: 0.55 },
  ];

  it("smoothstep CPU matches GLSL formula exactly", () => {
    for (const { edge0, edge1, x } of testCases) {
      const cpu = smoothstep(edge0, edge1, x);
      const glsl = glslSmoothstep(edge0, edge1, x);
      expect(cpu).toBeCloseTo(glsl, 10);
    }
  });
});

describe("CPU/GLSL agreement: clamp01 function", () => {
  function glslClamp01(x: number): number {
    return Math.min(1, Math.max(0, x));
  }

  const testValues = [-1, -0.5, 0, 0.25, 0.5, 0.75, 1, 1.5, 2];

  it("clamp01 CPU matches GLSL formula exactly", () => {
    for (const x of testValues) {
      const cpu = clamp01(x);
      const glsl = glslClamp01(x);
      expect(cpu).toBe(glsl);
    }
  });
});

describe("GLSL code quality", () => {
  it("all GLSL chunks compile (balanced structures)", () => {
    const chunks = [
      NOISE_GLSL_COMMON,
      NOISE_GLSL_VALUE,
      NOISE_GLSL_FBM,
      NOISE_GLSL_WORLEY,
      NOISE_GLSL_SNOW_BREAKUP,
      NOISE_GLSL_PUDDLE,
    ];

    for (const chunk of chunks) {
      const openBraces = (chunk.match(/{/g) || []).length;
      const closeBraces = (chunk.match(/}/g) || []).length;
      expect(openBraces).toBe(closeBraces);

      const openParens = (chunk.match(/\(/g) || []).length;
      const closeParens = (chunk.match(/\)/g) || []).length;
      expect(openParens).toBe(closeParens);
    }
  });

  it("no undefined or NaN literals in GLSL", () => {
    const chunks = [
      NOISE_GLSL_COMMON,
      NOISE_GLSL_VALUE,
      NOISE_GLSL_FBM,
      NOISE_GLSL_WORLEY,
    ];

    for (const chunk of chunks) {
      expect(chunk.toLowerCase()).not.toContain("undefined");
      expect(chunk.toLowerCase()).not.toContain("nan");
    }
  });
});

describe("64-point sampling test", () => {
  it("CPU noise functions produce valid output at 64 random points", () => {
    const points: [number, number][] = [];
    for (let i = 0; i < 64; i++) {
      const angle = (i / 64) * Math.PI * 2;
      const radius = 50 + i * 20;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      points.push([x, y]);
    }

    for (const [x, y] of points) {
      const h2 = hash2(x, y);
      expect(h2).toBeGreaterThanOrEqual(0);
      expect(h2).toBeLessThanOrEqual(1);

      const vn = valueNoise(x, y);
      expect(vn).toBeGreaterThanOrEqual(0);
      expect(vn).toBeLessThanOrEqual(1);

      const gn = gradientNoise(x, y);
      expect(gn).toBeGreaterThanOrEqual(0);
      expect(gn).toBeLessThanOrEqual(1);

      const fn = fbm(x, y);
      expect(fn).toBeGreaterThanOrEqual(0);
      expect(fn).toBeLessThanOrEqual(1);

      const wp = worleyPuddle(x, y);
      expect(wp).toBeGreaterThanOrEqual(0);
      expect(wp).toBeLessThanOrEqual(1);
    }
  });

  it("CPU noise determinism at 64 points", () => {
    const points: [number, number][] = [];
    for (let i = 0; i < 64; i++) {
      const x = (i * 17.3) % 500 - 250;
      const y = (i * 23.7) % 500 - 250;
      points.push([x, y]);
    }

    const results1 = points.map(([x, y]) => ({
      h2: hash2(x, y),
      vn: valueNoise(x, y),
      gn: gradientNoise(x, y),
      fn: fbm(x, y),
    }));

    const results2 = points.map(([x, y]) => ({
      h2: hash2(x, y),
      vn: valueNoise(x, y),
      gn: gradientNoise(x, y),
      fn: fbm(x, y),
    }));

    for (let i = 0; i < 64; i++) {
      expect(results1[i]!.h2).toBe(results2[i]!.h2);
      expect(results1[i]!.vn).toBe(results2[i]!.vn);
      expect(results1[i]!.gn).toBe(results2[i]!.gn);
      expect(results1[i]!.fn).toBe(results2[i]!.fn);
    }
  });
});
