import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { createModule } from "../../../src/fx/dressing";
import { DRESSING } from "../../../src/fx/dressing/data";
import { nearestRoadDistance, onRacingSurface } from "../../../src/fx/dressing/exclusion";
import { distToSegment, pointInRing, ringBounds } from "../../../src/fx/dressing/geom";
import { inChaseCorridor } from "../../../src/fx/dressing/exclusion";
import { planDressing } from "../../../src/fx/dressing/place";
import {
  TREE_MAX_HEIGHT_M,
  TREE_MIN_HEIGHT_M,
  broadleafTreeGeometry,
  treeImpostorGeometry,
  treeMeshHeight,
} from "../../../src/fx/dressing/trees";
import { DRESSING_SEED, type Placement, type Quality } from "../../../src/fx/dressing/types";

const QUALITIES: Quality[] = ["low", "medium", "high"];
const ROAD_PAD = 0.35;
const NN_TOLERANCE_M = 0.4;
const NN_SHARE_LIMIT = 0.7;
const MIN_PARK_TREES = 16;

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

function uniqueVariants(trees: Placement[]): number[] {
  return [...new Set(trees.map((tree) => tree.variant))].sort((a, b) => a - b);
}

function nearestCityRoad(x: number, z: number): { dist: number; half: number; name: string } {
  let best = Infinity;
  let half = 0;
  let name = "";
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const dist = distToSegment(x, z, road.pts[i]!, road.pts[i + 1]!, road.pts[i + 2]!, road.pts[i + 3]!);
      if (dist < best) {
        best = dist;
        half = road.width * 0.5;
        name = road.name;
      }
    }
  }
  return { dist: best, half, name };
}

function treeAvoidsRoad(tree: Placement): { ok: boolean; detail: string } {
  if (!onRacingSurface(tree.x, tree.z, ROAD_PAD)) return { ok: true, detail: "" };
  const hashed = nearestRoadDistance(tree.x, tree.z);
  if (hashed.dist > hashed.half + ROAD_PAD) return { ok: true, detail: "" };
  const city = nearestCityRoad(tree.x, tree.z);
  if (city.dist > city.half + ROAD_PAD) return { ok: true, detail: "" };
  return {
    ok: false,
    detail: `${tree.x.toFixed(2)},${tree.z.toFixed(2)} hashed=${hashed.dist.toFixed(2)}/${(hashed.half + ROAD_PAD).toFixed(2)} ${hashed.name} city=${city.dist.toFixed(2)}/${(city.half + ROAD_PAD).toFixed(2)} ${city.name}`,
  };
}

interface BuildingIndex {
  cell: number;
  buckets: Map<string, number[]>;
}

function buildingKey(ix: number, iz: number): string {
  return `${ix},${iz}`;
}

function buildBuildingIndex(): BuildingIndex {
  const cell = 48;
  const buckets = new Map<string, number[]>();
  CITY.buildings.forEach((building, index) => {
    const bounds = ringBounds(building.pts);
    const minX = Math.floor(bounds.minX / cell);
    const maxX = Math.floor(bounds.maxX / cell);
    const minZ = Math.floor(bounds.minZ / cell);
    const maxZ = Math.floor(bounds.maxZ / cell);
    for (let ix = minX; ix <= maxX; ix++) {
      for (let iz = minZ; iz <= maxZ; iz++) {
        const id = buildingKey(ix, iz);
        const list = buckets.get(id);
        if (list) list.push(index);
        else buckets.set(id, [index]);
      }
    }
  });
  return { cell, buckets };
}

function buildingAt(index: BuildingIndex, x: number, z: number): { id: number; kind: string } | null {
  const ix = Math.floor(x / index.cell);
  const iz = Math.floor(z / index.cell);
  const ids = index.buckets.get(buildingKey(ix, iz)) ?? [];
  for (const id of ids) {
    const building = CITY.buildings[id];
    if (!building) continue;
    if (pointInRing(x, z, building.pts)) return { id: building.id, kind: building.kind };
  }
  return null;
}

function treesInsidePark(trees: Placement[], pts: number[]): Placement[] {
  return trees.filter((tree) => pointInRing(tree.x, tree.z, pts));
}

function nearestNeighborDistances(trees: Placement[]): number[] {
  const distances: number[] = [];
  for (let i = 0; i < trees.length; i++) {
    const a = trees[i]!;
    let best = Infinity;
    for (let j = 0; j < trees.length; j++) {
      if (i === j) continue;
      const b = trees[j]!;
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      if (dist < best) best = dist;
    }
    distances.push(best);
  }
  return distances;
}

function largestNearShare(distances: number[], tolerance: number): { share: number; center: number; count: number } {
  let bestCount = 0;
  let bestCenter = 0;
  for (const center of distances) {
    let count = 0;
    for (const value of distances) {
      if (Math.abs(value - center) <= tolerance) count += 1;
    }
    if (count > bestCount) {
      bestCount = count;
      bestCenter = center;
    }
  }
  return { share: distances.length === 0 ? 0 : bestCount / distances.length, center: bestCenter, count: bestCount };
}

