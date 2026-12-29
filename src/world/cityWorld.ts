import {
  indexWorld,
  orientedBox,
  type RoadSample,
  type Wall,
  type World,
} from "../sim/world";
import { CITY, circuitById, type CityBuilding, type CityCircuit } from "./cityData";

export const CITY_BOUNDS = {
  minX: -2050,
  maxX: 1750,
  minZ: -1680,
  maxZ: 1580,
};

const ROAD_CELL = 36;

interface RoadIndex {
  roads: RoadSample[];
  hash: Map<string, number[]>;
}

function roadKey(x: number, z: number): string {
  return `${Math.floor(x / ROAD_CELL)},${Math.floor(z / ROAD_CELL)}`;
}

function roadSamples(): RoadSample[] {
  const roads: RoadSample[] = [];
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      roads.push({
        name: road.name,
        width: road.width,
        tram: road.tram,
        ax: road.pts[i]!,
        az: road.pts[i + 1]!,
        bx: road.pts[i + 2]!,
        bz: road.pts[i + 3]!,
      });
    }
  }
  return roads;
}

function buildRoadIndex(roads: RoadSample[]): RoadIndex {
  const hash = new Map<string, number[]>();
  roads.forEach((road, index) => {
    const pad = road.width * 0.5 + 3;
    const minX = Math.min(road.ax, road.bx) - pad;
    const maxX = Math.max(road.ax, road.bx) + pad;
    const minZ = Math.min(road.az, road.bz) - pad;
    const maxZ = Math.max(road.az, road.bz) + pad;
    for (let x = Math.floor(minX / ROAD_CELL); x <= Math.floor(maxX / ROAD_CELL); x++) {
      for (let z = Math.floor(minZ / ROAD_CELL); z <= Math.floor(maxZ / ROAD_CELL); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(index);
        else hash.set(key, [index]);
      }
    }
  });
  return { roads, hash };
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function blocksRoad(index: RoadIndex, x: number, z: number): boolean {
  const list = index.hash.get(roadKey(x, z));
  if (!list) return false;
  for (const id of list) {
    const road = index.roads[id];
    if (!road) continue;
    if (distToSegment(x, z, road.ax, road.az, road.bx, road.bz) <= road.width * 0.5 + 0.85) return true;
  }
  return false;
}

function segmentWall(
  id: string,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  thickness: number,
  height: number,
): Wall | null {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  if (length < 0.35) return null;
  return orientedBox(
    {
      cx: (ax + bx) * 0.5,
      cz: (az + bz) * 0.5,
      hx: length * 0.5 + 0.42,
      hz: thickness * 0.5,
      yaw: Math.atan2(dz, dx),
    },
    0,
    height,
    id,
  );
}

function openRing(pts: number[]): number[] {
  if (pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]) {
    return pts.slice(0, -2);
  }
  return pts;
}

function addPolylineWalls(
  walls: Wall[],
  prefix: string,
  pts: number[],
  thickness: number,
  height: number,
  closed: boolean,
  skip?: (ax: number, az: number, bx: number, bz: number) => boolean,
): void {
  const ring = closed ? openRing(pts) : pts;
  const count = ring.length / 2;
  if (count < 2) return;
  const last = closed ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % count;
    const ax = ring[i * 2]!;
    const az = ring[i * 2 + 1]!;
    const bx = ring[j * 2]!;
    const bz = ring[j * 2 + 1]!;
    if (skip?.(ax, az, bx, bz)) continue;
    const wall = segmentWall(`${prefix}-${i}`, ax, az, bx, bz, thickness, height);
    if (wall) walls.push(wall);
  }
}

function edgeBlocksRoad(index: RoadIndex, ax: number, az: number, bx: number, bz: number): boolean {
  for (const t of [0.2, 0.5, 0.8]) {
    if (blocksRoad(index, ax + (bx - ax) * t, az + (bz - az) * t)) return true;
  }
  return false;
}

function skipBuilding(building: CityBuilding): boolean {
  return building.kind === "bridge" || building.kind === "roof" || building.id === 32742038;
}

