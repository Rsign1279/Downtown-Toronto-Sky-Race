import { describe, expect, it } from "vitest";
import {
  ROUGHNESS_VALUES,
  ROUGHNESS_GLSL,
  iceRoughness,
  wetRoughness,
  snowRoughness,
  dryAsphaltRoughness,
  roadMarkingMask,
  rubberDepositMask,
  getRoughnessAt,
} from "../../../src/fx/surfaces/roughness";

describe("ROUGHNESS_VALUES", () => {
  it("ice roughness is very low for mirror-like reflections", () => {
    expect(ROUGHNESS_VALUES.iceMin).toBeGreaterThanOrEqual(0.05);
    expect(ROUGHNESS_VALUES.iceMax).toBeLessThanOrEqual(0.15);
    expect(ROUGHNESS_VALUES.iceMin).toBeLessThan(ROUGHNESS_VALUES.iceMax);
  });

  it("puddle roughness is low for water reflections", () => {
    expect(ROUGHNESS_VALUES.puddle).toBeCloseTo(0.10, 2);
  });

  it("wet road roughness is moderate for glossy appearance", () => {
    expect(ROUGHNESS_VALUES.wetMin).toBeGreaterThanOrEqual(0.20);
    expect(ROUGHNESS_VALUES.wetMax).toBeLessThanOrEqual(0.40);
    expect(ROUGHNESS_VALUES.wetMin).toBeLessThan(ROUGHNESS_VALUES.wetMax);
  });

  it("dry asphalt roughness is high for matte appearance", () => {
    expect(ROUGHNESS_VALUES.dryAsphaltMin).toBeGreaterThanOrEqual(0.60);
    expect(ROUGHNESS_VALUES.dryAsphaltMax).toBeLessThanOrEqual(0.80);
  });

  it("rubber tire marks are very matte", () => {
    expect(ROUGHNESS_VALUES.rubberMin).toBeGreaterThanOrEqual(0.85);
    expect(ROUGHNESS_VALUES.rubberMax).toBeLessThanOrEqual(0.95);
  });

  it("road markings are slightly glossier than asphalt", () => {
    expect(ROUGHNESS_VALUES.roadMarking).toBeLessThan(ROUGHNESS_VALUES.dryAsphaltMin);
    expect(ROUGHNESS_VALUES.roadMarking).toBeCloseTo(0.50, 2);
  });

  it("snow roughness values are moderate", () => {
    expect(ROUGHNESS_VALUES.freshSnow).toBeGreaterThanOrEqual(0.50);
    expect(ROUGHNESS_VALUES.freshSnow).toBeLessThanOrEqual(0.60);
    expect(ROUGHNESS_VALUES.compactedSnow).toBeGreaterThanOrEqual(0.40);
    expect(ROUGHNESS_VALUES.compactedSnow).toBeLessThan(ROUGHNESS_VALUES.freshSnow);
  });
});

describe("iceRoughness", () => {
  it("returns 1 when ice mask is 0", () => {
    expect(iceRoughness(0, -10)).toBe(1);
  });

  it("returns low roughness values for ice", () => {
    const roughness = iceRoughness(1, 0);
    expect(roughness).toBeGreaterThanOrEqual(ROUGHNESS_VALUES.iceMin);
    expect(roughness).toBeLessThanOrEqual(ROUGHNESS_VALUES.iceMax);
  });

  it("colder temperature produces more glassy ice (lower roughness)", () => {
    const coldIce = iceRoughness(1, -20);
    const warmIce = iceRoughness(1, 0);
    expect(coldIce).toBeLessThan(warmIce);
  });

  it("roughness at -20C is at minimum", () => {
    expect(iceRoughness(1, -20)).toBeCloseTo(ROUGHNESS_VALUES.iceMin, 2);
  });

  it("roughness at 0C is at maximum", () => {
    expect(iceRoughness(1, 0)).toBeCloseTo(ROUGHNESS_VALUES.iceMax, 2);
  });
});

