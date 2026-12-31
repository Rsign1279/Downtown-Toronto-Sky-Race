import { describe, expect, it } from "vitest";
import {
  applyDirtToMaterial,
  crackAmount,
  createDirtState,
  dirtAmount,
  oilAmount,
  patchAmount,
  racingLineDarkness,
  resetDirt,
  stepDirt,
  wornPaintAmount,
} from "../../../src/fx/materials/imperfections";
import { getMaterial } from "../../../src/fx/materials/library";
import { uniformsOf } from "../../../src/fx/materials/shader";

describe("surface imperfections", () => {
  it("builds dirt during a race and resets it", () => {
    const state = createDirtState();
    expect(dirtAmount(state)).toBe(0);
    for (let i = 0; i < 180; i++) stepDirt(state, 1 / 30, 120, "rain", 0.8, true);
    const dirty = dirtAmount(state);
    expect(dirty).toBeGreaterThan(0.15);
    resetDirt(state);
    expect(dirtAmount(state)).toBe(0);
  });

  it("does not accumulate dirt when the feature is off", () => {
    const state = createDirtState();
    stepDirt(state, 2, 160, "rain", 1, false);
    expect(dirtAmount(state)).toBe(0);
  });

  it("darkens the racing line more than the road edge", () => {
    const line = racingLineDarkness(0, 12);
    const edge = racingLineDarkness(8, 12);
    expect(line).toBeGreaterThan(edge);
  });

  it("keeps crack, patch, oil, and worn paint amounts inside 0 to 1", () => {
    for (const [x, z] of [[0, 0], [12.5, -4], [80, 33], [-19, 7]] as const) {
      for (const value of [crackAmount(x, z), patchAmount(x, z), oilAmount(x, z), wornPaintAmount(x, z)]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("accumulates more dirt in rain than on a dry road", () => {
    const dry = createDirtState();
    const rain = createDirtState();
    for (let i = 0; i < 90; i++) {
      stepDirt(dry, 1 / 30, 80, "dry", 0, true);
      stepDirt(rain, 1 / 30, 80, "rain", 0.8, true);
    }
    expect(dirtAmount(rain)).toBeGreaterThan(dirtAmount(dry));
  });

  it("writes dirt onto car paint uniforms without extra coplanar meshes", () => {
    const material = getMaterial("carpaint", { skipMaps: true });
    applyDirtToMaterial(material, 0.7);
    expect(uniformsOf(material)?.uDirt.value).toBeCloseTo(0.7);
    expect(uniformsOf(material)?.uImperfection.value).toBe(1);
  });
});