function buildingIndex(buildings: CityBuilding[]): Map<string, number[]> {
  const hash = new Map<string, number[]>();
  buildings.forEach((building, index) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < building.pts.length; i += 2) {
      minX = Math.min(minX, building.pts[i]!);
      maxX = Math.max(maxX, building.pts[i]!);
      minZ = Math.min(minZ, building.pts[i + 1]!);
      maxZ = Math.max(maxZ, building.pts[i + 1]!);
    }
    for (let x = Math.floor((minX - 2) / ROAD_CELL); x <= Math.floor((maxX + 2) / ROAD_CELL); x++) {
      for (let z = Math.floor((minZ - 2) / ROAD_CELL); z <= Math.floor((maxZ + 2) / ROAD_CELL); z++) {
        const key = `${x},${z}`;
        const list = hash.get(key);
        if (list) list.push(index);
        else hash.set(key, [index]);
      }
    }
  });
  return hash;
}

function nearestBuildingEdge(
  buildings: CityBuilding[],
  hash: Map<string, number[]>,
  x: number,
  z: number,
): number {
  const list = hash.get(roadKey(x, z)) ?? [];
  let best = Infinity;
  for (const id of list) {
    const pts = openRing(buildings[id]!.pts);
    const count = pts.length / 2;
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      best = Math.min(best, distToSegment(x, z, pts[i * 2]!, pts[i * 2 + 1]!, pts[j * 2]!, pts[j * 2 + 1]!));
    }
  }
  return best;
}

function offsetClosed(line: number[], side: number, buildings: CityBuilding[], hash: Map<string, number[]>): number[] {
  const ring = openRing(line);
  const count = ring.length / 2;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const prev = (i - 1 + count) % count;
    const next = (i + 1) % count;
    const dx = ring[next * 2]! - ring[prev * 2]!;
    const dz = ring[next * 2 + 1]! - ring[prev * 2 + 1]!;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * side;
    const nz = (dx / len) * side;
    let offset = 6.15;
    const x = ring[i * 2]!;
    const z = ring[i * 2 + 1]!;
    for (let step = 2.8; step <= 7.4; step += 0.35) {
      const edge = nearestBuildingEdge(buildings, hash, x + nx * step, z + nz * step);
      if (edge < 0.7) {
        offset = Math.max(2.7, step - 0.55);
        break;
      }
    }
    out.push(x + nx * offset, z + nz * offset);
  }
  out.push(out[0]!, out[1]!);
  return clearBarrier(ring, out);
}

function clearBarrier(line: number[], barrier: number[]): number[] {
  const lineCount = line.length / 2;
  const count = barrier.length / 2 - 1;
  const pts = barrier.slice();
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < count; i++) {
      const bx = pts[i * 2]!;
      const bz = pts[i * 2 + 1]!;
      let nearest = 0;
      let nearestDist = Infinity;
      for (let k = 0; k < lineCount; k++) {
        const dist = Math.hypot(bx - line[k * 2]!, bz - line[k * 2 + 1]!);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearest = k;
        }
      }
      if (nearestDist >= 3.6) continue;
      const lx = line[nearest * 2]!;
      const lz = line[nearest * 2 + 1]!;
      let dx = bx - lx;
      let dz = bz - lz;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) {
        const prev = (nearest - 1 + lineCount) % lineCount;
        const next = (nearest + 1) % lineCount;
        dx = -(line[next * 2 + 1]! - line[prev * 2 + 1]!);
        dz = line[next * 2]! - line[prev * 2]!;
      }
      const nlen = Math.hypot(dx, dz) || 1;
      pts[i * 2] = lx + (dx / nlen) * 4.1;
      pts[i * 2 + 1] = lz + (dz / nlen) * 4.1;
    }
  }
  pts[pts.length - 2] = pts[0]!;
  pts[pts.length - 1] = pts[1]!;
  return pts;
}

export interface CircuitEdges {
  left: number[];
  right: number[];
}

export function circuitEdges(circuit: CityCircuit): CircuitEdges {
  const hash = buildingIndex(CITY.buildings);
  return {
    left: offsetClosed(circuit.line, 1, CITY.buildings, hash),
    right: offsetClosed(circuit.line, -1, CITY.buildings, hash),
  };
}