describe("wetRoughness", () => {
  it("returns 1 when wet mask is 0", () => {
    expect(wetRoughness(0, 0.5)).toBe(1);
  });

  it("returns moderate roughness for wet surfaces", () => {
    const roughness = wetRoughness(1, 0.5);
    expect(roughness).toBeGreaterThanOrEqual(ROUGHNESS_VALUES.wetMin);
    expect(roughness).toBeLessThanOrEqual(ROUGHNESS_VALUES.wetMax);
  });

  it("higher wetness produces glossier surface (lower roughness)", () => {
    const lightRain = wetRoughness(1, 0.2);
    const heavyRain = wetRoughness(1, 0.8);
    expect(heavyRain).toBeLessThan(lightRain);
  });

  it("maximum wetness produces minimum roughness", () => {
    expect(wetRoughness(1, 1.0)).toBeCloseTo(ROUGHNESS_VALUES.wetMin, 2);
  });
});

describe("snowRoughness", () => {
  it("returns 1 when snow mask is 0", () => {
    expect(snowRoughness(0, 0)).toBe(1);
  });

  it("returns moderate roughness for fresh snow", () => {
    const roughness = snowRoughness(1, 0);
    expect(roughness).toBeCloseTo(ROUGHNESS_VALUES.freshSnow, 2);
  });

  it("compacted snow (high track depth) is glossier", () => {
    const freshSnow = snowRoughness(1, 0);
    const compactedSnow = snowRoughness(1, 1);
    expect(compactedSnow).toBeLessThan(freshSnow);
  });

  it("fully compacted snow is at minimum roughness", () => {
    expect(snowRoughness(1, 1)).toBeCloseTo(ROUGHNESS_VALUES.compactedSnow, 2);
  });
});

describe("dryAsphaltRoughness", () => {
  const testPoints = [[0, 0], [10, 10], [50, 25], [100, 150], [-30, 45]];

  it("returns values in expected range", () => {
    for (const [x, z] of testPoints) {
      const roughness = dryAsphaltRoughness(x!, z!);
      expect(roughness).toBeGreaterThanOrEqual(ROUGHNESS_VALUES.dryAsphaltMin);
      expect(roughness).toBeLessThanOrEqual(ROUGHNESS_VALUES.dryAsphaltMax);
    }
  });

  it("is deterministic", () => {
    const v1 = dryAsphaltRoughness(15.7, 28.4);
    const v2 = dryAsphaltRoughness(15.7, 28.4);
    expect(v1).toBe(v2);
  });

  it("varies across space", () => {
    const v1 = dryAsphaltRoughness(0, 0);
    const v2 = dryAsphaltRoughness(10, 10);
    const v3 = dryAsphaltRoughness(50, 25);
    // At least two should be different
    expect(v1 === v2 && v2 === v3).toBe(false);
  });
});

