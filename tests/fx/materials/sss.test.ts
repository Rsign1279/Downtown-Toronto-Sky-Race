import { describe, expect, it } from "vitest";
import { enableSss, sssApplies, thicknessFor, transmission } from "../../../src/fx/materials/sss";
import { getMaterial } from "../../../src/fx/materials/library";
import { uniformsOf } from "../../../src/fx/materials/shader";

describe("subsurface scattering", () => {
  it("applies only to translucent surfaces", () => {
    expect(sssApplies("foliage")).toBe(true);
    expect(sssApplies("snow")).toBe(true);
    expect(sssApplies("skin")).toBe(true);
    expect(sssApplies("fabric")).toBe(true);
    expect(sssApplies("plastic")).toBe(true);
    expect(sssApplies("asphalt")).toBe(false);
    expect(sssApplies("metal")).toBe(false);
    expect(sssApplies("carpaint")).toBe(false);
    expect(sssApplies("glass")).toBe(false);
  });

  it("scales backlit transmission with thickness and drops it when occluded", () => {
    const thin = transmission(thicknessFor("foliage"), 1, false);
    const thick = transmission(thicknessFor("snow"), 1, false);
    expect(thin).toBeGreaterThan(thick);
    expect(transmission(0.1, 1, true)).toBe(0);
    expect(transmission(0.1, 0, false)).toBe(0);
    expect(transmission(0.08, 0.4, false)).toBeLessThan(transmission(0.08, 1, false));
  });

  it("sets shader uniforms only on eligible materials", () => {
    const leaf = getMaterial("foliage", { skipMaps: true });
    const road = getMaterial("asphalt", { skipMaps: true });
    enableSss(leaf, "foliage", true);
    enableSss(road, "asphalt", true);
    expect(uniformsOf(leaf)?.uSss.value).toBe(1);
    expect(uniformsOf(leaf)?.uThickness.value).toBeCloseTo(thicknessFor("foliage"));
    expect(uniformsOf(road)?.uSss.value).toBe(0);
  });
});
