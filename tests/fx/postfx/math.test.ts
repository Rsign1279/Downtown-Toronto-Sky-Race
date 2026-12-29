import { describe, expect, it } from "vitest";
import {
  acesFilmic,
  adaptExposure,
  bloomTune,
  haloFalloff,
  hdrEmitterBoost,
  preserveHue,
  buildLut,
  circleOfConfusion,
  gradeFor,
  heightFogDensity,
  volumeTune,
  identityLutIndex,
  luminance,
  sampleLut,
  softThreshold,
  targetExposure,
} from "../../../src/fx/postfx/math";
import { qualityBudget } from "../../../src/fx/postfx/types";

describe("postfx math", () => {
  it("round-trips an identity LUT within one 8-bit step", () => {
    const size = 16;
    const lut = buildLut(size, null);
    for (const sample of [0, 0.25, 0.5, 0.73, 1]) {
      const [r, g, b] = sampleLut(lut, size, sample, sample * 0.8, 1 - sample);
      expect(Math.abs(r - sample)).toBeLessThan(1 / 255 + 1e-6);
      expect(Math.abs(g - sample * 0.8)).toBeLessThan(1 / 255 + 1e-6);
      expect(Math.abs(b - (1 - sample))).toBeLessThan(1 / 255 + 1e-6);
    }
    expect(identityLutIndex(size, 0, 0, 0)).toEqual([0, 0, 0]);
    expect(identityLutIndex(size, 1, 1, 1)).toEqual([15, 15, 15]);
  });

  it("keeps filmic mid-gray finite and compresses highlights", () => {
    const mid = acesFilmic(0.18, 0.18, 0.18, 1);
    const hot = acesFilmic(8, 8, 8, 1);
    expect(mid.every((c) => Number.isFinite(c) && c > 0.05 && c < 0.6)).toBe(true);
    expect(hot.every((c) => c <= 1 && c > 0.85)).toBe(true);
    expect(luminance(hot[0], hot[1], hot[2])).toBeGreaterThan(luminance(mid[0], mid[1], mid[2]));
  });

  it("adapts exposure smoothly without pumping past the target", () => {
    let exposure = 1;
    const target = targetExposure(0.08, 0.18);
    const samples: number[] = [];
    for (let i = 0; i < 30; i++) {
      exposure = adaptExposure(exposure, target, 1 / 60, 0.6);
      samples.push(exposure);
    }
    expect(target).toBeGreaterThan(1);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!).toBeGreaterThanOrEqual(samples[i - 1]! - 1e-6);
      expect(samples[i]!).toBeLessThanOrEqual(target + 1e-6);
    }
    const jump = Math.abs(samples[1]! - samples[0]!);
    expect(jump).toBeLessThan(0.2);
  });

  it("gives HDR emitters a soft bloom contribution and mid-gray almost none", () => {
    const hdr = softThreshold(4.2, 0.9, 0.4);
    const mid = softThreshold(0.18, 0.9, 0.4);
    expect(hdr).toBeGreaterThan(2);
    expect(mid).toBeLessThan(0.02);
  });

  it("widens circle of confusion away from the focus plane", () => {
    const focused = circleOfConfusion(12, 12, 0.04, 2.8, 0.036);
    const far = circleOfConfusion(40, 12, 0.04, 2.8, 0.036);
    const near = circleOfConfusion(4, 12, 0.04, 2.8, 0.036);
    expect(focused).toBeLessThan(0.02);
    expect(far).toBeGreaterThan(focused);
    expect(near).toBeGreaterThan(focused);
  });

  it("drops height fog with altitude and retunes bloom by time of day", () => {
    expect(heightFogDensity(0, 0.03, 0.04)).toBeGreaterThan(heightFogDensity(40, 0.03, 0.04));
    expect(volumeTune("dusk", "dry", 0).shafts).toBeGreaterThan(volumeTune("night", "dry", 0).shafts);
    expect(volumeTune("night", "rain", 0.4).cones).toBeGreaterThan(volumeTune("night", "dry", 0).cones);
    expect(volumeTune("day", "dry", 0).aerial).toBeGreaterThan(0.12);
    expect(bloomTune("night", "rain").intensity).toBeGreaterThan(bloomTune("day", "dry").intensity);
    expect(bloomTune("night", "dry").threshold).toBeLessThan(bloomTune("day", "dry").threshold);
    expect(bloomTune("night", "dry").intensity).toBeLessThan(0.8);
    expect(bloomTune("night", "rain").intensity).toBeGreaterThan(bloomTune("night", "dry").intensity);
    expect(bloomTune("day", "dry").intensity).toBeLessThan(0.2);
  });

  it("falls off a bloom halo smoothly and keeps source hue", () => {
    const near = haloFalloff(1, 4);
    const mid = haloFalloff(4, 4);
    const far = haloFalloff(10, 4);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    const warm = preserveHue(1.8, 1.1, 0.4, 0.5);
    expect(warm[0] / warm[1]).toBeCloseTo(1.8 / 1.1, 5);
    expect(warm[1] / warm[2]).toBeCloseTo(1.1 / 0.4, 5);
  });

  it("pushes night lamps, signals, signs, and the tower into HDR", () => {
    expect(hdrEmitterBoost("lamp", "night", "rain")).toBeGreaterThan(hdrEmitterBoost("lamp", "day", "dry"));
    expect(hdrEmitterBoost("window", "night", "dry")).toBeGreaterThan(2);
    expect(hdrEmitterBoost("sign", "night", "dry")).toBeGreaterThan(2);
    expect(hdrEmitterBoost("tower", "night", "dry")).toBeGreaterThan(4);
    expect(hdrEmitterBoost("head", "night", "dry")).toBeGreaterThan(3);
    expect(hdrEmitterBoost("tail", "night", "dry")).toBeGreaterThan(3);
    expect(hdrEmitterBoost("signal", "night", "dry")).toBeGreaterThan(3);
  });

  it("builds distinct day, dusk, night, rain, and snow grades", () => {
    const day = gradeFor("day", "dry", "cinematic");
    const dusk = gradeFor("dusk", "dry", "cinematic");
    const night = gradeFor("night", "dry", "cinematic");
    const rain = gradeFor("day", "rain", "cinematic");
    const snow = gradeFor("day", "snow", "natural");
    expect(dusk.temperature).toBeGreaterThan(day.temperature);
    expect(night.gain[2]).toBeGreaterThan(night.gain[0]);
    expect(rain.saturation).toBeLessThan(day.saturation);
    expect(snow.saturation).toBeLessThan(day.saturation);
    const natural = gradeFor("day", "dry", "natural");
    const vivid = gradeFor("day", "dry", "vivid");
    expect(vivid.saturation).toBeGreaterThan(natural.saturation + 0.15);
    expect(vivid.contrast).toBeGreaterThan(natural.contrast + 0.08);
    expect(night.lift[2]).toBeGreaterThan(night.lift[0]);
    expect(dusk.shadow[2]).toBeGreaterThan(dusk.shadow[0]);
  });

  it("scales quality budgets for low, medium, and high", () => {
    const low = qualityBudget("low");
    const mid = qualityBudget("medium");
    const high = qualityBudget("high");
    expect(low.bloomMips).toBeLessThan(mid.bloomMips);
    expect(mid.volumeSteps).toBeLessThan(high.volumeSteps);
    expect(high.samples).toBeGreaterThan(low.samples);
    expect(high.lightCones).toBeGreaterThan(low.lightCones);
  });
});