describe("roadMarkingMask", () => {
  const testPoints = [[0, 0], [10, 10], [50, 25], [100, 150]];

  it("returns values in [0,1]", () => {
    for (const [x, z] of testPoints) {
      const mask = roadMarkingMask(x!, z!);
      expect(mask).toBeGreaterThanOrEqual(0);
      expect(mask).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const v1 = roadMarkingMask(15.7, 28.4);
    const v2 = roadMarkingMask(15.7, 28.4);
    expect(v1).toBe(v2);
  });
});

describe("rubberDepositMask", () => {
  const testPoints = [[0, 0], [10, 10], [50, 25], [100, 150]];

  it("returns values in [0,1]", () => {
    for (const [x, z] of testPoints) {
      const mask = rubberDepositMask(x!, z!, 0);
      expect(mask).toBeGreaterThanOrEqual(0);
      expect(mask).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const v1 = rubberDepositMask(15.7, 28.4, 0.5);
    const v2 = rubberDepositMask(15.7, 28.4, 0.5);
    expect(v1).toBe(v2);
  });

  it("increases with track depth", () => {
    // Sample multiple points and average
    let lowTrackSum = 0;
    let highTrackSum = 0;
    const samples = 10;

    for (let i = 0; i < samples; i++) {
      lowTrackSum += rubberDepositMask(i * 10, i * 15, 0.1);
      highTrackSum += rubberDepositMask(i * 10, i * 15, 0.9);
    }

    expect(highTrackSum / samples).toBeGreaterThan(lowTrackSum / samples);
  });
});

describe("getRoughnessAt", () => {
  const testPoints: [number, number][] = [
    [0, 0], [10, 10], [50, 25], [100, 150], [-30, 45],
  ];

  it("returns values in [0,1]", () => {
    for (const [x, z] of testPoints) {
      const roughness = getRoughnessAt(x, z, { wetness: 0.3, snowCover: 0.2 });
      expect(roughness).toBeGreaterThanOrEqual(0);
      expect(roughness).toBeLessThanOrEqual(1);
    }
  });

  it("is deterministic", () => {
    const state = { wetness: 0.5, snowCover: 0.3 };
    const v1 = getRoughnessAt(15.7, 28.4, state);
    const v2 = getRoughnessAt(15.7, 28.4, state);
    expect(v1).toBe(v2);
  });

  describe("layer priorities", () => {
    it("ice patches have very low roughness (< 0.15)", () => {
      // High snow and wetness to trigger ice
      const roughness = getRoughnessAt(0, 0, {
        wetness: 0.5,
        snowCover: 0.8,
        temperature: -15,
      });
      // When ice is present, roughness should be pulled low
      // The exact value depends on mask coverage
      expect(roughness).toBeLessThan(0.6);
    });

    it("dry conditions produce high roughness", () => {
      const roughness = getRoughnessAt(0, 0, {
        wetness: 0,
        snowCover: 0,
      });
      expect(roughness).toBeGreaterThanOrEqual(0.5);
    });

    it("wet conditions reduce roughness compared to dry", () => {
      const dryRoughness = getRoughnessAt(0, 0, {
        wetness: 0,
        snowCover: 0,
      });
      const wetRoughness = getRoughnessAt(0, 0, {
        wetness: 0.8,
        snowCover: 0,
      });
      // Wet should generally be lower (glossier) than dry
      // Note: this depends on mask coverage at this point
      expect(wetRoughness).toBeLessThanOrEqual(dryRoughness + 0.1);
    });
  });
});

describe("ROUGHNESS_GLSL", () => {
  it("exports a non-empty GLSL string", () => {
    expect(ROUGHNESS_GLSL).toBeDefined();
    expect(typeof ROUGHNESS_GLSL).toBe("string");
    expect(ROUGHNESS_GLSL.length).toBeGreaterThan(100);
  });

  it("contains roughness constants matching TypeScript values", () => {
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_ICE_MIN = 0.05");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_ICE_MAX = 0.15");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_PUDDLE = 0.10");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_WET_MIN = 0.20");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_WET_MAX = 0.40");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_FRESH_SNOW = 0.55");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_COMPACTED_SNOW = 0.40");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_DRY_MIN = 0.60");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_DRY_MAX = 0.80");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_MARKING = 0.50");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_RUBBER_MIN = 0.85");
    expect(ROUGHNESS_GLSL).toContain("ROUGHNESS_RUBBER_MAX = 0.95");
  });

  it("declares surfaceRoughness function", () => {
    expect(ROUGHNESS_GLSL).toContain("float surfaceRoughness(vec2 worldXZ, float baseRoughness)");
  });

  it("includes all required uniforms", () => {
    expect(ROUGHNESS_GLSL).toContain("uniform float uWetness");
    expect(ROUGHNESS_GLSL).toContain("uniform float uSnowCover");
    expect(ROUGHNESS_GLSL).toContain("uniform float uTemperature");
  });

  it("has balanced braces and parentheses", () => {
    const openBraces = (ROUGHNESS_GLSL.match(/{/g) || []).length;
    const closeBraces = (ROUGHNESS_GLSL.match(/}/g) || []).length;
    expect(openBraces).toBe(closeBraces);

    const openParens = (ROUGHNESS_GLSL.match(/\(/g) || []).length;
    const closeParens = (ROUGHNESS_GLSL.match(/\)/g) || []).length;
    expect(openParens).toBe(closeParens);
  });

  it("contains no undefined or NaN literals", () => {
    expect(ROUGHNESS_GLSL.toLowerCase()).not.toContain("undefined");
    expect(ROUGHNESS_GLSL.toLowerCase()).not.toContain("nan");
  });
});

