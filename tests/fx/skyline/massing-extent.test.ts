import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { CITY_BOUNDS } from "../../../src/world/cityWorld";
import {
  HERO_SPECS,
  SKYLINE,
  coreBuildings,
  extraBuildings,
  heroWorld,
} from "../../../src/fx/skyline/data";
import { countTriangles, openRing, ringCentroid } from "../../../src/fx/skyline/geom";
import { buildMassing } from "../../../src/fx/skyline/massing";
import { applyViewpoint, viewpointById } from "../../../src/fx/skyline/viewpoints";

const CELL_M = 80;
const WATERFRONT_VIEWS = ["harbour-panorama", "cn-rogers", "full-silhouette"] as const;
const SKYLINE_MIN_HEIGHT = 24;
const SILHOUETTE_OCCUPANCY_MIN = 0.92;
const SILHOUETTE_MAX_GAP_FRAC = 0.045;
const DISTRICT_EMPTY_MAX = 0.5;
const STACK_HEIGHT_M = 4;
const OVERLAP_INSET_M = 1.5;
const OVERLAP_SAMPLE_TARGET = 5000;
const YONGE_BLOOR = { x: -410, z: 2850, radius: 500 };
const SURROUND_M = 4000;
const NORTHERN_MEDIAN_STUCK_LO = 12;
const NORTHERN_MEDIAN_STUCK_HI = 23;
const COST_TRIANGLE_MAX = 1_800_000;
const COST_MESH_MAX = 160;
const COST_MS_MAX = 12_000;

interface Footprint {
  id: number;
  kind: string;
  height: number;
  pts: number[];
  name?: string;
  ring: Array<[number, number]>;
  cx: number;
  cz: number;
}

function areaCentroid(ring: Array<[number, number]>): { x: number; z: number } {
  let area = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const cross = a[0] * b[1] - b[0] * a[1];
    area += cross;
    cx += (a[0] + b[0]) * cross;
    cz += (a[1] + b[1]) * cross;
  }
  if (Math.abs(area) < 1e-6) return ringCentroid(ring);
  return { x: cx / (3 * area), z: cz / (3 * area) };
}

function pointInRing(x: number, z: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    const crosses = a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / ((b[1] - a[1]) || 1e-9) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function distToRing(x: number, z: number, ring: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}

function lakePolygon(): Array<[number, number]> {
  const shore = openRing(CITY.water.shoreline);
  if (shore.length < 2) return [];
  const east = shore[shore.length - 1]!;
  const west = shore[0]!;
  return [...shore, [east[0], CITY_BOUNDS.minZ], [west[0], CITY_BOUNDS.minZ]];
}

const LAKE = lakePolygon();

function inLakeOntario(x: number, z: number): boolean {
  if (LAKE.length < 3) return false;
  if (x < CITY_BOUNDS.minX - 40 || x > CITY_BOUNDS.maxX + 40) return z < -980;
  return pointInRing(x, z, LAKE);
}

function toFootprint(building: { id: number; kind: string; height: number; pts: number[]; name?: string }): Footprint | null {
  if (building.kind === "bridge" || building.kind === "roof") return null;
  const ring = openRing(building.pts);
  if (ring.length < 3) return null;
  const center = areaCentroid(ring);
  const item: Footprint = {
    id: building.id,
    kind: building.kind,
    height: building.height,
    pts: building.pts,
    ring,
    cx: center.x,
    cz: center.z,
  };
  if (building.name) item.name = building.name;
  return item;
}

function massingFootprints(): Footprint[] {
  const list: Footprint[] = [];
  for (const building of coreBuildings()) {
    const item = toFootprint(building);
    if (item) list.push(item);
  }
  for (const building of extraBuildings()) {
    const item = toFootprint(building);
    if (item) list.push(item);
  }
  for (const part of SKYLINE.parts ?? []) {
    const item = toFootprint(part);
    if (item) list.push(item);
  }
  return list;
}

function parentFootprints(): Footprint[] {
  const list: Footprint[] = [];
  for (const building of coreBuildings()) {
    const item = toFootprint(building);
    if (item) list.push(item);
  }
  for (const building of extraBuildings()) {
    const item = toFootprint(building);
    if (item) list.push(item);
  }
  return list;
}

function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function similarHeight(a: number, b: number): boolean {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  if (hi <= 0) return false;
  return hi - lo <= 20 || lo / hi >= 0.75;
}

function cameraFor(id: string): THREE.PerspectiveCamera {
  const viewpoint = viewpointById(id);
  const camera = new THREE.PerspectiveCamera(viewpoint.fov, 16 / 9, 0.5, 12000);
  applyViewpoint(camera, viewpoint);
  camera.updateMatrixWorld(true);
  return camera;
}

function viewZ(camera: THREE.PerspectiveCamera, x: number, y: number, z: number): number {
  return new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse).z;
}

