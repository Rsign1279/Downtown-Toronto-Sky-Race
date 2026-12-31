import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import { loadToggles, saveToggles, LIGHTING_STORAGE_KEY } from "../../../src/fx/lighting/persist";
import { skyExposureScale, sunAnglesFor, sunDirectionFor, weatherClouds } from "../../../src/fx/lighting/sun";

describe("lighting sun and budgets", () => {
  it("uses plausible Toronto sun elevations for day, dusk, and night", () => {
    expect(sunAnglesFor("day").elevation).toBeGreaterThan(sunAnglesFor("dusk").elevation);
    expect(sunAnglesFor("dusk").elevation).toBeGreaterThan(0);
    expect(sunAnglesFor("night").elevation).toBeLessThan(0);
  });

  it("returns a unit sun direction", () => {
    for (const time of ["day", "dusk", "night"] as const) {
      const dir = sunDirectionFor(time);
      expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 5);
      expect(dir.y).toBeGreaterThan(0);
    }
  });

  it("covers the sky more heavily in rain than in dry weather", () => {
    expect(weatherClouds("rain").coverage).toBeGreaterThan(weatherClouds("dry").coverage);
    expect(weatherClouds("rain").overcast).toBeGreaterThan(weatherClouds("dry").overcast);
  });

  it("keeps night sky exposure below day", () => {
    expect(skyExposureScale("night", "dry")).toBeLessThan(skyExposureScale("day", "dry"));
  });

  it("raises cascade, reflection, and view distance budgets with quality", () => {
    const low = lightingBudget("low");
    const high = lightingBudget("high");
    expect(high.cascades).toBeGreaterThan(low.cascades);
    expect(high.shadowMapSize).toBeGreaterThan(low.shadowMapSize);
    expect(high.reflectionScale).toBeGreaterThan(low.reflectionScale);
    expect(high.cameraFar).toBeGreaterThanOrEqual(12000);
    expect(high.fogFar).toBeGreaterThanOrEqual(7000);
  });

  it("round-trips lighting toggles through storage", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    };
    const toggles = loadToggles(storage);
    toggles.shadows = false;
    saveToggles(storage, toggles);
    expect(memory.get(LIGHTING_STORAGE_KEY)).toContain("shadows");
    expect(loadToggles(storage).shadows).toBe(false);
    expect(loadToggles(storage).sky).toBe(true);
  });
});
