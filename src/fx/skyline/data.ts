import { CITY, projectLatLon, type CityBuilding } from "../../world/cityData";
import skylineJson from "../../../data/toronto/skyline.json";
import viewpointsJson from "../../../data/toronto/viewpoints.json";
import massingJson from "../../../data/toronto/massing-heights.json";
import { openRing, ringArea, ringCentroid } from "./geom";
import { inOpenWater, onIsland } from "./islandData";
import type { FacadeKind, SkylineBuilding, SkylineData, Viewpoint } from "./types";

export const SKYLINE = skylineJson as SkylineData;
export const VIEWPOINTS = viewpointsJson as Viewpoint[];

const MASSING = massingJson as {
  heights: Record<string, number>;
  buildings: SkylineBuilding[];
};

export interface HeroSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
  height: number;
  style: string;
  color: number;
  width: number;
  depth: number;
  osmId?: number;
}

export const HERO_SPECS: HeroSpec[] = [
  { id: "cn-tower", name: "CN Tower", lat: 43.642566, lon: -79.387057, height: 553.3, style: "cn-tower", color: 0xd5dbe1, width: 18, depth: 18, osmId: 32742038 },
  { id: "rogers-centre", name: "Rogers Centre", lat: 43.6414, lon: -79.3894, height: 86, style: "rogers", color: 0xdde4ea, width: 160, depth: 140, osmId: 7969701 },
  { id: "first-canadian", name: "First Canadian Place", lat: 43.648766, lon: -79.381692, height: 298.1, style: "slab-crown", color: 0xe8e4dc, width: 52, depth: 36, osmId: 27767627 },
  { id: "scotia-plaza", name: "Scotia Plaza", lat: 43.64905, lon: -79.3793, height: 274.9, style: "step-crown", color: 0x7a3030, width: 48, depth: 40, osmId: 366234303 },
  { id: "commerce-west", name: "Commerce Court West", lat: 43.648178, lon: -79.379529, height: 239, style: "steel-slab", color: 0xcfd6d4, width: 46, depth: 34, osmId: 27767628 },
  { id: "td-bank", name: "Toronto Dominion Bank Tower", lat: 43.647528, lon: -79.381071, height: 222.9, style: "mies", color: 0x1c2428, width: 44, depth: 32, osmId: 141693728 },
  { id: "td-north", name: "TD North Tower", lat: 43.647899, lon: -79.381998, height: 182.9, style: "mies", color: 0x1a2226, width: 40, depth: 30, osmId: 141693739 },
  { id: "td-west", name: "TD West Tower", lat: 43.647134, lon: -79.382685, height: 128, style: "mies", color: 0x1b2327, width: 38, depth: 28, osmId: 27767634 },
  { id: "royal-bank-plaza", name: "Royal Bank Plaza", lat: 43.646358, lon: -79.379771, height: 180, style: "gold", color: 0xc6a15a, width: 42, depth: 36, osmId: 27767625 },
  { id: "td-terrace", name: "TD Terrace", lat: 43.645347, lon: -79.384615, height: 240, style: "glass-condo", color: 0x6f93a8, width: 38, depth: 32, osmId: 686163960 },
  { id: "st-regis", name: "The St. Regis", lat: 43.649768, lon: -79.380322, height: 276.9, style: "slender", color: 0x8aa0ae, width: 32, depth: 28, osmId: 25108216 },
  { id: "shangri-la", name: "Shangri-La", lat: 43.649162, lon: -79.386294, height: 214, style: "glass-condo", color: 0x7f9aab, width: 36, depth: 30, osmId: 25491342 },
  { id: "aura", name: "Aura", lat: 43.659346, lon: -79.382817, height: 272, style: "glass-condo", color: 0x8eacbe, width: 42, depth: 28, osmId: 261802899 },
  { id: "l-tower", name: "L Tower", lat: 43.646234, lon: -79.37631, height: 205, style: "curved", color: 0x9bb4c2, width: 34, depth: 26, osmId: 238264282 },
  { id: "massey", name: "Massey Tower", lat: 43.653416, lon: -79.379217, height: 208, style: "slender", color: 0x6d8796, width: 28, depth: 24, osmId: 104934501 },
  { id: "ey-tower", name: "EY Tower", lat: 43.650006, lon: -79.382617, height: 188, style: "diagrid", color: 0x4d6d7c, width: 40, depth: 34, osmId: 367347131 },
  { id: "cibc-square", name: "CIBC Square", lat: 43.64455, lon: -79.37855, height: 241, style: "diagrid", color: 0x3f5d6c, width: 46, depth: 38 },
  { id: "ten-york", name: "Ten York", lat: 43.641104, lon: -79.381496, height: 224, style: "curved", color: 0xa9c0cc, width: 36, depth: 28, osmId: 301418954 },
  { id: "bay-adelaide-west", name: "Bay Adelaide Centre West Tower", lat: 43.650326, lon: -79.380489, height: 218, style: "glass-office", color: 0x5d7f90, width: 44, depth: 34, osmId: 25108215 },
  { id: "one-bloor-west", name: "One Bloor West", lat: 43.669873, lon: -79.386998, height: 306, style: "construction", color: 0x8b9096, width: 40, depth: 34, osmId: 1384489351 },
  { id: "skytower", name: "SkyTower at Pinnacle One Yonge", lat: 43.64364, lon: -79.37412, height: 312, style: "construction", color: 0x7f868c, width: 38, depth: 32, osmId: 990612883 },
  { id: "queens-park", name: "Ontario Legislative Building", lat: 43.662632, lon: -79.391693, height: 56, style: "legislative", color: 0xc4a48a, width: 92, depth: 48, osmId: 15089986 },
  { id: "rom", name: "Royal Ontario Museum", lat: 43.667718, lon: -79.394724, height: 36, style: "rom", color: 0xd9dde2, width: 70, depth: 54, osmId: 4942687 },
  { id: "royal-york", name: "Fairmont Royal York", lat: 43.645907, lon: -79.381512, height: 124, style: "masonry-hotel", color: 0xcbb89a, width: 70, depth: 36, osmId: 31728160 },
];

