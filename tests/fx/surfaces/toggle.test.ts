import { describe, expect, it } from "vitest";
import { NOISE_BUDGETS } from "../../../src/fx/surfaces/noise";

/**
 * Toggle persistence tests are skipped in Node environment (no window/localStorage).
 * The module's toggle system is tested through the integration tests that run in browser.
 */

describe("noise budget presets", () => {
  it("exports correct low preset", () => {
    expect(NOISE_BUDGETS.low).toEqual({ octaves: 2, textureSize: 256 });
  });

  it("exports correct medium preset", () => {
    expect(NOISE_BUDGETS.medium).toEqual({ octaves: 3, textureSize: 512 });
  });

  it("exports correct high preset", () => {
    expect(NOISE_BUDGETS.high).toEqual({ octaves: 4, textureSize: 1024 });
  });

  it("medium has more octaves than low", () => {
    expect(NOISE_BUDGETS.medium.octaves).toBeGreaterThan(NOISE_BUDGETS.low.octaves);
  });

  it("high has more octaves than medium", () => {
    expect(NOISE_BUDGETS.high.octaves).toBeGreaterThan(NOISE_BUDGETS.medium.octaves);
  });

  it("texture sizes increase with quality", () => {
    expect(NOISE_BUDGETS.low.textureSize).toBeLessThan(NOISE_BUDGETS.medium.textureSize);
    expect(NOISE_BUDGETS.medium.textureSize).toBeLessThan(NOISE_BUDGETS.high.textureSize);
  });
});

describe("module exports", () => {
  it("exports noise functions", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(typeof surfaces.hash2).toBe("function");
    expect(typeof surfaces.fbm).toBe("function");
    expect(typeof surfaces.worley).toBe("function");
    expect(typeof surfaces.ridgedNoise).toBe("function");
    expect(typeof surfaces.gradientNoise).toBe("function");
  });

  it("exports mask functions", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(typeof surfaces.snowMask).toBe("function");
    expect(typeof surfaces.dirtMask).toBe("function");
    expect(typeof surfaces.puddleMask).toBe("function");
    expect(typeof surfaces.wetPatchMask).toBe("function");
    expect(typeof surfaces.icePatchMask).toBe("function");
  });

  it("exports GLSL chunks", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(typeof surfaces.getNoiseGlsl).toBe("function");
    expect(typeof surfaces.NOISE_GLSL_FULL).toBe("string");
    expect(surfaces.NOISE_GLSL_FULL.length).toBeGreaterThan(100);
  });

  it("getNoiseGlsl returns appropriate GLSL for each quality", async () => {
    const surfaces = await import("../../../src/fx/surfaces");

    const low = surfaces.getNoiseGlsl("low");
    const medium = surfaces.getNoiseGlsl("medium");
    const high = surfaces.getNoiseGlsl("high");

    // All should be valid GLSL strings
    expect(low).toContain("surfHash");
    expect(medium).toContain("surfHash");
    expect(high).toContain("surfHash");

    // High quality should include more functions
    expect(high).toContain("surfRidgedNoise");
    expect(high).toContain("surfCurlNoise");
  });
});