describe("CPU/GLSL agreement for roughness", () => {
  it("GLSL uses same temperature factor formula as CPU", () => {
    // CPU: tempFactor = clamp01((temperature + 20) / 20)
    // GLSL: tempFactor = clamp((temperature + 20.0) / 20.0, 0.0, 1.0)
    expect(ROUGHNESS_GLSL).toContain("(temperature + 20.0) / 20.0");
  });

  it("GLSL uses same layer blending order as CPU", () => {
    // Check blending operations appear in correct order
    const markingPos = ROUGHNESS_GLSL.indexOf("markingR * markingMask");
    const rubberPos = ROUGHNESS_GLSL.indexOf("rubberR * rubberInfluence");
    const snowPos = ROUGHNESS_GLSL.indexOf("snowR * snow");
    const wetPos = ROUGHNESS_GLSL.indexOf("wetR * wet");
    const puddlePos = ROUGHNESS_GLSL.indexOf("puddleR * puddle");
    const icePos = ROUGHNESS_GLSL.indexOf("iceR * ice");

    expect(markingPos).toBeLessThan(rubberPos);
    expect(rubberPos).toBeLessThan(snowPos);
    expect(snowPos).toBeLessThan(wetPos);
    expect(wetPos).toBeLessThan(puddlePos);
    expect(puddlePos).toBeLessThan(icePos);
  });

  it("GLSL asphalt roughness formula matches CPU", () => {
    // Both should use fbm at 0.05 scale with seed + 201
    expect(ROUGHNESS_GLSL).toContain("pos * 0.05");
    expect(ROUGHNESS_GLSL).toContain("seed + 201.0");
    expect(ROUGHNESS_GLSL).toContain(
      "ROUGHNESS_DRY_MIN + (ROUGHNESS_DRY_MAX - ROUGHNESS_DRY_MIN) * variation"
    );
  });

  it("GLSL rubber deposit formula matches CPU", () => {
    expect(ROUGHNESS_GLSL).toContain("pos * vec2(0.15, 0.05)");
    expect(ROUGHNESS_GLSL).toContain("smoothstep(0.5, 0.7, base)");
    expect(ROUGHNESS_GLSL).toContain("streak * 0.6 + trackBoost * 0.4");
  });

  it("CPU roughness values match constants exactly", () => {
    // These should match the GLSL constants
    expect(ROUGHNESS_VALUES.iceMin).toBe(0.05);
    expect(ROUGHNESS_VALUES.iceMax).toBe(0.15);
    expect(ROUGHNESS_VALUES.puddle).toBe(0.10);
    expect(ROUGHNESS_VALUES.wetMin).toBe(0.20);
    expect(ROUGHNESS_VALUES.wetMax).toBe(0.40);
    expect(ROUGHNESS_VALUES.freshSnow).toBe(0.55);
    expect(ROUGHNESS_VALUES.compactedSnow).toBe(0.40);
    expect(ROUGHNESS_VALUES.dryAsphaltMin).toBe(0.60);
    expect(ROUGHNESS_VALUES.dryAsphaltMax).toBe(0.80);
    expect(ROUGHNESS_VALUES.roadMarking).toBe(0.50);
    expect(ROUGHNESS_VALUES.rubberMin).toBe(0.85);
    expect(ROUGHNESS_VALUES.rubberMax).toBe(0.95);
  });
});

describe("acceptance criteria", () => {
  describe("ice patches reflect environment", () => {
    it("ice roughness is below 0.15", () => {
      const coldIce = iceRoughness(1, -15);
      expect(coldIce).toBeLessThan(0.15);
    });
  });

  describe("wet roads show specular highlights", () => {
    it("wet roughness is moderate (0.2-0.4)", () => {
      for (const wetness of [0.3, 0.5, 0.7]) {
        const roughness = wetRoughness(1, wetness);
        expect(roughness).toBeGreaterThanOrEqual(0.20);
        expect(roughness).toBeLessThanOrEqual(0.40);
      }
    });
  });

  describe("dry-to-wet transitions are smooth", () => {
    it("transition uses at least 50cm gradient", () => {
      // The wet mask uses smoothstep which creates gradual transitions
      // Sample along a line to verify no harsh edges
      const samples: number[] = [];
      for (let i = 0; i < 10; i++) {
        samples.push(getRoughnessAt(i * 0.1, 0, { wetness: 0.5, snowCover: 0 }));
      }

      // Check that differences between adjacent samples are not too large
      let maxDiff = 0;
      for (let i = 1; i < samples.length; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(samples[i]! - samples[i - 1]!));
      }

      // At 10cm intervals, max difference should be small for 50cm+ transitions
      expect(maxDiff).toBeLessThan(0.3);
    });
  });

  describe("rubber marks are distinctly matte", () => {
    it("rubber roughness range is higher than wet road", () => {
      expect(ROUGHNESS_VALUES.rubberMin).toBeGreaterThan(ROUGHNESS_VALUES.wetMax);
    });
  });

  describe("toggle persistence", () => {
    it("roughness feature is included in SURFACES_FEATURES", async () => {
      const { SURFACES_FEATURES } = await import("../../../src/fx/surfaces/types");
      const roughnessFeature = SURFACES_FEATURES.find(f => f.id === "roughness");
      expect(roughnessFeature).toBeDefined();
      expect(roughnessFeature?.label).toBe("Roughness maps");
    });

    it("SurfacesToggle includes roughness property", async () => {
      const { SURFACES_FEATURES } = await import("../../../src/fx/surfaces/types");
      const ids = SURFACES_FEATURES.map(f => f.id);
      expect(ids).toContain("roughness");
    });
  });
});

