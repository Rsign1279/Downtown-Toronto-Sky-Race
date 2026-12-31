import { describe, expect, it } from "vitest";
import { bounceAt, enclosedDarkerThanOpen, evaluateCornellBleed, skyVisibilityAt } from "../../../src/fx/lighting/gi";

describe("global illumination", () => {
  it("bleeds red and green onto the Cornell floor samples", () => {
    const bleed = evaluateCornellBleed();
    expect(bleed.redFloorR).toBeGreaterThan(bleed.redFloorG);
    expect(bleed.greenFloorG).toBeGreaterThan(bleed.greenFloorR);
  });

  it("makes enclosed and under-Gardiner samples darker than open sky", () => {
    const sample = enclosedDarkerThanOpen();
    expect(sample.enclosed).toBeLessThan(sample.open);
    expect(skyVisibilityAt(-262, 40, 817)).toBeGreaterThan(skyVisibilityAt(-262, 1.2, 817) - 0.05);
  });

  it("changes bounce color only gradually across a short move", () => {
    const a = bounceAt(-200, 100);
    const b = bounceAt(-198, 101);
    expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)).toBeLessThan(0.35);
  });
});
