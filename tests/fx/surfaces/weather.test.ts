import { describe, expect, it } from "vitest";
import { mapWeatherState, rippleParams, smoothWeather, togglesCompose } from "../../../src/fx/surfaces/weather";
import { SURFACES_FEATURES } from "../../../src/fx/surfaces/types";

const base = {
  timeOfDay: "day" as const,
  weather: "rain" as const,
  wetness: 0.42,
  snowCover: 0,
  cameraMode: "chase",
  speedKmh: 60,
  inReplay: false,
  inMenu: false,
};

describe("weather polish mapping", () => {
  it("maps wetness to puddle fill", () => {
    expect(mapWeatherState({ ...base, wetness: 0 }).puddleFill).toBe(0);
    expect(mapWeatherState({ ...base, wetness: 0.8 }).puddleFill).toBeGreaterThan(0.5);
  });

  it("smooths transitions instead of jumping", () => {
    const next = smoothWeather(0, 1, 1 / 60);
    expect(next).toBeGreaterThan(0);
    expect(next).toBeLessThan(0.1);
  });

  it("animates ripples only as a function of time and wetness", () => {
    const a = rippleParams(0, 0.6);
    const b = rippleParams(1, 0.6);
    expect(a.amplitude).toBeGreaterThan(0);
    expect(b.phase).toBeGreaterThan(a.phase);
  });

  it("accepts a full toggle map", () => {
    expect(togglesCompose({ noise: true, ao: false })).toBe(true);
  });

  it("registers weather polish", () => {
    expect(SURFACES_FEATURES.some((feature) => feature.id === "weatherPolish")).toBe(true);
  });
});