function baseWalls(roads: RoadIndex): Wall[] {
  const walls: Wall[] = [];
  for (const building of CITY.buildings) {
    if (skipBuilding(building)) continue;
    addPolylineWalls(
      walls,
      `building-${building.id}`,
      building.pts,
      0.95,
      Math.max(4, Math.min(building.height, 40)),
      true,
      (ax, az, bx, bz) => edgeBlocksRoad(roads, ax, az, bx, bz),
    );
  }
  const tower = CITY.landmarks.find((landmark) => landmark.id === "cn-tower");
  if (tower) {
    const radius = 8.5;
    const ring: number[] = [];
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      ring.push(tower.x + Math.cos(angle) * radius, tower.z + Math.sin(angle) * radius);
    }
    addPolylineWalls(walls, "cn-tower", ring, 1.4, 18, true);
  }
  if (CITY.water.shoreline.length >= 4) {
    addPolylineWalls(walls, "shore", CITY.water.shoreline, 2.8, 3.4, false);
  }
  const bounds: Array<[string, number, number, number, number]> = [
    ["bound-north", CITY_BOUNDS.minX, CITY_BOUNDS.maxZ, CITY_BOUNDS.maxX, CITY_BOUNDS.maxZ],
    ["bound-south", CITY_BOUNDS.minX, CITY_BOUNDS.minZ, CITY_BOUNDS.maxX, CITY_BOUNDS.minZ],
    ["bound-west", CITY_BOUNDS.minX, CITY_BOUNDS.minZ, CITY_BOUNDS.minX, CITY_BOUNDS.maxZ],
    ["bound-east", CITY_BOUNDS.maxX, CITY_BOUNDS.minZ, CITY_BOUNDS.maxX, CITY_BOUNDS.maxZ],
  ];
  for (const [id, ax, az, bx, bz] of bounds) {
    const wall = segmentWall(id, ax, az, bx, bz, 5, 8);
    if (wall) walls.push(wall);
  }
  return walls;
}

function spawnHeading(roads: RoadSample[], x: number, z: number, fallback: number): number {
  let best = fallback;
  let bestDist = Infinity;
  for (const road of roads) {
    const dist = distToSegment(x, z, road.ax, road.az, road.bx, road.bz);
    if (dist < bestDist) {
      bestDist = dist;
      best = Math.atan2(road.bx - road.ax, road.bz - road.az);
    }
  }
  return best;
}

export interface TorontoWorld extends World {
  kind: "toronto";
  circuitId: string | null;
}

let cachedRoads: RoadSample[] | null = null;
let cachedRoadIndex: RoadIndex | null = null;
let cachedBaseWalls: Wall[] | null = null;

function sharedBase(): { roads: RoadSample[]; walls: Wall[] } {
  if (!cachedRoads || !cachedRoadIndex || !cachedBaseWalls) {
    cachedRoads = roadSamples();
    cachedRoadIndex = buildRoadIndex(cachedRoads);
    cachedBaseWalls = baseWalls(cachedRoadIndex);
  }
  return { roads: cachedRoads, walls: cachedBaseWalls };
}

export function createTorontoWorld(circuitId: string | null = null): TorontoWorld {
  const shared = sharedBase();
  const walls = shared.walls.slice();
  let spawn = {
    x: CITY.spawn.x,
    y: 0.55,
    z: CITY.spawn.z,
    yaw: spawnHeading(shared.roads, CITY.spawn.x, CITY.spawn.z, CITY.spawn.yaw),
  };
  if (circuitId) {
    const circuit = circuitById(circuitId);
    const edges = circuitEdges(circuit);
    addPolylineWalls(walls, `${circuit.id}-left`, edges.left, 0.85, 1.2, true);
    addPolylineWalls(walls, `${circuit.id}-right`, edges.right, 0.85, 1.2, true);
    spawn = { x: circuit.start.x, y: 0.55, z: circuit.start.z, yaw: circuit.start.heading };
  }
  const world: TorontoWorld = {
    kind: "toronto",
    halfExtent: 2300,
    walls,
    patches: [],
    spawn,
    crashWallZ: 0,
    roads: shared.roads,
    wallHash: new Map(),
    roadHash: new Map(),
    circuitId,
  };
  indexWorld(world);
  return world;
}

export function circuitBarrierCount(world: World): number {
  return world.walls.filter((wall) => wall.id.includes("-left-") || wall.id.includes("-right-")).length;
}