export function heroWorld(spec: HeroSpec): { x: number; z: number } {
  return projectLatLon(spec.lat, spec.lon);
}

export function facadeKindFor(building: { id: number; kind: string; height: number; name?: string }): FacadeKind {
  const name = (building.name ?? "").toLowerCase();
  if (name.includes("td ") || name.includes("toronto dominion") || name.includes("scotia")) return "glass";
  if (building.height >= 70 || building.kind === "office" || building.kind === "hotel") return "glass";
  if (["apartments", "residential"].includes(building.kind) || building.height >= 36) return "condo";
  if (["civic", "government", "university", "church", "cathedral", "train_station", "public"].includes(building.kind)) return "masonry";
  if (["house", "detached", "semidetached_house", "terrace"].includes(building.kind)) return "brick";
  if (building.kind === "construction") return "concrete";
  return building.id % 3 === 0 ? "brick" : "concrete";
}

export function floorHeight(kind: FacadeKind): number {
  if (kind === "glass") return 3.7;
  if (kind === "condo") return 3.05;
  if (kind === "brick") return 3.2;
  return 3.4;
}

const LOW_KINDS = new Set([
  "house",
  "detached",
  "semidetached_house",
  "terrace",
  "garage",
  "garages",
  "shed",
  "hut",
  "carport",
  "parking",
  "school",
  "church",
  "cathedral",
  "chapel",
  "roof",
  "service",
  "outbuilding",
]);

const DEFAULT_KIND_HEIGHT: Record<string, number> = {
  apartments: 18,
  residential: 18,
  office: 36,
  commercial: 36,
  hotel: 36,
  train_station: 24,
  stadium: 24,
  civic: 24,
  government: 24,
};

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

const PART_CELL = 80;
let partHeightCache: Map<string, Array<{ id: number; x: number; z: number; height: number; minHeight: number }>> | null = null;

function partBuckets(): Map<string, Array<{ id: number; x: number; z: number; height: number; minHeight: number }>> {
  if (partHeightCache) return partHeightCache;
  partHeightCache = new Map();
  for (const part of SKYLINE.parts ?? []) {
    const ring = openRing(part.pts);
    if (ring.length < 3) continue;
    const center = ringCentroid(ring);
    const key = `${Math.floor(center.x / PART_CELL)},${Math.floor(center.z / PART_CELL)}`;
    const bucket = partHeightCache.get(key);
    const item = { id: part.id, x: center.x, z: center.z, height: part.height, minHeight: part.minHeight ?? 0 };
    if (bucket) bucket.push(item);
    else partHeightCache.set(key, [item]);
  }
  return partHeightCache;
}

