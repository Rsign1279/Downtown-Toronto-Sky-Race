import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createModule } from "../../../src/fx/dressing";
import { onCircuitLine, onRacingSurface } from "../../../src/fx/dressing/exclusion";
import { planDressing, solidPlacements, type DressingPlan } from "../../../src/fx/dressing/place";
import { DRESSING_SEED, type DressingStats, type Placement, type Quality } from "../../../src/fx/dressing/types";

const QUALITIES: Quality[] = ["low", "medium", "high"];
const CIRCUITS = ["financial-loop", "waterfront-loop", "old-town-loop"] as const;
const STREET_PROP_KEYS = [
  "streetlights",
  "signals",
  "hydrants",
  "benches",
  "bins",
  "shelters",
  "barriers",
  "cones",
  "fences",
  "spectators",
] as const;

type StreetPropKey = (typeof STREET_PROP_KEYS)[number];

const UPDATE_STATE = {
  timeOfDay: "day" as const,
  weather: "dry" as const,
  wetness: 0,
  cameraMode: "chase",
  speedKmh: 40,
  inReplay: false,
  inMenu: false,
};

function makeCtx(quality: Quality = "high") {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1.6, 0.1, 4200);
  camera.position.set(0, 8, 0);
  return {
    THREE,
    scene,
    camera,
    renderer: {} as THREE.WebGLRenderer,
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    city: new THREE.Group(),
    quality,
  };
}

function propCounts(plan: DressingPlan): Record<StreetPropKey | "trees", number> {
  return {
    streetlights: plan.streetlights.length,
    signals: plan.signals.length,
    hydrants: plan.hydrants.length,
    benches: plan.benches.length,
    bins: plan.bins.length,
    shelters: plan.shelters.length,
    barriers: plan.barriers.length,
    cones: plan.cones.length,
    fences: plan.fences.length,
    spectators: plan.spectators.length,
    trees: plan.trees.length,
  };
}

function assertFiniteStats(stats: DressingStats, label: string): void {
  for (const key of ["instances", "visibleInstances", "drawCalls", "chunks", "visibleChunks", "triangles"] as const) {
    expect(Number.isFinite(stats[key]), `${label} ${key}=${stats[key]}`).toBe(true);
  }
  expect(stats.hash.length, `${label} hash`).toBeGreaterThan(0);
}

function offendersOnSurface(items: Placement[], pad = 0.45): Placement[] {
  return items.filter((item) => onRacingSurface(item.x, item.z, pad));
}