function markProjectedWall(
  camera: THREE.PerspectiveCamera,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  height: number,
  occupied: Uint8Array,
  maxHeight: Float32Array,
): void {
  if (viewZ(camera, ax, 0, az) >= -0.5 || viewZ(camera, bx, 0, bz) >= -0.5) return;
  const pa = new THREE.Vector3(ax, height, az).project(camera);
  const pb = new THREE.Vector3(bx, height, bz).project(camera);
  if (!Number.isFinite(pa.x) || !Number.isFinite(pb.x)) return;
  if ((pa.z < -1 || pa.z > 1) && (pb.z < -1 || pb.z > 1)) return;
  let x0 = Math.min(pa.x, pb.x);
  let x1 = Math.max(pa.x, pb.x);
  if (x1 < -1 || x0 > 1) return;
  x0 = Math.max(-1, x0);
  x1 = Math.min(1, x1);
  const bins = occupied.length;
  const i0 = Math.max(0, Math.floor(((x0 + 1) / 2) * bins));
  const i1 = Math.min(bins - 1, Math.floor(((x1 + 1) / 2) * bins));
  for (let i = i0; i <= i1; i++) {
    occupied[i] = 1;
    if (height > maxHeight[i]!) maxHeight[i] = height;
  }
}

function rasterFootprint(
  camera: THREE.PerspectiveCamera,
  ring: Array<[number, number]>,
  height: number,
  occupied: Uint8Array,
  maxHeight: Float32Array,
): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    markProjectedWall(camera, a[0], a[1], b[0], b[1], height, occupied, maxHeight);
  }
}

function heroRing(spec: (typeof HERO_SPECS)[number]): Array<[number, number]> {
  const world = heroWorld(spec);
  const hw = spec.width * 0.5;
  const hd = spec.depth * 0.5;
  return [
    [world.x - hw, world.z - hd],
    [world.x + hw, world.z - hd],
    [world.x + hw, world.z + hd],
    [world.x - hw, world.z + hd],
  ];
}

interface SpanStats {
  span0: number;
  span1: number;
  span: number;
  occupied: number;
  occupancy: number;
  maxGap: number;
  maxGapFrac: number;
  medianHeight: number;
  skylineOccupied: number;
  skylineOccupancy: number;
  skylineMaxGap: number;
  skylineMaxGapFrac: number;
}

