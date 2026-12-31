import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { allViewpointsClear, viewpointLookBlocked } from "../../../src/fx/skyline/clearance";
import { HERO_SPECS, SKYLINE, VIEWPOINTS, coreBuildings, extraBuildings, heroWorld } from "../../../src/fx/skyline/data";
import { openRing } from "../../../src/fx/skyline/geom";
import { applyViewpoint, flyoverPose, viewpointById } from "../../../src/fx/skyline/viewpoints";
import type { Viewpoint } from "../../../src/fx/skyline/types";

const EXPECTED_IDS = [
  "harbour-panorama",
  "aerial-core-lake",
  "high-aerial-wide",
  "east-cluster",
  "full-silhouette",
  "cn-rogers",
  "rogers-dome",
  "supertall-construction",
  "financial-wall",
  "queens-park",
  "rom-crystal",
  "crane-steel",
  "balcony-diagrid",
  "waterfront-condos",
  "rooftop-detail",
] as const;

const HARBOUR_IDS = ["harbour-panorama", "cn-rogers", "full-silhouette"] as const;
const SOUTH_AERIAL_IDS = ["high-aerial-wide", "aerial-core-lake"] as const;
const FLYOVER_CYCLE_S = 9;
const SAMPLES_PER_SEGMENT = 8;
const MIN_FLYOVER_Y = 6;
const CLEAR_PAD_M = 8;
const LOOK_PROBE_M = 40;
const CELL = 80;

interface OccupancyBuilding {
  id: number;
  kind: string;
  height: number;
  minHeight: number;
  pts: number[];
}

interface OccupancyHit {
  id: number;
  kind: string;
  height: number;
  minHeight: number;
}

function finiteTriple(values: unknown): values is [number, number, number] {
  return Array.isArray(values)
    && values.length === 3
    && values.every((value) => typeof value === "number" && Number.isFinite(value));
}

function pointInRing(x: number, z: number, pts: number[]): boolean {
  const ring = openRing(pts);
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    const crosses = a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / ((b[1] - a[1]) || 1e-9) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function ringBounds(pts: number[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const ring = openRing(pts);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, maxX, minZ, maxZ };
}

function occupancyBuildings(): OccupancyBuilding[] {
  const list: OccupancyBuilding[] = [];
  for (const building of [...coreBuildings(), ...extraBuildings()]) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    list.push({
      id: building.id,
      kind: building.kind,
      height: building.height,
      minHeight: 0,
      pts: building.pts,
    });
  }
  for (const part of SKYLINE.parts ?? []) {
    if (part.kind === "bridge" || part.kind === "roof") continue;
    list.push({
      id: part.id,
      kind: part.kind,
      height: part.height,
      minHeight: typeof part.minHeight === "number" && Number.isFinite(part.minHeight) ? part.minHeight : 0,
      pts: part.pts,
    });
  }
  return list;
}

function buildIndex(buildings: OccupancyBuilding[]): Map<string, OccupancyBuilding[]> {
  const index = new Map<string, OccupancyBuilding[]>();
  for (const building of buildings) {
    const bounds = ringBounds(building.pts);
    if (!Number.isFinite(bounds.minX)) continue;
    const x0 = Math.floor(bounds.minX / CELL);
    const x1 = Math.floor(bounds.maxX / CELL);
    const z0 = Math.floor(bounds.minZ / CELL);
    const z1 = Math.floor(bounds.maxZ / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const key = `${ix},${iz}`;
        const bucket = index.get(key);
        if (bucket) bucket.push(building);
        else index.set(key, [building]);
      }
    }
  }
  return index;
}

function insideBuilding(x: number, y: number, z: number, index: Map<string, OccupancyBuilding[]>): OccupancyHit | null {
  const bucket = index.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
  if (!bucket) return null;
  let worst: OccupancyHit | null = null;
  for (const building of bucket) {
    if (y < building.minHeight || y > building.height) continue;
    if (!pointInRing(x, z, building.pts)) continue;
    const hit = { id: building.id, kind: building.kind, height: building.height, minHeight: building.minHeight };
    if (!worst || hit.height > worst.height) worst = hit;
  }
  return worst;
}

function projectLandmark(camera: THREE.PerspectiveCamera, x: number, y: number, z: number): THREE.Vector3 {
  camera.updateMatrixWorld();
  return new THREE.Vector3(x, y, z).project(camera);
}

function formatVec(x: number, y: number, z: number): string {
  return `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`;
}