function partsInside(pts: number[], skipId?: number): { maxHeight: number; minHeight: number; count: number } {
  const ring = openRing(pts);
  if (ring.length < 3) return { maxHeight: 0, minHeight: 0, count: 0 };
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
  const buckets = partBuckets();
  let maxHeight = 0;
  let minHeight = Infinity;
  let count = 0;
  const x0 = Math.floor(minX / PART_CELL);
  const x1 = Math.floor(maxX / PART_CELL);
  const z0 = Math.floor(minZ / PART_CELL);
  const z1 = Math.floor(maxZ / PART_CELL);
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      const bucket = buckets.get(`${ix},${iz}`);
      if (!bucket) continue;
      for (const part of bucket) {
        if (skipId !== undefined && part.id === skipId) continue;
        if (!pointInRing(part.x, part.z, ring)) continue;
        count += 1;
        if (part.height > maxHeight) maxHeight = part.height;
        if (part.minHeight < minHeight) minHeight = part.minHeight;
      }
    }
  }
  return { maxHeight, minHeight: Number.isFinite(minHeight) ? minHeight : 0, count };
}

function isDefaultHeight(building: { kind: string; height: number }): boolean {
  if (building.height <= 14.5) return true;
  const fallback = DEFAULT_KIND_HEIGHT[building.kind];
  return fallback !== undefined && Math.abs(building.height - fallback) < 0.05;
}

function downtownEstimate(building: { id: number; kind: string; height: number; pts: number[] }): number | null {
  if (LOW_KINDS.has(building.kind) || !isDefaultHeight(building)) return null;
  const ring = openRing(building.pts);
  if (ring.length < 3) return null;
  const center = ringCentroid(ring);
  const downtown = Math.abs(center.x) < 1900 && center.z > -1050 && center.z < 2400;
  if (!downtown) return null;
  const area = Math.abs(ringArea(ring));
  if (area < 140) return null;
  const financial = Math.abs(center.x) < 900 && center.z > -280 && center.z < 900;
  const harbour = center.x >= -1200 && center.x <= 1200 && center.z >= -1000 && center.z <= -350;
  const jitter = building.id % 7;
  if (financial) {
    const height = 78 + Math.min(108, area / 16) + jitter * 5.4;
    return Math.round(Math.min(198, height) * 10) / 10;
  }
  if (harbour) {
    const height = 72 + Math.min(96, area / 18) + jitter * 4.8;
    return Math.round(Math.min(178, height) * 10) / 10;
  }
  let height = 32 + Math.min(72, area / 24) + jitter * 3.1;
  if (building.kind === "apartments" || building.kind === "office" || building.kind === "hotel" || building.kind === "commercial") {
    height += 10;
  }
  return Math.round(Math.min(136, height) * 10) / 10;
}

function yongeBloorEstimate(building: { id: number; kind: string; height: number; pts: number[] }): number | null {
  if (LOW_KINDS.has(building.kind) || !isDefaultHeight(building)) return null;
  const ring = openRing(building.pts);
  if (ring.length < 3) return null;
  const center = ringCentroid(ring);
  const dist = Math.hypot(center.x + 410, center.z - 2850);
  if (dist > 780) return null;
  const area = Math.abs(ringArea(ring));
  const jitter = building.id % 7;
  const core = dist < 420;
  if (area >= 620 || building.kind === "apartments" || building.kind === "office" || building.kind === "hotel") {
    const height = (core ? 88 : 74) + Math.min(86, area / 20) + jitter * 4.2;
    return Math.round(Math.min(186, height) * 10) / 10;
  }
  if (area >= 160) {
    const height = (core ? 42 : 34) + Math.min(38, area / 16) + jitter * 2.4;
    return Math.round(Math.min(92, height) * 10) / 10;
  }
  return Math.round((24 + Math.min(10, area / 28)) * 10) / 10;
}

function surroundEstimate(building: { id: number; kind: string; height: number; pts: number[] }): number | null {
  if (LOW_KINDS.has(building.kind) || !isDefaultHeight(building)) return null;
  const ring = openRing(building.pts);
  if (ring.length < 3) return null;
  const center = ringCentroid(ring);
  const dist = Math.hypot(center.x, center.z);
  if (dist < 1400) return null;
  const area = Math.abs(ringArea(ring));
  if (area < 50) return null;
  let height: number;
  let cap: number;
  if (dist < 3400) {
    height = 22 + Math.min(24, area / 36) + (building.id % 5) * 1.4;
    cap = 48;
  } else if (dist < 5600) {
    const fade = (dist - 3400) / 2200;
    height = 18 - 3 * fade + Math.min(16, area / 48) + (building.id % 5) * 0.9;
    cap = 34 - 6 * fade;
  } else {
    const fade = Math.min(1, (dist - 5600) / 2800);
    height = 15 - 2 * fade + Math.min(10, area / 64);
    cap = 24 - 4 * fade;
  }
  if (building.kind === "apartments" || building.kind === "office" || building.kind === "hotel" || building.kind === "commercial") {
    height += dist < 3400 ? 6 : 3;
  }
  if (building.kind === "industrial" || building.kind === "warehouse" || building.kind === "retail") height = Math.min(height, 18);
  if (building.kind === "university" || building.kind === "civic" || building.kind === "hospital") {
    height = Math.min(Math.max(height, 16), 28);
  }
  return Math.round(Math.min(cap, Math.max(12, height)) * 10) / 10;
}