function measureSilhouette(viewId: string, footprints: Footprint[], bins = 320): SpanStats {
  const camera = cameraFor(viewId);
  const occupied = new Uint8Array(bins);
  const downtown = new Uint8Array(bins);
  const maxHeight = new Float32Array(bins);
  const scratch = new Float32Array(bins);

  for (const building of footprints) {
    rasterFootprint(camera, building.ring, building.height, occupied, maxHeight);
    const downtownBuilding =
      Math.abs(building.cx) < 1600 && building.cz > -1000 && building.cz < 1800 && building.height >= 16;
    if (downtownBuilding) rasterFootprint(camera, building.ring, building.height, downtown, scratch);
  }
  for (const spec of HERO_SPECS) {
    const ring = heroRing(spec);
    rasterFootprint(camera, ring, spec.height, occupied, maxHeight);
    rasterFootprint(camera, ring, spec.height, downtown, scratch);
  }

  const downtownIdx: number[] = [];
  for (let i = 0; i < bins; i++) if (downtown[i]) downtownIdx.push(i);
  const span0 = downtownIdx[0] ?? 0;
  const span1 = downtownIdx[downtownIdx.length - 1] ?? bins - 1;
  const span = span1 - span0 + 1;

  const skyline = new Uint8Array(bins);
  const heights: number[] = [];
  for (let i = span0; i <= span1; i++) {
    heights.push(maxHeight[i]!);
    if (maxHeight[i]! >= SKYLINE_MIN_HEIGHT) skyline[i] = 1;
  }

  const measure = (mask: Uint8Array) => {
    let occ = 0;
    let gap = 0;
    let maxGap = 0;
    for (let i = span0; i <= span1; i++) {
      if (mask[i]) {
        occ += 1;
        if (gap > maxGap) maxGap = gap;
        gap = 0;
      } else {
        gap += 1;
      }
    }
    if (gap > maxGap) maxGap = gap;
    return { occ, maxGap, occupancy: occ / span, maxGapFrac: maxGap / span };
  };

  const any = measure(occupied);
  const sky = measure(skyline);
  return {
    span0,
    span1,
    span,
    occupied: any.occ,
    occupancy: any.occupancy,
    maxGap: any.maxGap,
    maxGapFrac: any.maxGapFrac,
    medianHeight: median(heights),
    skylineOccupied: sky.occ,
    skylineOccupancy: sky.occupancy,
    skylineMaxGap: sky.maxGap,
    skylineMaxGapFrac: sky.maxGapFrac,
  };
}