describe("saved viewpoints", () => {
  it("keeps all 15 saved viewpoints with finite positions, targets, and fov", () => {
    expect(VIEWPOINTS.length, `VIEWPOINTS.length ${VIEWPOINTS.length}`).toBe(15);
    const ids = VIEWPOINTS.map((viewpoint) => viewpoint.id);
    expect(ids, `saved ids ${ids.join(", ")}`).toEqual([...EXPECTED_IDS]);
    const problems: string[] = [];
    for (const id of EXPECTED_IDS) {
      let viewpoint: Viewpoint;
      try {
        viewpoint = viewpointById(id);
      } catch (error) {
        problems.push(`${id} missing: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (!finiteTriple(viewpoint.position)) problems.push(`${id} position is not finite: ${JSON.stringify(viewpoint.position)}`);
      if (!finiteTriple(viewpoint.target)) problems.push(`${id} target is not finite: ${JSON.stringify(viewpoint.target)}`);
      if (typeof viewpoint.fov !== "number" || !Number.isFinite(viewpoint.fov)) {
        problems.push(`${id} fov is not finite: ${JSON.stringify(viewpoint.fov)}`);
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("keeps every saved viewpoint clear of building geometry with pad 8 and a 40 m look probe", () => {
    const blocked = allViewpointsClear(VIEWPOINTS, CLEAR_PAD_M);
    const blockedLooks = VIEWPOINTS
      .map((viewpoint) => ({ id: viewpoint.id, hit: viewpointLookBlocked(viewpoint, LOOK_PROBE_M) }))
      .filter((item) => item.hit);
    const messages = [
      ...blocked.map((item) => (
        `${item.id} intersects geometry pad ${CLEAR_PAD_M}: building ${item.hit.id} inside=${item.hit.inside} distance=${item.hit.distance.toFixed(2)} height=${item.hit.height}`
      )),
      ...blockedLooks.map((item) => (
        `${item.id} look probe ${LOOK_PROBE_M} m blocked: building ${item.hit!.id} inside=${item.hit!.inside} distance=${item.hit!.distance.toFixed(2)} height=${item.hit!.height}`
      )),
    ];
    expect(blocked, messages.join("\n") || "allViewpointsClear pad 8").toEqual([]);
    expect(blockedLooks.map((item) => item.id), messages.join("\n") || "viewpointLookBlocked 40 m").toEqual([]);
  });
});

describe("flyover path", () => {
  it("samples flyoverPose at least 8 times per segment and stays outside buildings and above 6 m", () => {
    expect(VIEWPOINTS.length).toBeGreaterThanOrEqual(15);
    const index = buildIndex(occupancyBuildings());
    const failures: string[] = [];
    let samples = 0;
    let minY = Infinity;
    for (let segment = 0; segment < VIEWPOINTS.length; segment++) {
      const from = VIEWPOINTS[segment]!;
      const to = VIEWPOINTS[(segment + 1) % VIEWPOINTS.length]!;
      for (let step = 0; step < SAMPLES_PER_SEGMENT; step++) {
        const local = step / SAMPLES_PER_SEGMENT;
        const time = segment * FLYOVER_CYCLE_S + local * FLYOVER_CYCLE_S;
        const pose = flyoverPose(time);
        samples += 1;
        const { x, y, z } = pose.position;
        minY = Math.min(minY, y);
        if (![x, y, z, pose.target.x, pose.target.y, pose.target.z, pose.fov].every((value) => Number.isFinite(value))) {
          failures.push(
            `segment ${segment} ${from.id}->${to.id} t=${time.toFixed(3)} non-finite pose pos=${formatVec(x, y, z)} fov=${pose.fov}`,
          );
          continue;
        }
        if (y < MIN_FLYOVER_Y) {
          failures.push(
            `segment ${segment} ${from.id}->${to.id} sample ${step}/${SAMPLES_PER_SEGMENT} t=${time.toFixed(3)} below ${MIN_FLYOVER_Y} m at ${formatVec(x, y, z)}`,
          );
        }
        const hit = insideBuilding(x, y, z, index);
        if (hit) {
          failures.push(
            `segment ${segment} ${from.id}->${to.id} sample ${step}/${SAMPLES_PER_SEGMENT} t=${time.toFixed(3)} inside building ${hit.id} kind=${hit.kind} height=${hit.height} minHeight=${hit.minHeight} at ${formatVec(x, y, z)}`,
          );
        }
      }
    }
    expect(samples, `sampled ${samples} flyover poses`).toBeGreaterThanOrEqual(VIEWPOINTS.length * SAMPLES_PER_SEGMENT);
    expect(
      failures,
      `flyover minY=${minY.toFixed(2)} samples=${samples} intersecting or low samples:\n${failures.join("\n")}`,
    ).toEqual([]);
  });
});

describe("harbour and aerial orientation", () => {
  it("keeps Rogers Centre left of the CN Tower on harbour views after applyViewpoint", () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 12000);
    const cn = heroWorld(HERO_SPECS.find((item) => item.id === "cn-tower")!);
    const rogers = heroWorld(HERO_SPECS.find((item) => item.id === "rogers-centre")!);
    const failures: string[] = [];
    for (const id of HARBOUR_IDS) {
      const viewpoint = viewpointById(id);
      applyViewpoint(camera, viewpoint);
      const cnNdc = projectLandmark(camera, cn.x, 200, cn.z);
      const rogersNdc = projectLandmark(camera, rogers.x, 40, rogers.z);
      if (!(rogersNdc.x < cnNdc.x)) {
        failures.push(
          `${id} Rogers NDC x ${rogersNdc.x.toFixed(4)} is not left of CN NDC x ${cnNdc.x.toFixed(4)} after applyViewpoint`,
        );
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });

  it("keeps Rogers Centre right of the CN Tower on a south-looking aerial after applyViewpoint", () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 12000);
    const cn = heroWorld(HERO_SPECS.find((item) => item.id === "cn-tower")!);
    const rogers = heroWorld(HERO_SPECS.find((item) => item.id === "rogers-centre")!);
    const failures: string[] = [];
    for (const id of SOUTH_AERIAL_IDS) {
      const viewpoint = viewpointById(id);
      if (!(viewpoint.target[2] < viewpoint.position[2])) {
        failures.push(`${id} is not south-looking: position z ${viewpoint.position[2]} target z ${viewpoint.target[2]}`);
        continue;
      }
      applyViewpoint(camera, viewpoint);
      const cnNdc = projectLandmark(camera, cn.x, 200, cn.z);
      const rogersNdc = projectLandmark(camera, rogers.x, 40, rogers.z);
      if (!(rogersNdc.x > cnNdc.x)) {
        failures.push(
          `${id} Rogers NDC x ${rogersNdc.x.toFixed(4)} is not right of CN NDC x ${cnNdc.x.toFixed(4)} after applyViewpoint`,
        );
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
