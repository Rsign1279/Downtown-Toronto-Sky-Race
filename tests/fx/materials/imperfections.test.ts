import { describe, expect, it } from "vitest";
import {
  applyDirtToMaterial,
  createDirtState,
  dirtAmount,
  racingLineDarkness,
  resetDirt,
  stepDirt,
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

  it("writes dirt onto car paint uniforms without extra coplanar meshes", () => {
    const material = getMaterial("carpaint", { skipMaps: true });
    applyDirtToMaterial(material, 0.7);
    expect(uniformsOf(material)?.uDirt.value).toBeCloseTo(0.7);
    expect(uniformsOf(material)?.uImperfection.value).toBe(1);
  });
});