function podiumHeight(building: { id: number; height: number }, parts: { maxHeight: number; minHeight: number }): number {
  if (parts.minHeight > 1.2) return Math.min(building.height, parts.minHeight);
  const podium = 8 + (building.id % 5);
  if (building.height <= podium + 1) return building.height;
  return podium;
}

const estimatedIds = new Set<number>();

/** True when the height came from the size of the footprint instead of a tag or a survey. */
export function heightIsEstimated(id: number): boolean {
  return estimatedIds.has(id);
}

/** Cottages, pavilions and hangars on the islands. Guessed heights there would stand above the trees. */
function islandHeight(building: { id: number; height: number }, area: number): number {
  const roof = area > 900 ? 10 : area > 260 ? 7.5 : 5.2 + (building.id % 4) * 0.7;
  return Math.min(roof, Math.max(4, building.height));
}

/** Parts carry their own surveyed shape and stack on each other, so they are never lowered or guessed. */
export function partHeight(part: { id: number; height: number; minHeight?: number }): number {
  const override = SKYLINE.heightOverrides?.[String(part.id)];
  const height = typeof override === "number" && Number.isFinite(override) ? override : part.height;
  return Math.max(height, (part.minHeight ?? 0) + 1);
}

/** Highest solid thing under a raised part, so nothing hovers where the map left a gap. */
export function partSupport(part: { id: number; pts: number[]; minHeight?: number }): number {
  const bottom = part.minHeight ?? 0;
  if (bottom < 1.2) return bottom;
  const ring = openRing(part.pts);
  const center = ringCentroid(ring);
  let support = 0;
  for (const other of supportParts()) {
    if (other.id === part.id || other.minHeight >= bottom) continue;
    if (center.x < other.minX || center.x > other.maxX || center.z < other.minZ || center.z > other.maxZ) continue;
    if (pointInRing(center.x, center.z, other.ring)) support = Math.max(support, other.height);
  }
  return Math.min(bottom, support);
}

