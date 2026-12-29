import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { createTorontoWorld } from "../../../src/world/cityWorld";
import { driveCircuit } from "../../../src/sim/autopilot";
import { Simulation } from "../../../src/sim/simulation";
import { DRESSING } from "../../../src/fx/dressing/data";
import { onRacingSurface } from "../../../src/fx/dressing/exclusion";
import { createModule } from "../../../src/fx/dressing";
import { planDressing, solidPlacements } from "../../../src/fx/dressing/place";
import { redLaneStreetNames } from "../../../src/fx/dressing/streets";
import { chunkCountFor } from "../../../src/fx/dressing/instancing";
import { SIM_DT } from "../../helpers";

function makeCtx(quality: "low" | "medium" | "high" = "high") {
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

describe("dressing data", () => {
  it("uses the same projection as the city bake and includes rail, parks, and piers", () => {
    expect(DRESSING.source.origin).toEqual(CITY.source.origin);
    expect(DRESSING.source.projection).toBe(CITY.source.projection);
    expect(DRESSING.rail.length).toBeGreaterThan(200);
    expect(DRESSING.parks.length).toBeGreaterThan(100);
    expect(DRESSING.piers.length).toBeGreaterThan(20);
    expect(DRESSING.pitches.length).toBeGreaterThan(20);
    expect(DRESSING.bikeStreets.some((street) => street.name.includes("Bay"))).toBe(true);
    expect(DRESSING.source.attribution).toContain("OpenStreetMap");
  });
});

describe("procedural dressing plan", () => {
  it("is deterministic for the same seed and quality", () => {
    const a = planDressing("high", "financial-loop");
    const b = planDressing("high", "financial-loop");
    expect(a.hash).toBe(b.hash);
    expect(a.trees.length).toBe(b.trees.length);
    expect(a.streetlights.length).toBeGreaterThan(80);
    expect(a.trees.length).toBeGreaterThan(200);
  });

  it("keeps solid props off the racing surface and on the ground", () => {
    const plan = planDressing("medium", "waterfront-loop");
    const solids = solidPlacements(plan);
    expect(solids.length).toBeGreaterThan(100);
    for (const item of solids) {
      expect(item.y).toBeGreaterThanOrEqual(0);
      expect(item.y).toBeLessThan(0.2);
      expect(onRacingSurface(item.x, item.z, 0.2), `${item.x},${item.z}`).toBe(false);
    }
  });

  it("places spectators only when a circuit is active", () => {
    expect(planDressing("high", null).spectators).toHaveLength(0);
    expect(planDressing("high", "old-town-loop").spectators.length).toBeGreaterThan(8);
  });

  it("paints red transit lanes only on King Street", () => {
    expect(redLaneStreetNames().sort()).toEqual(["King Street East", "King Street West"]);
    expect(CITY.roads.some((road) => road.name === "King Street West" && road.tram)).toBe(true);
    expect(CITY.roads.some((road) => road.name === "Queen Street West")).toBe(true);
  });
});

describe("chunked instancing", () => {
  it("keeps draw calls tied to chunks rather than instance count", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    const stats = module.stats();
    const treeChunks = chunkCountFor(module.plan().trees);
    expect(stats.instances).toBeGreaterThan(400);
    expect(treeChunks).toBeGreaterThan(4);
    expect(stats.drawCalls).toBeLessThan(420);
    expect(stats.drawCalls).toBeLessThan(stats.instances / 4);
    expect(stats.chunks).toBeGreaterThan(8);
    module.dispose();
  });

  it("culls distant chunks and does not pop the whole layer at once", () => {
    const ctx = makeCtx("medium");
    const module = createModule(ctx);
    ctx.camera.position.set(0, 12, 0);
    module.update(0.016, {
      timeOfDay: "day",
      weather: "dry",
      wetness: 0,
      cameraMode: "chase",
      speedKmh: 40,
      inReplay: false,
      inMenu: false,
    });
    const near = module.stats().visibleInstances;
    ctx.camera.position.set(8000, 12, 8000);
    module.update(0.016, {
      timeOfDay: "day",
      weather: "dry",
      wetness: 0,
      cameraMode: "chase",
      speedKmh: 40,
      inReplay: false,
      inMenu: false,
    });
    const far = module.stats().visibleInstances;
    expect(near).toBeGreaterThan(20);
    expect(far).toBeLessThan(near);
    module.dispose();
  });

  it("survives quality switches and feature toggles", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setQuality("low");
    const low = module.stats().instances;
    module.setQuality("high");
    const high = module.stats().instances;
    expect(high).toBeGreaterThan(low);
    module.setEnabled("vegetation", false);
    module.setEnabled("vegetation", true);
    module.setEnabled("streets", false);
    module.setEnabled("streets", true);
    expect(module.stats().hash).toBe(planDressing("high", null).hash);
    module.dispose();
  });
});

describe("dressing does not change race collision", () => {
  it("leaves circuit walls unchanged and lets the AI finish", () => {
    const before = createTorontoWorld("financial-loop");
    const wallCount = before.walls.length;
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    const after = createTorontoWorld("financial-loop");
    expect(after.walls.length).toBe(wallCount);
    const sim = new Simulation({ carId: "harbor-gt", world: "toronto", circuitId: "financial-loop" });
    const result = driveCircuit(sim, "financial-loop", 170);
    expect(result.completed).toBe(true);
    expect(result.finite).toBe(true);
    module.dispose();
  }, 180000);

  it("keeps a free-roam car finite after dressing is planned", () => {
    planDressing("high", null);
    const sim = new Simulation({ carId: "harbor-gt", world: "toronto" });
    sim.setInput({ throttle: 0.7, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 4; i++) sim.step(SIM_DT);
    expect(sim.telemetry().finite).toBe(true);
    expect(sim.vehicle.position.y).toBeGreaterThan(0.1);
  });
});