function namedParkWithMostTrees(trees: Placement[]): {
  name: string;
  kind: string;
  trees: Placement[];
} | null {
  let best: { name: string; kind: string; trees: Placement[] } | null = null;
  for (const park of DRESSING.parks) {
    if (!park.name) continue;
    const inside = treesInsidePark(trees, park.pts);
    if (!best || inside.length > best.trees.length) {
      best = { name: park.name, kind: park.kind, trees: inside };
    }
  }
  return best;
}

describe("dressing pass 2 adversarial trees and parks", () => {
  it("uses at least 4 tree variant values on the high-quality plan", () => {
    const plan = planDressing("high", "financial-loop");
    const variants = uniqueVariants(plan.trees);
    const species = [...new Set(plan.trees.map((tree) => ((tree.variant % 4) + 4) % 4))].sort((a, b) => a - b);
    console.log(JSON.stringify({ test: "species-variety", treeCount: plan.trees.length, variants, species }));
    expect(plan.trees.length).toBeGreaterThan(200);
    expect(variants.length, `high-quality variants=${variants.join(",")}`).toBeGreaterThanOrEqual(4);
  });

  it("keeps every tree off the racing surface or outside road half-width plus a small pad", () => {
    const offenders: string[] = [];
    for (const quality of QUALITIES) {
      for (const circuitId of [null, "financial-loop", "waterfront-loop"] as const) {
        const plan = planDressing(quality, circuitId);
        expect(plan.trees.length, `${quality} ${circuitId} trees`).toBeGreaterThan(50);
        for (const tree of plan.trees) {
          const result = treeAvoidsRoad(tree);
          if (!result.ok) offenders.push(`${quality} ${circuitId} ${result.detail}`);
        }
      }
    }
    expect(offenders, `trees on roads: ${offenders.slice(0, 8).join(" | ")}`).toEqual([]);
  });

  it("keeps every tree center outside CITY.buildings footprints", () => {
    const index = buildBuildingIndex();
    const offenders: string[] = [];
    for (const quality of QUALITIES) {
      const plan = planDressing(quality, "financial-loop");
      for (const tree of plan.trees) {
        const hit = buildingAt(index, tree.x, tree.z);
        if (hit) {
          offenders.push(
            `${quality} tree ${tree.x.toFixed(2)},${tree.z.toFixed(2)} inside building ${hit.id} (${hit.kind})`,
          );
        }
      }
    }
    console.log(
      JSON.stringify({
        test: "trees-avoid-buildings",
        buildingCount: CITY.buildings.length,
        offenderCount: offenders.length,
        samples: offenders.slice(0, 12),
      }),
    );
    expect(
      offenders,
      `tree centers inside building polygons (${offenders.length}): ${offenders.slice(0, 8).join(" | ")}`,
    ).toEqual([]);
  });

  it("avoids grid planting in a named park with many trees", () => {
    const plan = planDressing("high", null);
    const park = namedParkWithMostTrees(plan.trees);
    expect(park, "expected a named park").not.toBeNull();
    expect(park!.trees.length, `${park!.name} tree count`).toBeGreaterThanOrEqual(MIN_PARK_TREES);
    const distances = nearestNeighborDistances(park!.trees);
    const cluster = largestNearShare(distances, NN_TOLERANCE_M);
    const sorted = [...distances].sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        test: "park-nn-variety",
        park: park!.name,
        kind: park!.kind,
        treeCount: park!.trees.length,
        nnMin: sorted[0],
        nnMedian: sorted[Math.floor(sorted.length / 2)],
        nnMax: sorted[sorted.length - 1],
        clusterShare: cluster.share,
        clusterCenter: cluster.center,
        clusterCount: cluster.count,
      }),
    );
    expect(
      cluster.share,
      `${park!.name}: ${cluster.count}/${park!.trees.length} trees share NN distance ~${cluster.center.toFixed(2)} m within ${NN_TOLERANCE_M} m`,
    ).toBeLessThanOrEqual(NN_SHARE_LIMIT);
  });

  it("is deterministic for the same seed: same tree count and hash", () => {
    const seedA = DRESSING_SEED;
    const seedB = DRESSING_SEED ^ 0x9e3779b9;
    for (const quality of QUALITIES) {
      const a = planDressing(quality, "financial-loop", seedA);
      const b = planDressing(quality, "financial-loop", seedA);
      const c = planDressing(quality, "financial-loop", seedB);
      expect(a.trees.length, `${quality} tree count`).toBe(b.trees.length);
      expect(a.hash, `${quality} hash`).toBe(b.hash);
      expect(c.hash, `${quality} different seed`).not.toBe(a.hash);
    }
    const highA = planDressing("high", null, seedA);
    const highB = planDressing("high", null, seedA);
    console.log(
      JSON.stringify({
        test: "tree-determinism",
        treeCount: highA.trees.length,
        hash: highA.hash,
        repeatCount: highB.trees.length,
        repeatHash: highB.hash,
      }),
    );
    expect(highA.trees.length).toBe(highB.trees.length);
    expect(highA.hash).toBe(highB.hash);
  });

  it("keeps high quality draw calls under 420 and records tree cost", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    module.update(0.016, UPDATE_STATE);
    const stats = module.stats();
    const treeCount = module.plan().trees.length;
    console.log(
      JSON.stringify({
        test: "tree-cost",
        treeCount,
        instances: stats.instances,
        visibleInstances: stats.visibleInstances,
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        chunks: stats.chunks,
        visibleChunks: stats.visibleChunks,
        hash: stats.hash,
      }),
    );
    expect(treeCount).toBeGreaterThan(200);
    expect(stats.instances).toBeGreaterThan(treeCount);
    expect(stats.drawCalls).toBeLessThan(420);
    expect(stats.triangles).toBeGreaterThan(0);
    expect(Number.isFinite(stats.drawCalls)).toBe(true);
    expect(Number.isFinite(stats.triangles)).toBe(true);
    module.dispose();
  });

  it("gives high quality at least as many trees as low", () => {
    const low = planDressing("low", "financial-loop");
    const medium = planDressing("medium", "financial-loop");
    const high = planDressing("high", "financial-loop");
    console.log(
      JSON.stringify({
        test: "tree-quality-presets",
        low: low.trees.length,
        medium: medium.trees.length,
        high: high.trees.length,
      }),
    );
    expect(low.trees.length).toBeGreaterThan(0);
    expect(high.trees.length).toBeGreaterThanOrEqual(low.trees.length);
    expect(medium.trees.length).toBeGreaterThanOrEqual(low.trees.length);
  });

  it("bounds tree height and rejects degenerate or oversized triangles", () => {
    const inspect = (geometry: THREE.BufferGeometry, label: string, maxEdge: number) => {
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      expect(box, `${label} bounds`).toBeTruthy();
      const height = box!.max.y - box!.min.y;
      expect(height, `${label} height`).toBeGreaterThanOrEqual(TREE_MIN_HEIGHT_M);
      expect(height, `${label} height`).toBeLessThanOrEqual(TREE_MAX_HEIGHT_M);
      const position = geometry.getAttribute("position");
      const index = geometry.getIndex();
      const count = index ? index.count : position.count;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      let degenerate = 0;
      let oversized = 0;
      for (let i = 0; i < count; i += 3) {
        const ia = index ? index.getX(i) : i;
        const ib = index ? index.getX(i + 1) : i + 1;
        const ic = index ? index.getX(i + 2) : i + 2;
        a.fromBufferAttribute(position, ia);
        b.fromBufferAttribute(position, ib);
        c.fromBufferAttribute(position, ic);
        const edge = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
        const area = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() * 0.5;
        if (!(area > 1e-6) || !Number.isFinite(area)) degenerate += 1;
        if (edge > maxEdge) oversized += 1;
      }
      expect(degenerate, `${label} degenerate triangles`).toBe(0);
      expect(oversized, `${label} oversized triangles`).toBe(0);
    };

    for (let species = 0; species < 4; species++) {
      inspect(broadleafTreeGeometry(species, "high"), `species ${species} high`, 6.5);
      inspect(broadleafTreeGeometry(species, "low"), `species ${species} low`, 6.5);
    }
    inspect(treeImpostorGeometry(), "impostor", 17);

    const trees = planDressing("high", "financial-loop").trees;
    expect(trees.length).toBeGreaterThan(200);
    for (const tree of trees) {
      const species = tree.variant % 4;
      for (const detail of ["high", "low"] as const) {
        const height = treeMeshHeight(species, detail) * tree.scale;
        expect(height, `tree ${tree.x.toFixed(1)},${tree.z.toFixed(1)} ${detail}`).toBeGreaterThanOrEqual(TREE_MIN_HEIGHT_M - 0.05);
        expect(height, `tree ${tree.x.toFixed(1)},${tree.z.toFixed(1)} ${detail}`).toBeLessThanOrEqual(TREE_MAX_HEIGHT_M + 0.05);
      }
      expect(inChaseCorridor(tree.x, tree.z), `tree in chase corridor ${tree.x.toFixed(1)},${tree.z.toFixed(1)}`).toBe(false);
    }
  });

  it("toggles vegetation off and on without throwing", () => {
    const ctx = makeCtx("high");
    const module = createModule(ctx);
    module.setCircuit("financial-loop");
    module.update(0.016, UPDATE_STATE);
    const before = module.stats();
    expect(() => {
      module.setEnabled("vegetation", false);
      module.update(0.016, UPDATE_STATE);
      module.setEnabled("vegetation", true);
      module.update(0.016, UPDATE_STATE);
      for (let i = 0; i < 6; i++) {
        module.setEnabled("vegetation", false);
        module.update(0.016, UPDATE_STATE);
        module.setEnabled("vegetation", true);
        module.update(0.016, UPDATE_STATE);
      }
    }).not.toThrow();
    const after = module.stats();
    expect(after.hash).toBe(before.hash);
    expect(after.instances).toBe(before.instances);
    expect(after.drawCalls).toBeLessThan(420);
    module.dispose();
  });
});