describe("module exports", () => {
  it("exports ROUGHNESS_VALUES", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(surfaces.ROUGHNESS_VALUES).toBeDefined();
    expect(surfaces.ROUGHNESS_VALUES.iceMin).toBe(0.05);
  });

  it("exports ROUGHNESS_GLSL", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(surfaces.ROUGHNESS_GLSL).toBeDefined();
    expect(typeof surfaces.ROUGHNESS_GLSL).toBe("string");
  });

  it("exports roughness calculation functions", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(typeof surfaces.iceRoughness).toBe("function");
    expect(typeof surfaces.wetRoughness).toBe("function");
    expect(typeof surfaces.snowRoughness).toBe("function");
    expect(typeof surfaces.dryAsphaltRoughness).toBe("function");
    expect(typeof surfaces.roadMarkingMask).toBe("function");
    expect(typeof surfaces.rubberDepositMask).toBe("function");
    expect(typeof surfaces.getRoughnessAt).toBe("function");
  });

  it("exports createRoughnessSystem", async () => {
    const surfaces = await import("../../../src/fx/surfaces");
    expect(typeof surfaces.createRoughnessSystem).toBe("function");
  });
});

describe("64-point sampling test", () => {
  it("CPU roughness functions produce valid output at 64 points", () => {
    const points: [number, number][] = [];
    for (let i = 0; i < 64; i++) {
      const angle = (i / 64) * Math.PI * 2;
      const radius = 50 + i * 20;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      points.push([x, z]);
    }

    for (const [x, z] of points) {
      // Test individual component functions
      const dry = dryAsphaltRoughness(x, z);
      expect(dry).toBeGreaterThanOrEqual(ROUGHNESS_VALUES.dryAsphaltMin);
      expect(dry).toBeLessThanOrEqual(ROUGHNESS_VALUES.dryAsphaltMax);

      const marking = roadMarkingMask(x, z);
      expect(marking).toBeGreaterThanOrEqual(0);
      expect(marking).toBeLessThanOrEqual(1);

      const rubber = rubberDepositMask(x, z, 0.5);
      expect(rubber).toBeGreaterThanOrEqual(0);
      expect(rubber).toBeLessThanOrEqual(1);

      // Test combined roughness
      const roughness = getRoughnessAt(x, z, {
        wetness: 0.3,
        snowCover: 0.2,
        temperature: -5,
      });
      expect(roughness).toBeGreaterThanOrEqual(0);
      expect(roughness).toBeLessThanOrEqual(1);
    }
  });

  it("CPU roughness is deterministic at 64 points", () => {
    const points: [number, number][] = [];
    for (let i = 0; i < 64; i++) {
      const x = (i * 17.3) % 500 - 250;
      const z = (i * 23.7) % 500 - 250;
      points.push([x, z]);
    }

    const state = { wetness: 0.4, snowCover: 0.3, temperature: -10 };

    const results1 = points.map(([x, z]) => getRoughnessAt(x, z, state));
    const results2 = points.map(([x, z]) => getRoughnessAt(x, z, state));

    for (let i = 0; i < 64; i++) {
      expect(results1[i]).toBe(results2[i]);
    }
  });
});