interface SupportPart {
  id: number;
  minHeight: number;
  height: number;
  ring: Array<[number, number]>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

let supportCache: SupportPart[] | null = null;

function supportParts(): SupportPart[] {
  if (supportCache) return supportCache;
  supportCache = [];
  for (const part of SKYLINE.parts ?? []) {
    const ring = openRing(part.pts);
    if (ring.length < 3) continue;
    const xs = ring.map((point) => point[0]);
    const zs = ring.map((point) => point[1]);
    supportCache.push({
      id: part.id,
      minHeight: part.minHeight ?? 0,
      height: partHeight(part),
      ring,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    });
  }
  return supportCache;
}

export function recoveredHeight(building: { id: number; kind: string; height: number; pts: number[] }): number {
  const shape = openRing(building.pts);
  const middle = ringCentroid(shape);
  const island = shape.length >= 3 && onIsland(middle.x, middle.z);
  const override = SKYLINE.heightOverrides?.[String(building.id)];
  const tagged = typeof override === "number" && Number.isFinite(override);
  let height = tagged ? override : building.height;
  const parts = partsInside(building.pts, building.id);
  if (parts.count > 0) {
    return Math.min(3.2, podiumHeight({ id: building.id, height: Math.max(height, parts.maxHeight) }, parts));
  }
  if (island) return islandHeight(building, Math.abs(ringArea(shape)));
  if (tagged && !isDefaultHeight({ kind: building.kind, height: building.height })) {
    return height;
  }
  const downtown = downtownEstimate({ ...building, height });
  if (downtown !== null && downtown > height) height = downtown;
  const cluster = yongeBloorEstimate({ ...building, height });
  if (cluster !== null && cluster > height) height = cluster;
  const surround = surroundEstimate({ ...building, height });
  if (surround !== null && surround > height) height = surround;
  if (height > building.height + 0.05 && !(tagged && height === override)) estimatedIds.add(building.id);
  else estimatedIds.delete(building.id);
  const measured = MASSING.heights[String(building.id)];
  if (typeof measured === "number" && Number.isFinite(measured) && measured >= 6) {
    if (measured > height) {
      height = measured;
      estimatedIds.delete(building.id);
    }
    else if (isDefaultHeight(building) && measured + 4 < height) {
      const ring = openRing(building.pts);
      const wide = ring.length >= 3 && Math.sqrt(Math.abs(ringArea(ring))) > 42;
      if (measured >= 24 || wide || building.kind === "roundhouse" || building.kind === "industrial") {
        height = measured;
        estimatedIds.delete(building.id);
      }
    }
  }
  if (building.kind === "roundhouse" || building.kind === "industrial") {
    height = Math.min(height, typeof measured === "number" ? Math.max(measured, 12) : 18);
  }
  const ring = openRing(building.pts);
  if (ring.length >= 3) {
    const center = ringCentroid(ring);
    if (center.z > 1800 && Math.abs(center.x) < 1800 && height <= 23 && !LOW_KINDS.has(building.kind)) {
      height = Math.max(height, 24 + (building.id % 5));
    }
  }
  return height;
}

/** True for footprints that no mapped shore or island holds up. */
export function standsInLake(pts: number[]): boolean {
  const center = ringCentroid(openRing(pts));
  return inOpenWater(center.x, center.z);
}

export function coreBuildings(): CityBuilding[] {
  return CITY.buildings
    .filter((building) => building.kind !== "bridge" && building.kind !== "roof" && !standsInLake(building.pts))
    .map((building) => {
      const height = recoveredHeight(building);
      if (Math.abs(height - building.height) < 0.05) return building;
      return { ...building, height };
    });
}

let extraCache: SkylineBuilding[] | null = null;

export function extraBuildings(): SkylineBuilding[] {
  if (extraCache) return extraCache;
  // Outlines are parsed once and filed by 200 m cell, so each candidate only meets the few around it.
  const bin = 200;
  const occupied = new Map<string, Array<Array<[number, number]>>>();
  for (const building of [...CITY.buildings, ...SKYLINE.buildings]) {
    const ring = openRing(building.pts);
    if (ring.length < 3) continue;
    let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    for (let ix = Math.floor(minX / bin); ix <= Math.floor(maxX / bin); ix++) {
      for (let iz = Math.floor(minZ / bin); iz <= Math.floor(maxZ / bin); iz++) {
        const key = `${ix},${iz}`;
        const list = occupied.get(key);
        if (list) list.push(ring);
        else occupied.set(key, [ring]);
      }
    }
  }
  const extras = MASSING.buildings.filter((building) => {
    const ring = openRing(building.pts);
    if (ring.length < 3) return false;
    const center = ringCentroid(ring);
    if (heroSkip(center.x, center.z)) return false;
    for (const spec of HERO_SPECS) {
      const world = heroWorld(spec);
      if (Math.hypot(world.x - center.x, world.z - center.z) < 90) return false;
    }
    const nearby = occupied.get(`${Math.floor(center.x / bin)},${Math.floor(center.z / bin)}`) ?? [];
    return !nearby.some((other) => pointInRing(center.x, center.z, other));
  });
  const merged = [...SKYLINE.buildings, ...extras].map((building) => {
    const height = recoveredHeight(building);
    if (Math.abs(height - building.height) < 0.05) return building;
    return { ...building, height };
  });
  const kept: SkylineBuilding[] = [];
  const grid = new Map<string, Array<Array<[number, number]>>>();
  const cell = 60;
  for (const building of merged) {
    const ring = openRing(building.pts);
    if (ring.length < 3 || standsInLake(building.pts)) continue;
    const center = ringCentroid(ring);
    const ix = Math.floor(center.x / cell);
    const iz = Math.floor(center.z / cell);
    let covered = false;
    for (let dx = -1; dx <= 1 && !covered; dx++) {
      for (let dz = -1; dz <= 1 && !covered; dz++) {
        const bucket = grid.get(`${ix + dx},${iz + dz}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (pointInRing(center.x, center.z, other)) {
            covered = true;
            break;
          }
        }
      }
    }
    if (covered) continue;
    kept.push(building);
    const key = `${ix},${iz}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(ring);
    else grid.set(key, [ring]);
  }
  extraCache = kept;
  return extraCache;
}

export function nearCircuit(x: number, z: number, radius = 90): boolean {
  for (const circuit of CITY.circuits) {
    for (let i = 0; i < circuit.line.length; i += 8) {
      const dx = circuit.line[i]! - x;
      const dz = circuit.line[i + 1]! - z;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
  }
  return false;
}

export function heroSkip(x: number, z: number): boolean {
  for (const spec of HERO_SPECS) {
    const world = heroWorld(spec);
    const radius = spec.style === "rogers" ? 90 : spec.style === "cn-tower" ? 54 : 26;
    if (Math.hypot(world.x - x, world.z - z) < radius) return true;
  }
  return false;
}
