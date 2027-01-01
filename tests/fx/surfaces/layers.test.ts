import { describe, expect, it } from "vitest";
import {
  LAYER_BUDGETS,
  glassWetChange,
  layerBlend,
  scratchDensity,
  snowSettle,
  wetDarken,
} from "../../../src/fx/surfaces/layers";
import { SURFACES_FEATURES } from "../../../src/fx/surfaces/types";

describe("layer blend rules", () => {
  it("returns the base when the mask is 0 and the layer when the mask is 1", () => {
    expect(layerBlend(0.2, 0.8, 0)).toBeCloseTo(0.2);
    expect(layerBlend(0.2, 0.8, 1)).toBeCloseTo(0.8);
  });
});

describe("snow settling", () => {
  it("puts more snow on upward faces than vertical faces", () => {
    expect(snowSettle(1, 0.5, 0.7)).toBeGreaterThan(snowSettle(0.1, 0.5, 0.7));
  });

  it("increases with snow cover and shelter", () => {
    expect(snowSettle(1, 0.2, 0.8)).toBeGreaterThan(snowSettle(1, 0.2, 0.3));
    expect(snowSettle(1, 0.9, 0.6)).toBeGreaterThan(snowSettle(1, 0.1, 0.6));
  });
});

describe("wetness darkening", () => {
  it("darkens porous surfaces more than glass", () => {
    expect(wetDarken("concrete", 0.8)).toBeLessThan(0.9);
    expect(wetDarken("brick", 0.8)).toBeLessThan(wetDarken("glass", 0.8));
    expect(glassWetChange(0.8)).toBeLessThan(0.08);
  });
});

describe("scratch density", () => {
  it("is higher on lower panels", () => {
    expect(scratchDensity(0.2)).toBeGreaterThan(scratchDensity(1.2));
  });
});

describe("layer presets and toggle", () => {
  it("raises layer count and mask size with quality", () => {
    expect(LAYER_BUDGETS.low.layers).toBeLessThan(LAYER_BUDGETS.high.layers);
    expect(LAYER_BUDGETS.low.maskSize).toBeLessThan(LAYER_BUDGETS.high.maskSize);
  });

  it("registers the layers feature", () => {
    expect(SURFACES_FEATURES.some((feature) => feature.id === "layers")).toBe(true);
  });
});
