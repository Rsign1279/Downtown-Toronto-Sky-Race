import { describe, expect, it } from "vitest";
import { compareBudget, featureLimits, isHardwareRenderer, parseBudgets } from "../../../scripts/perf-budget.mjs";

describe("feature budget files", () => {
  it("keeps partial feature limits and zero limits alongside defaults", () => {
    const budgets = { "*": { medianMs: 1.5, textures: 0 }, "postfx.bloom": { programs: 4 } };
    expect(parseBudgets(JSON.stringify(budgets))).toEqual(budgets);
  });

  it.each([
    "{", "null", "[]", "{}", '{"*":null}', '{"*":[]}', '{"*":{}}',
    '{"*":{"calls":"1"}}', '{"*":{"calls":true}}', '{"*":{"calls":null}}',
    '{"*":{"calls":-1}}', '{"*":{"medianMs":1e999}}', '{"*":{"calls":1,"draws":1}}',
    '{"*":{"constructor":1}}', '{"__proto__":{"calls":1}}', '{"":{"calls":1}}',
  ])("rejects invalid input %s", text => {
    expect(() => parseBudgets(text)).toThrow();
  });
});

describe("feature deltas", () => {
  const limits = { medianMs: 1.5, calls: 0, triangles: 200, textures: 1, programs: 2, gpuMs: 3 };
  it("accepts equality and negative deltas", () => {
    expect(compareBudget(limits, limits)).toEqual([]);
    expect(compareBudget({ ...limits, calls: -2, medianMs: -5, gpuMs: -1 }, limits)).toEqual([]);
  });

  it("identifies every overrun in a single comparison", () => {
    const actual = Object.fromEntries(Object.entries(limits).map(([key, limit]) => [key, limit + 1]));
    const errors = compareBudget(actual, limits);
    for (const key of Object.keys(limits)) expect(errors.join(" ")).toContain(key);
  });

  it("rejects missing and nonfinite measurements for budgeted metrics", () => {
    expect(compareBudget({}, { calls: 0 }).join(" ")).toContain("calls");
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(compareBudget({ ...limits, gpuMs: value }, limits).join(" ")).toContain("gpuMs");
      expect(compareBudget({ ...limits, medianMs: value }, limits).join(" ")).toContain("medianMs");
    }
  });

  it("requires and enforces a frame time fallback for an unavailable GPU timer", () => {
    const actual = { ...limits, gpuMs: null };
    expect(compareBudget(actual, { gpuMs: 3 })).not.toEqual([]);
    expect(compareBudget(actual, limits)).toEqual([]);
    expect(compareBudget(actual, { ...limits, medianMs: 1 }).join(" ")).toContain("medianMs");
    expect(compareBudget(actual, { calls: 0 })).toEqual([]);
  });
});

describe("integration limits", () => {
  const defaults = { "*": { calls: 30, medianMs: 100, gpuMs: 1 }, "postfx.motionBlur": { calls: 3 } };
  it("reports existing controls unless explicitly budgeted", () => {
    expect(featureLimits(defaults, {}, "crowd.enabled", true, true)).toEqual({});
    const overrides = { "*": { calls: 1 }, "crowd.enabled": { calls: 0 } };
    expect(featureLimits(defaults, overrides, "crowd.enabled", true, false)).toEqual({ calls: 0 });
  });

  it("uses hardware targets only in native mode and keeps new switches covered", () => {
    expect(featureLimits(defaults, {}, "postfx.motionBlur", false, true)).toEqual({
      calls: 3, medianMs: 100, gpuMs: 1,
    });
    expect(featureLimits(defaults, {}, "new.switch", false, false)).toEqual({ calls: 30, medianMs: 100 });
    expect(featureLimits(defaults, {}, "new.switch", false, true)).toEqual(defaults["*"]);
  });
});

describe("native renderer detection", () => {
  it("excludes software and unidentified renderers from hardware budgets", () => {
    for (const renderer of ["", "unknown", "ANGLE (Google, Vulkan SwiftShader Device)",
      "Mesa llvmpipe", "softpipe", "Microsoft Basic Render Driver", "Software Rasterizer", "lavapipe"]) {
      expect(isHardwareRenderer(renderer)).toBe(false);
    }
    expect(isHardwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M2)")).toBe(true);
  });

  it("retains explicit GPU overrides on software renderers", () => {
    const defaults = { "*": { gpuMs: 1, medianMs: 100 } };
    const custom = { "*": { gpuMs: 200 } };
    expect(featureLimits(defaults, custom, "new.switch", false, false)).toEqual({ gpuMs: 200, medianMs: 100 });
  });
});
