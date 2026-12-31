import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import { skyExposureScale, skySunDirectionFor, sunAnglesFor, sunDirectionFor, weatherClouds } from "../../../src/fx/lighting/sun";

describe("sky and water lighting", () => {
  it("orders Toronto sun elevations from day to dusk to night", () => {
    expect(sunAnglesFor("day").elevation).toBeGreaterThan(sunAnglesFor("dusk").elevation);
    expect(sunAnglesFor("dusk").elevation).toBeGreaterThan(0);
    expect(sunAnglesFor("night").elevation).toBeLessThan(0);
  });

  it("returns a unit sun direction", () => {
    const dir = sunDirectionFor("day");
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 5);
    expect(skySunDirectionFor("night").y).toBeLessThan(0);
  });

  it("covers the sky more in rain than in dry weather", () => {
    expect(weatherClouds("rain").coverage).toBeGreaterThan(weatherClouds("dry").coverage);
  });

  it("extends the far plane far enough to see a distant skyline", () => {
    expect(lightingBudget("high").cameraFar).toBeGreaterThanOrEqual(12000);
    expect(lightingBudget("high").fogFar).toBeGreaterThanOrEqual(7000);
  });

  it("keeps night sky exposure below day", () => {
    expect(skyExposureScale("night", "dry")).toBeLessThan(skyExposureScale("day", "dry"));
  });
});
