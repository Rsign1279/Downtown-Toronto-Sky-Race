import { describe, expect, it } from "vitest";
import { particleLife, rainAspectRatio, sprayRate, weatherRate } from "../../../src/fx/particles/emitters";
import { PARTICLE_CAPS } from "../../../src/fx/particles/types";

describe("particle emission", () => {
  it("stops spray when the car stops", () => {
    expect(sprayRate("rain", 0, 0.8, 0)).toBe(0);
  });

  it("raises spray with speed and wetness", () => {
    expect(sprayRate("rain", 80, 0.8, 0)).toBeGreaterThan(sprayRate("rain", 30, 0.8, 0));
    expect(sprayRate("rain", 80, 0.9, 0)).toBeGreaterThan(sprayRate("rain", 80, 0.2, 0));
  });

  it("emits snow spray in snow mode", () => {
    expect(sprayRate("snow", 70, 0.4, 0)).toBeGreaterThan(0);
  });

  it("raises snow spray once the car is above 40 km/h", () => {
    expect(sprayRate("snow", 48, 0.5, 0)).toBeGreaterThan(sprayRate("snow", 32, 0.5, 0) * 2);
  });

  it("keeps menu weather particles above 20 in rain and snow", () => {
    expect(weatherRate("rain", "medium", true)).toBeGreaterThan(20);
    expect(weatherRate("snow", "medium", true)).toBeGreaterThan(20);
    expect(weatherRate("dry", "high", true)).toBe(0);
  });

  it("caps particle counts by preset", () => {
    expect(PARTICLE_CAPS.low).toBe(1000);
    expect(PARTICLE_CAPS.medium).toBe(4000);
    expect(PARTICLE_CAPS.high).toBe(10000);
  });

  it("uses finite lifetimes and elongated rain", () => {
    expect(particleLife("spray")).toBeGreaterThan(0.5);
    expect(rainAspectRatio()).toBeGreaterThan(3);
  });
});
