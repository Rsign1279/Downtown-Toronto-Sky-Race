import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import { overcastSoftness, penumbraRadius, snapTexel } from "../../../src/fx/lighting/shadows";

describe("soft shadows", () => {
  it("widens the penumbra as the caster distance grows", () => {
    const near = penumbraRadius(0.04, 12, 11.2);
    const far = penumbraRadius(0.04, 18, 11.2);
    expect(far).toBeGreaterThan(near);
  });

  it("snaps a cascade origin onto the shadow texel grid", () => {
    expect(snapTexel(10.3, 0.5)).toBe(10.5);
    expect(snapTexel(10.1, 0.5)).toBe(10);
  });

  it("softens shadows more under overcast weather", () => {
    expect(overcastSoftness("rain")).toBeGreaterThan(overcastSoftness("dry"));
    expect(overcastSoftness("snow")).toBeGreaterThan(overcastSoftness("dry"));
  });

  it("spends more shadow resolution on higher quality", () => {
    expect(lightingBudget("high").shadowMapSize).toBeGreaterThan(lightingBudget("medium").shadowMapSize);
    expect(lightingBudget("high").localShadowLights).toBeGreaterThan(lightingBudget("low").localShadowLights);
  });
});