describe("dressing pass 1 adversarial props", () => {
  it("is deterministic for the same seed and quality, and changes hash for a different seed", () => {
    const seedA = DRESSING_SEED;
    const seedB = DRESSING_SEED ^ 0x9e3779b9;
    for (const quality of QUALITIES) {
      for (const circuitId of [null, "financial-loop"] as const) {
        const a = planDressing(quality, circuitId, seedA);
        const b = planDressing(quality, circuitId, seedA);
        const c = planDressing(quality, circuitId, seedB);
        expect(a.hash, `${quality} ${circuitId} hash`).toBe(b.hash);
        expect(propCounts(a), `${quality} ${circuitId} counts`).toEqual(propCounts(b));
        expect(solidPlacements(a).length).toBe(solidPlacements(b).length);
        expect(c.hash, `${quality} ${circuitId} different seed`).not.toBe(a.hash);
      }
    }
  });

  it("keeps street props off the racing surface, and spectators off the circuit line", () => {
    expect(planDressing("high", null).spectators).toHaveLength(0);
    expect(planDressing("low", null).spectators).toHaveLength(0);
    expect(planDressing("medium", null).spectators).toHaveLength(0);

    for (const quality of QUALITIES) {
      for (const circuitId of CIRCUITS) {
        const plan = planDressing(quality, circuitId);
        for (const key of STREET_PROP_KEYS) {
          const items = plan[key];
          const hits = offendersOnSurface(items);
          expect(
            hits,
            `${quality} ${circuitId} ${key} on racing surface: ${hits
              .slice(0, 5)
              .map((item) => `${item.x.toFixed(2)},${item.z.toFixed(2)}`)
              .join(" | ")}`,
          ).toEqual([]);
        }
        expect(plan.spectators.length, `${quality} ${circuitId} spectators`).toBeGreaterThan(0);
        const onLine = plan.spectators.filter((item) => onCircuitLine(item.x, item.z, circuitId, 2.5));
        expect(
          onLine,
          `${quality} ${circuitId} spectators on circuit line: ${onLine
            .slice(0, 5)
            .map((item) => `${item.x.toFixed(2)},${item.z.toFixed(2)}`)
            .join(" | ")}`,
        ).toEqual([]);
      }
    }
  });

  it("keeps every solid prop on the ground with y in [0, 0.2)", () => {
    for (const quality of QUALITIES) {
      for (const circuitId of [null, ...CIRCUITS] as const) {
        const solids = solidPlacements(planDressing(quality, circuitId));
        expect(solids.length, `${quality} ${circuitId} solids`).toBeGreaterThan(50);
        const bad = solids.filter((item) => !(item.y >= 0 && item.y < 0.2));
        expect(
          bad,
          `${quality} ${circuitId} ground contact failures: ${bad
            .slice(0, 5)
            .map((item) => `y=${item.y} at ${item.x.toFixed(2)},${item.z.toFixed(2)}`)
            .join(" | ")}`,
        ).toEqual([]);
      }
    }
  });

  it("keeps high quality draw calls under 420 and well below instance count", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    module.update(0.016, UPDATE_STATE);
    const stats = module.stats();
    assertFiniteStats(stats, "high financial-loop");
    console.log(
      JSON.stringify({
        test: "draw-call-scaling",
        instances: stats.instances,
        visibleInstances: stats.visibleInstances,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        chunks: stats.chunks,
        visibleChunks: stats.visibleChunks,
        hash: stats.hash,
      }),
    );
    expect(stats.instances).toBeGreaterThan(400);
    expect(stats.drawCalls).toBeLessThan(420);
    expect(stats.drawCalls).toBeLessThan(stats.instances / 4);
    expect(stats.triangles).toBeGreaterThan(0);
    module.dispose();
  });

  it("culls visible instances when the camera moves far away and restores them on return", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    ctx.camera.position.set(0, 12, 0);
    module.update(0.016, UPDATE_STATE);
    const near = module.stats();
    ctx.camera.position.set(8000, 12, 8000);
    module.update(0.016, UPDATE_STATE);
    const far = module.stats();
    ctx.camera.position.set(0, 12, 0);
    module.update(0.016, UPDATE_STATE);
    const restored = module.stats();
    console.log(
      JSON.stringify({
        test: "culling",
        near: near.visibleInstances,
        far: far.visibleInstances,
        restored: restored.visibleInstances,
      }),
    );
    expect(near.visibleInstances).toBeGreaterThan(20);
    expect(far.visibleInstances).toBeLessThan(near.visibleInstances);
    expect(restored.visibleInstances).toBe(near.visibleInstances);
    module.dispose();
  });

  it("keeps stats finite and visible instances gradual while the camera moves 0 to 400 m", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    const samples: Array<{ x: number; visibleInstances: number; drawCalls: number; triangles: number }> = [];
    for (let x = 0; x <= 400; x += 40) {
      ctx.camera.position.set(x, 12, 0);
      module.update(0.016, UPDATE_STATE);
      const stats = module.stats();
      assertFiniteStats(stats, `lod-sample x=${x}`);
      samples.push({
        x,
        visibleInstances: stats.visibleInstances,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
      });
    }
    console.log(JSON.stringify({ test: "lod-popping", samples }));
    expect(samples).toHaveLength(11);
    for (const sample of samples) {
      expect(sample.visibleInstances, `visible at x=${sample.x}`).toBeGreaterThan(0);
    }
    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1]!;
      const next = samples[i]!;
      const drop = prev.visibleInstances - next.visibleInstances;
      const allowed = Math.max(80, Math.floor(prev.visibleInstances * 0.45));
      expect(
        drop,
        `visible instances dropped from ${prev.visibleInstances} at x=${prev.x} to ${next.visibleInstances} at x=${next.x}`,
      ).toBeLessThanOrEqual(allowed);
    }
    module.dispose();
  });

  it("produces props at low, medium, and high, with high streetlights at least matching low", () => {
    const counts = Object.fromEntries(
      QUALITIES.map((quality) => {
        const plan = planDressing(quality, "financial-loop");
        return [quality, propCounts(plan)];
      }),
    ) as Record<Quality, ReturnType<typeof propCounts>>;
    console.log(JSON.stringify({ test: "quality-presets", counts }));
    for (const quality of QUALITIES) {
      const plan = planDressing(quality, "financial-loop");
      expect(plan.streetlights.length, `${quality} streetlights`).toBeGreaterThan(0);
      expect(solidPlacements(plan).length, `${quality} solids`).toBeGreaterThan(50);
      expect(plan.hydrants.length + plan.benches.length + plan.bins.length, `${quality} furniture`).toBeGreaterThan(0);
    }
    expect(counts.high.streetlights).toBeGreaterThanOrEqual(counts.low.streetlights);
    expect(counts.medium.streetlights).toBeGreaterThanOrEqual(counts.low.streetlights);
  });

  it("survives repeated enable and disable of the instancing feature", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    module.update(0.016, UPDATE_STATE);
    const before = module.stats();
    expect(() => {
      for (let i = 0; i < 12; i++) {
        module.setEnabled("instancing", false);
        module.update(0.016, UPDATE_STATE);
        module.setEnabled("instancing", true);
        module.update(0.016, UPDATE_STATE);
      }
    }).not.toThrow();
    const after = module.stats();
    assertFiniteStats(after, "after instancing toggles");
    expect(after.hash).toBe(before.hash);
    expect(after.instances).toBe(before.instances);
    expect(after.visibleInstances).toBeGreaterThan(0);
    module.dispose();
  });

  it("drops street-prop draw calls when instancing is disabled", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    module.update(0.016, UPDATE_STATE);
    const enabled = module.stats();
    module.setEnabled("instancing", false);
    module.update(0.016, UPDATE_STATE);
    const disabled = module.stats();
    console.log(
      JSON.stringify({
        test: "instancing-toggle-stats",
        enabled: {
          visibleInstances: enabled.visibleInstances,
          drawCalls: enabled.drawCalls,
          triangles: enabled.triangles,
        },
        disabled: {
          visibleInstances: disabled.visibleInstances,
          drawCalls: disabled.drawCalls,
          triangles: disabled.triangles,
        },
      }),
    );
    expect(disabled.visibleInstances).toBeLessThan(enabled.visibleInstances);
    expect(disabled.drawCalls).toBeLessThan(enabled.drawCalls);
    expect(disabled.triangles).toBeLessThan(enabled.triangles);
    module.setEnabled("instancing", true);
    module.update(0.016, UPDATE_STATE);
    const restored = module.stats();
    expect(restored.visibleInstances).toBe(enabled.visibleInstances);
    expect(restored.drawCalls).toBe(enabled.drawCalls);
    module.dispose();
  });
});