function districtCoverage(
  footprints: Footprint[],
  x0: number,
  x1: number,
  z0: number,
  z1: number,
): { land: number; empty: number; water: number; emptyFrac: number; emptySamples: Array<[number, number]> } {
  const occupied = new Set<string>();
  for (const building of footprints) {
    occupied.add(`${Math.floor(building.cx / CELL_M)},${Math.floor(building.cz / CELL_M)}`);
    for (const [x, z] of building.ring) occupied.add(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`);
  }
  let land = 0;
  let empty = 0;
  let water = 0;
  const emptySamples: Array<[number, number]> = [];
  for (let x = x0; x < x1; x += CELL_M) {
    for (let z = z0; z < z1; z += CELL_M) {
      const cx = x + CELL_M * 0.5;
      const cz = z + CELL_M * 0.5;
      if (inLakeOntario(cx, cz)) {
        water += 1;
        continue;
      }
      land += 1;
      const key = `${Math.floor(cx / CELL_M)},${Math.floor(cz / CELL_M)}`;
      if (!occupied.has(key)) {
        empty += 1;
        if (emptySamples.length < 16) emptySamples.push([Math.round(cx), Math.round(cz)]);
      }
    }
  }
  return { land, empty, water, emptyFrac: land === 0 ? 1 : empty / land, emptySamples };
}

describe("skyline massing extent", () => {
  const footprints = massingFootprints();
  const parents = parentFootprints();

  it("covers the downtown silhouette from harbour-panorama, cn-rogers, and full-silhouette", () => {
    const reports = WATERFRONT_VIEWS.map((id) => ({ id, ...measureSilhouette(id, footprints) }));
    for (const report of reports) {
      console.log(
        `[silhouette] ${report.id} span=${report.span} occupancy=${report.occupancy.toFixed(3)} maxGap=${report.maxGap} (${report.maxGapFrac.toFixed(3)}) skyline24=${report.skylineOccupancy.toFixed(3)} skyGap=${report.skylineMaxGap} (${report.skylineMaxGapFrac.toFixed(3)}) medianH=${report.medianHeight}`,
      );
    }
    const camera = cameraFor("cn-rogers");
    expect(camera.projectionMatrix.elements[0]).toBeLessThan(0);
    for (const report of reports) {
      expect(report.span, `${report.id} downtown span bins`).toBeGreaterThan(80);
      expect(
        report.occupancy,
        `${report.id} occupancy ${report.occupancy.toFixed(3)} maxGap ${report.maxGap} bins (${report.maxGapFrac.toFixed(3)} of span)`,
      ).toBeGreaterThanOrEqual(SILHOUETTE_OCCUPANCY_MIN);
      expect(
        report.maxGapFrac,
        `${report.id} largest gap ${report.maxGap} bins = ${report.maxGapFrac.toFixed(3)} of downtown span`,
      ).toBeLessThanOrEqual(SILHOUETTE_MAX_GAP_FRAC);
      expect(
        report.skylineOccupancy,
        `${report.id} skyline>=${SKYLINE_MIN_HEIGHT}m occupancy ${report.skylineOccupancy.toFixed(3)} maxGap ${report.skylineMaxGap} (${report.skylineMaxGapFrac.toFixed(3)}) medianH ${report.medianHeight}`,
      ).toBeGreaterThanOrEqual(SILHOUETTE_OCCUPANCY_MIN);
      expect(
        report.skylineMaxGapFrac,
        `${report.id} skyline>=${SKYLINE_MIN_HEIGHT}m largest gap ${report.skylineMaxGap} bins = ${report.skylineMaxGapFrac.toFixed(3)}`,
      ).toBeLessThanOrEqual(SILHOUETTE_MAX_GAP_FRAC);
    }
  });

  it("does not leave harbour or financial land as mostly empty 80 m cells", () => {
    const harbour = districtCoverage(footprints, -1100, 1100, -980, -420);
    const financial = districtCoverage(footprints, -820, 820, -260, 820);
    console.log(
      `[gaps] harbour land=${harbour.land} empty=${harbour.empty} water=${harbour.water} emptyFrac=${harbour.emptyFrac.toFixed(3)} samples=${JSON.stringify(harbour.emptySamples)}`,
    );
    console.log(
      `[gaps] financial land=${financial.land} empty=${financial.empty} water=${financial.water} emptyFrac=${financial.emptyFrac.toFixed(3)} samples=${JSON.stringify(financial.emptySamples)}`,
    );
    expect(harbour.land, "harbour land cells").toBeGreaterThan(20);
    expect(financial.land, "financial land cells").toBeGreaterThan(40);
    expect(
      harbour.emptyFrac,
      `harbour empty ${harbour.empty}/${harbour.land} = ${harbour.emptyFrac.toFixed(3)} waterSkipped=${harbour.water} samples=${JSON.stringify(harbour.emptySamples)}`,
    ).toBeLessThan(DISTRICT_EMPTY_MAX);
    expect(
      financial.emptyFrac,
      `financial empty ${financial.empty}/${financial.land} = ${financial.emptyFrac.toFixed(3)} samples=${JSON.stringify(financial.emptySamples)}`,
    ).toBeLessThan(DISTRICT_EMPTY_MAX);
  });

  it("has no repeated ids between city core buildings and skyline.json buildings", () => {
    const coreIds = new Set(CITY.buildings.map((building) => building.id));
    const repeated = SKYLINE.buildings.filter((building) => coreIds.has(building.id)).map((building) => building.id);
    console.log(`[duplicates] core=${CITY.buildings.length} skyline=${SKYLINE.buildings.length} repeatedIds=${repeated.length}`);
    expect(repeated, `repeated building ids: ${repeated.slice(0, 24).join(",")}`).toEqual([]);
  });

  it("does not extrude parent buildings to nearly the same height as a part inside them", () => {
    const parts = (SKYLINE.parts ?? [])
      .map((part) => toFootprint(part))
      .filter((part): part is Footprint => part !== null);
    const buckets = new Map<string, Footprint[]>();
    for (const part of parts) {
      const key = `${Math.floor(part.cx / CELL_M)},${Math.floor(part.cz / CELL_M)}`;
      const list = buckets.get(key) ?? [];
      list.push(part);
      buckets.set(key, list);
    }
    const stackedParents = new Set<number>();
    const samples: Array<{ parent: number; part: number; parentH: number; partH: number }> = [];
    let pairs = 0;
    for (const parent of parents) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of parent.ring) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      for (let ix = Math.floor(minX / CELL_M); ix <= Math.floor(maxX / CELL_M); ix++) {
        for (let iz = Math.floor(minZ / CELL_M); iz <= Math.floor(maxZ / CELL_M); iz++) {
          const bucket = buckets.get(`${ix},${iz}`);
          if (!bucket) continue;
          for (const part of bucket) {
            if (part.id === parent.id) continue;
            if (!pointInRing(part.cx, part.cz, parent.ring)) continue;
            if (part.height < 8) continue;
            if (parent.height + STACK_HEIGHT_M < part.height) continue;
            if (Math.abs(parent.height - part.height) > STACK_HEIGHT_M) continue;
            pairs += 1;
            stackedParents.add(parent.id);
            if (samples.length < 12) {
              samples.push({ parent: parent.id, part: part.id, parentH: parent.height, partH: part.height });
            }
          }
        }
      }
    }
    console.log(`[duplicates] stackedPairs=${pairs} stackedParents=${stackedParents.size} samples=${JSON.stringify(samples)}`);
    expect(
      stackedParents.size,
      `stacked parent/part duplicates within ${STACK_HEIGHT_M} m: parents=${stackedParents.size} pairs=${pairs} samples=${JSON.stringify(samples)}`,
    ).toBe(0);
  });

  it("does not place unrelated building centroids inside another similar-height footprint", () => {
    const buckets = new Map<string, Footprint[]>();
    for (const building of parents) {
      const key = `${Math.floor(building.cx / CELL_M)},${Math.floor(building.cz / CELL_M)}`;
      const list = buckets.get(key) ?? [];
      list.push(building);
      buckets.set(key, list);
    }
    const step = Math.max(1, Math.floor(parents.length / OVERLAP_SAMPLE_TARGET));
    let sampled = 0;
    let hits = 0;
    const samples: Array<{ a: number; b: number; ah: number; bh: number; x: number; z: number }> = [];
    for (let i = 0; i < parents.length; i += step) {
      const a = parents[i]!;
      sampled += 1;
      const ix = Math.floor(a.cx / CELL_M);
      const iz = Math.floor(a.cz / CELL_M);
      let found = false;
      for (let dx = -1; dx <= 1 && !found; dx++) {
        for (let dz = -1; dz <= 1 && !found; dz++) {
          const bucket = buckets.get(`${ix + dx},${iz + dz}`);
          if (!bucket) continue;
          for (const b of bucket) {
            if (b.id === a.id) continue;
            if (!similarHeight(a.height, b.height)) continue;
            if (!pointInRing(a.cx, a.cz, b.ring)) continue;
            if (distToRing(a.cx, a.cz, b.ring) < OVERLAP_INSET_M) continue;
            found = true;
            if (samples.length < 12) {
              samples.push({
                a: a.id,
                b: b.id,
                ah: a.height,
                bh: b.height,
                x: Math.round(a.cx * 10) / 10,
                z: Math.round(a.cz * 10) / 10,
              });
            }
            break;
          }
        }
      }
      if (found) hits += 1;
    }
    const frac = sampled === 0 ? 0 : hits / sampled;
    console.log(`[overlaps] sampled=${sampled} hits=${hits} frac=${frac.toFixed(4)} samples=${JSON.stringify(samples)}`);
    expect(
      hits,
      `unrelated similar-height centroid overlaps: ${hits}/${sampled} = ${frac.toFixed(4)} samples=${JSON.stringify(samples)}`,
    ).toBeLessThan(6);
  });

  it("places buildings in the Yonge and Bloor cluster and beyond 4 km, with northern towers", () => {
    const extra = extraBuildings();
    const yongeBloor = extra.filter((building) => Math.hypot(building.pts[0]! - YONGE_BLOOR.x, building.pts[1]! - YONGE_BLOOR.z) < YONGE_BLOOR.radius);
    const surround = extra.filter((building) => {
      const ring = openRing(building.pts);
      if (ring.length < 3) return false;
      const center = ringCentroid(ring);
      return Math.hypot(center.x, center.z) > SURROUND_M;
    });
    const northern = extra.filter((building) => {
      const ring = openRing(building.pts);
      if (ring.length < 3) return false;
      const center = ringCentroid(ring);
      return center.z > 1800 && Math.abs(center.x) < 1800;
    });
    const ybHeights = yongeBloor.map((building) => building.height);
    const northHeights = northern.map((building) => building.height);
    const ybMedian = median(ybHeights);
    const northMedian = median(northHeights);
    const ybTowers = yongeBloor.filter((building) => building.height >= 40).length;
    const northTowers = northern.filter((building) => building.height >= 40).length;
    const ybMax = ybHeights.length ? Math.max(...ybHeights) : 0;
    const northMax = northHeights.length ? Math.max(...northHeights) : 0;
    console.log(
      `[extent] yongeBloor=${yongeBloor.length} median=${ybMedian} ge40=${ybTowers} max=${ybMax} surround4km=${surround.length} northern=${northern.length} northMedian=${northMedian} northGe40=${northTowers} northMax=${northMax}`,
    );
    expect(yongeBloor.length, `Yonge and Bloor buildings ${yongeBloor.length}`).toBeGreaterThan(80);
    expect(surround.length, `surround buildings beyond ${SURROUND_M} m: ${surround.length}`).toBeGreaterThan(1500);
    const dataSupportsTowers = ybTowers >= 20 || ybMax >= 80 || northTowers >= 20 || northMax >= 80;
    expect(dataSupportsTowers, `tower support ybGe40=${ybTowers} ybMax=${ybMax} northGe40=${northTowers} northMax=${northMax}`).toBe(true);
    const ybStuck = ybMedian >= NORTHERN_MEDIAN_STUCK_LO && ybMedian <= NORTHERN_MEDIAN_STUCK_HI;
    const northStuck = northMedian >= NORTHERN_MEDIAN_STUCK_LO && northMedian <= NORTHERN_MEDIAN_STUCK_HI;
    expect(
      ybStuck,
      `Yonge and Bloor median height ${ybMedian} is stuck in ${NORTHERN_MEDIAN_STUCK_LO}-${NORTHERN_MEDIAN_STUCK_HI} m despite towers ge40=${ybTowers} max=${ybMax}`,
    ).toBe(false);
    expect(
      northStuck,
      `northern cluster median height ${northMedian} is stuck in ${NORTHERN_MEDIAN_STUCK_LO}-${NORTHERN_MEDIAN_STUCK_HI} m despite towers ge40=${northTowers} max=${northMax}`,
    ).toBe(false);
  });

  it("builds medium massing with core inside a laptop triangle, mesh, and time budget", () => {
    const started = performance.now();
    const massing = buildMassing("medium", true);
    const elapsed = performance.now() - started;
    const stats = countTriangles(massing.group);
    console.log(
      `[cost] buildMassing(medium,true) triangles=${stats.triangles} meshes=${stats.meshes} buildings=${massing.stats.buildings} nearDetail=${massing.stats.nearDetail} elapsedMs=${elapsed.toFixed(1)}`,
    );
    massing.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
    });
    expect(stats.triangles, `triangles ${stats.triangles}`).toBeGreaterThan(100000);
    expect(stats.triangles, `triangles ${stats.triangles}`).toBeLessThan(COST_TRIANGLE_MAX);
    expect(stats.meshes, `meshes ${stats.meshes}`).toBeLessThan(COST_MESH_MAX);
    expect(elapsed, `build time ${elapsed.toFixed(1)} ms`).toBeLessThan(COST_MS_MAX);
    expect(Number.isFinite(stats.triangles) && Number.isFinite(stats.meshes)).toBe(true);
  });
});
