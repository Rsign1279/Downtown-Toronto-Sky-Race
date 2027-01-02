import { CITY } from "../../world/cityData";
import { distToSegment, pointInRing, ringBounds } from "./geom";

const CELL = 36;

interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  half: number;
  name: string;
}

const roads: RoadSeg[] = [];
const hash = new Map<string, number[]>();

function key(x: number, z: number): string {
  return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
}

function ensureIndex(): void {
  if (roads.length > 0) return;
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const seg: RoadSeg = {
        ax: road.pts[i]!,
        az: road.pts[i + 1]!,
        bx: road.pts[i + 2]!,
        bz: road.pts[i + 3]!,
        half: road.width * 0.5,
        name: road.name,
      };
      const index = roads.length;
      roads.push(seg);
      const pad = seg.half + 4;
      const minX = Math.min(seg.ax, seg.bx) - pad;
      const maxX = Math.max(seg.ax, seg.bx) + pad;
      const minZ = Math.min(seg.az, seg.bz) - pad;
      const maxZ = Math.max(seg.az, seg.bz) + pad;
      for (let x = Math.floor(minX / CELL); x <= Math.floor(maxX / CELL); x++) {
        for (let z = Math.floor(minZ / CELL); z <= Math.floor(maxZ / CELL); z++) {
          const id = `${x},${z}`;
          const list = hash.get(id);
          if (list) list.push(index);
          else hash.set(id, [index]);
        }
      }
    }
  }
}

export function nearestRoadDistance(x: number, z: number): { dist: number; half: number; name: string } {
  ensureIndex();
  const list = hash.get(key(x, z)) ?? [];
  let best = Infinity;
  let half = 0;
  let name = "";
  for (const id of list) {
    const road = roads[id];
    if (!road) continue;
    const dist = distToSegment(x, z, road.ax, road.az, road.bx, road.bz);
    if (dist < best) {
      best = dist;
      half = road.half;
      name = road.name;
    }
  }
  return { dist: best, half, name };
}

/** True when a solid prop would sit on asphalt or the racing surface. */
export function onRacingSurface(x: number, z: number, pad = 0.45): boolean {
  const hit = nearestRoadDistance(x, z);
  return hit.dist <= hit.half + pad;
}

export function onCircuitLine(x: number, z: number, circuitId: string | null, pad: number): boolean {
  if (!circuitId) return false;
  const circuit = CITY.circuits.find((item) => item.id === circuitId);
  if (!circuit) return false;
  for (let i = 0; i < circuit.line.length - 2; i += 2) {
    if (distToSegment(x, z, circuit.line[i]!, circuit.line[i + 1]!, circuit.line[i + 2]!, circuit.line[i + 3]!) <= pad) {
      return true;
    }
  }
  return false;
}

/** Keep trunks and low canopy out of the chase camera corridor on every circuit. */
export function inChaseCorridor(x: number, z: number, pad = 4.2): boolean {
  const road = nearestRoadDistance(x, z);
  const reach = road.half + pad;
  for (const circuit of CITY.circuits) {
    for (let i = 0; i < circuit.line.length - 2; i += 2) {
      if (distToSegment(x, z, circuit.line[i]!, circuit.line[i + 1]!, circuit.line[i + 2]!, circuit.line[i + 3]!) <= reach) {
        return true;
      }
    }
  }
  return false;
}

export function sidewalkPoint(
  x: number,
  z: number,
  yaw: number,
  side: number,
  roadHalf: number,
): { x: number; z: number } {
  const dist = roadHalf + 1.55;
  return {
    x: x + Math.cos(yaw) * side * dist,
    z: z - Math.sin(yaw) * side * dist,
  };
}

interface BuildingFootprint {
  pts: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const buildings: BuildingFootprint[] = [];
const buildingHash = new Map<string, number[]>();

function ensureBuildings(): void {
  if (buildings.length > 0) return;
  for (const building of CITY.buildings) {
    if (building.pts.length < 6) continue;
    const bounds = ringBounds(building.pts);
    const footprint: BuildingFootprint = {
      pts: building.pts,
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
    };
    const index = buildings.length;
    buildings.push(footprint);
    const pad = 1.2;
    for (let x = Math.floor((bounds.minX - pad) / CELL); x <= Math.floor((bounds.maxX + pad) / CELL); x++) {
      for (let z = Math.floor((bounds.minZ - pad) / CELL); z <= Math.floor((bounds.maxZ + pad) / CELL); z++) {
        const id = `${x},${z}`;
        const list = buildingHash.get(id);
        if (list) list.push(index);
        else buildingHash.set(id, [index]);
      }
    }
  }
}

function distToRing(x: number, z: number, pts: number[]): number {
  let best = Infinity;
  const closed = pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1];
  const last = closed ? pts.length - 2 : pts.length;
  for (let i = 0; i < last; i += 2) {
    const j = i + 2 < pts.length ? i + 2 : 0;
    best = Math.min(best, distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[j]!, pts[j + 1]!));
  }
  return best;
}

/** True when a tree trunk would sit inside a building footprint or against its wall. */
export function insideBuildingFootprint(x: number, z: number, pad = 0.55): boolean {
  ensureBuildings();
  const list = buildingHash.get(key(x, z)) ?? [];
  for (const id of list) {
    const building = buildings[id];
    if (!building) continue;
    if (x < building.minX - pad || x > building.maxX + pad || z < building.minZ - pad || z > building.maxZ + pad) {
      continue;
    }
    if (pointInRing(x, z, building.pts)) return true;
    if (pad > 0 && distToRing(x, z, building.pts) <= pad) return true;
  }
  return false;
}

// At junctions the nearest centreline can belong to the narrower street.
export function overlapsRoad(x: number, z: number, pad: number): boolean {
  ensureIndex();
  for (const id of hash.get(key(x, z)) ?? []) {
    const road = roads[id]!;
    if (distToSegment(x, z, road.ax, road.az, road.bx, road.bz) <= road.half + pad) return true;
  }
  return false;
}
