import type { SurfaceId } from "./types";
import { vec3, type Vec3 } from "./math";

export interface Aabb {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface SurfacePatch {
  id: SurfaceId;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface OrientedWall {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  yaw: number;
}

export interface Wall {
  id: string;
  box: Aabb;
  oriented?: OrientedWall;
}

export interface WorldHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
}

export interface RoadSample {
  name: string;
  width: number;
  tram: boolean;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export interface World {
  kind: "proving-ground" | "toronto";
  halfExtent: number;
  walls: Wall[];
  patches: SurfacePatch[];
  spawn: { x: number; y: number; z: number; yaw: number };
  crashWallZ: number;
  roads: RoadSample[];
  wallHash: Map<string, number[]>;
  roadHash: Map<string, number[]>;
}

export type ProvingGroundWorld = World;

export const SIM_DT = 1 / 120;

export function createProvingGround(): ProvingGroundWorld {
  const half = 900;
  const wallT = 3;
  const wallH = 4;
  const walls: Wall[] = [
    {
      id: "north",
      box: { minX: -half - wallT, maxX: half + wallT, minY: 0, maxY: wallH, minZ: half, maxZ: half + wallT },
    },
    {
      id: "south",
      box: { minX: -half - wallT, maxX: half + wallT, minY: 0, maxY: wallH, minZ: -half - wallT, maxZ: -half },
    },
    {
      id: "east",
      box: { minX: half, maxX: half + wallT, minY: 0, maxY: wallH, minZ: -half, maxZ: half },
    },
    {
      id: "west",
      box: { minX: -half - wallT, maxX: -half, minY: 0, maxY: wallH, minZ: -half, maxZ: half },
    },
    {
      id: "crash-barrier",
      box: { minX: 48, maxX: 92, minY: 0, maxY: 2.4, minZ: 108, maxZ: 111.4 },
    },
    {
      id: "lane-wall-left",
      box: { minX: -18, maxX: -16.4, minY: 0, maxY: 1.2, minZ: -40, maxZ: 40 },
    },
    {
      id: "lane-wall-right",
      box: { minX: 16.4, maxX: 18, minY: 0, maxY: 1.2, minZ: -40, maxZ: 40 },
    },
  ];

  const patches: SurfacePatch[] = [
    { id: "wet", minX: -90, maxX: -42, minZ: 18, maxZ: 70 },
    { id: "gravel", minX: 42, maxX: 90, minZ: 18, maxZ: 70 },
    { id: "ice", minX: -90, maxX: -42, minZ: -70, maxZ: -18 },
    { id: "grass", minX: 42, maxX: 90, minZ: -70, maxZ: -18 },
    { id: "paint", minX: -8, maxX: 8, minZ: -120, maxZ: 120 },
  ];

  const world: World = {
    kind: "proving-ground",
    halfExtent: half,
    walls,
    patches,
    spawn: { x: 0, y: 0.55, z: -110, yaw: 0 },
    crashWallZ: 108,
    roads: [],
    wallHash: new Map(),
    roadHash: new Map(),
  };
  indexWorld(world);
  return world;
}

export const HASH_CELL = 28;

export function hashKey(x: number, z: number): string {
  return `${Math.floor(x / HASH_CELL)},${Math.floor(z / HASH_CELL)}`;
}

export function indexWorld(world: World): void {
  world.wallHash = new Map();
  world.roadHash = new Map();
  world.walls.forEach((wall, index) => {
    insertBox(world.wallHash, wall.box, index);
  });
  world.roads.forEach((road, index) => {
    const pad = road.width * 0.5 + 4;
    insertBox(
      world.roadHash,
      {
        minX: Math.min(road.ax, road.bx) - pad,
        maxX: Math.max(road.ax, road.bx) + pad,
        minY: 0,
        maxY: 1,
        minZ: Math.min(road.az, road.bz) - pad,
        maxZ: Math.max(road.az, road.bz) + pad,
      },
      index,
    );
  });
}

function insertBox(hash: Map<string, number[]>, box: Aabb, index: number): void {
  const x0 = Math.floor(box.minX / HASH_CELL);
  const x1 = Math.floor(box.maxX / HASH_CELL);
  const z0 = Math.floor(box.minZ / HASH_CELL);
  const z1 = Math.floor(box.maxZ / HASH_CELL);
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const key = `${x},${z}`;
      const list = hash.get(key);
      if (list) list.push(index);
      else hash.set(key, [index]);
    }
  }
}

export function queryHash(hash: Map<string, number[]>, minX: number, maxX: number, minZ: number, maxZ: number): number[] {
  const found = new Set<number>();
  const x0 = Math.floor(minX / HASH_CELL);
  const x1 = Math.floor(maxX / HASH_CELL);
  const z0 = Math.floor(minZ / HASH_CELL);
  const z1 = Math.floor(maxZ / HASH_CELL);
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const list = hash.get(`${x},${z}`);
      if (!list) continue;
      for (const index of list) found.add(index);
    }
  }
  return [...found];
}

export function orientedBox(wall: OrientedWall, minY: number, maxY: number, id: string): Wall {
  const c = Math.cos(wall.yaw);
  const s = Math.sin(wall.yaw);
  const extentX = Math.abs(c) * wall.hx + Math.abs(s) * wall.hz;
  const extentZ = Math.abs(s) * wall.hx + Math.abs(c) * wall.hz;
  return {
    id,
    oriented: wall,
    box: {
      minX: wall.cx - extentX,
      maxX: wall.cx + extentX,
      minY,
      maxY,
      minZ: wall.cz - extentZ,
      maxZ: wall.cz + extentZ,
    },
  };
}

export function groundHeight(_world: World, _x: number, _z: number): number {
  return 0;
}

export function nearestRoad(world: World, x: number, z: number, radius = 8): { road: RoadSample; distance: number } | null {
  const ids = queryHash(world.roadHash, x - radius, x + radius, z - radius, z + radius);
  let best: { road: RoadSample; distance: number } | null = null;
  for (const id of ids) {
    const road = world.roads[id];
    if (!road) continue;
    const distance = distanceToSegment(x, z, road.ax, road.az, road.bx, road.bz);
    if (!best || distance < best.distance) best = { road, distance };
  }
  return best;
}

function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function surfaceAt(world: World, x: number, z: number): SurfaceId {
  if (world.kind === "toronto") {
    const hit = nearestRoad(world, x, z);
    if (hit && hit.distance <= hit.road.width * 0.5) return "asphalt";
    if (hit && hit.distance <= hit.road.width * 0.5 + 3.2) return "concrete";
    return "concrete";
  }
  for (const patch of world.patches) {
    if (x >= patch.minX && x <= patch.maxX && z >= patch.minZ && z <= patch.maxZ) {
      return patch.id;
    }
  }
  if (Math.abs(x) > world.halfExtent || Math.abs(z) > world.halfExtent) {
    return "grass";
  }
  return "asphalt";
}

export function raycastGround(
  world: World,
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
): WorldHit | null {
  if (dir.y >= -1e-6) return null;
  const t = (groundHeight(world, origin.x, origin.z) - origin.y) / dir.y;
  if (t < 0 || t > maxDist) return null;
  return {
    point: vec3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t),
    normal: vec3(0, 1, 0),
    distance: t,
  };
}

function overlapAabb(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  box: Aabb,
): boolean {
  return minX <= box.maxX && maxX >= box.minX && minY <= box.maxY && maxY >= box.minY && minZ <= box.maxZ && maxZ >= box.minZ;
}

export interface Obb {
  center: Vec3;
  axisX: Vec3;
  axisY: Vec3;
  axisZ: Vec3;
  half: Vec3;
}

function obbOrientedMtv(obb: Obb, wall: OrientedWall, minY: number, maxY: number): { normal: Vec3; depth: number } | null {
  const c = Math.cos(wall.yaw);
  const s = Math.sin(wall.yaw);
  const other: Obb = {
    center: vec3(wall.cx, (minY + maxY) * 0.5, wall.cz),
    axisX: vec3(c, 0, s),
    axisY: vec3(0, 1, 0),
    axisZ: vec3(-s, 0, c),
    half: vec3(wall.hx, (maxY - minY) * 0.5, wall.hz),
  };
  return obbObbMtv(obb, other);
}

function obbObbMtv(a: Obb, b: Obb): { normal: Vec3; depth: number } | null {
  const axes: Vec3[] = [a.axisX, a.axisY, a.axisZ, b.axisX, b.axisY, b.axisZ];
  const pairs: Array<[Vec3, Vec3]> = [
    [a.axisX, b.axisX], [a.axisX, b.axisY], [a.axisX, b.axisZ],
    [a.axisY, b.axisX], [a.axisY, b.axisY], [a.axisY, b.axisZ],
    [a.axisZ, b.axisX], [a.axisZ, b.axisY], [a.axisZ, b.axisZ],
  ];
  for (const [u, v] of pairs) {
    const c = vec3(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x);
    const len = Math.hypot(c.x, c.y, c.z);
    if (len > 1e-6) axes.push(vec3(c.x / len, c.y / len, c.z / len));
  }
  let minDepth = Infinity;
  let best = vec3(0, 1, 0);
  const d = vec3(a.center.x - b.center.x, a.center.y - b.center.y, a.center.z - b.center.z);
  for (const axis of axes) {
    const rA =
      a.half.x * Math.abs(a.axisX.x * axis.x + a.axisX.y * axis.y + a.axisX.z * axis.z) +
      a.half.y * Math.abs(a.axisY.x * axis.x + a.axisY.y * axis.y + a.axisY.z * axis.z) +
      a.half.z * Math.abs(a.axisZ.x * axis.x + a.axisZ.y * axis.y + a.axisZ.z * axis.z);
    const rB =
      b.half.x * Math.abs(b.axisX.x * axis.x + b.axisX.y * axis.y + b.axisX.z * axis.z) +
      b.half.y * Math.abs(b.axisY.x * axis.x + b.axisY.y * axis.y + b.axisY.z * axis.z) +
      b.half.z * Math.abs(b.axisZ.x * axis.x + b.axisZ.y * axis.y + b.axisZ.z * axis.z);
    const dist = d.x * axis.x + d.y * axis.y + d.z * axis.z;
    const overlap = rA + rB - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < minDepth) {
      minDepth = overlap;
      const sign = dist < 0 ? -1 : 1;
      best = vec3(axis.x * sign, axis.y * sign, axis.z * sign);
    }
  }
  return { normal: best, depth: minDepth };
}

function obbAabbMtv(obb: Obb, box: Aabb): { normal: Vec3; depth: number } | null {
  const boxCenter = vec3((box.minX + box.maxX) * 0.5, (box.minY + box.maxY) * 0.5, (box.minZ + box.maxZ) * 0.5);
  const boxHalf = vec3((box.maxX - box.minX) * 0.5, (box.maxY - box.minY) * 0.5, (box.maxZ - box.minZ) * 0.5);
  const axes: Vec3[] = [
    vec3(1, 0, 0),
    vec3(0, 1, 0),
    vec3(0, 0, 1),
    obb.axisX,
    obb.axisY,
    obb.axisZ,
  ];
  const crossAxes: Array<[Vec3, Vec3]> = [
    [vec3(1, 0, 0), obb.axisX],
    [vec3(1, 0, 0), obb.axisY],
    [vec3(1, 0, 0), obb.axisZ],
    [vec3(0, 1, 0), obb.axisX],
    [vec3(0, 1, 0), obb.axisY],
    [vec3(0, 1, 0), obb.axisZ],
    [vec3(0, 0, 1), obb.axisX],
    [vec3(0, 0, 1), obb.axisY],
    [vec3(0, 0, 1), obb.axisZ],
  ];
  for (const [a, b] of crossAxes) {
    const c = vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
    const len = Math.hypot(c.x, c.y, c.z);
    if (len > 1e-6) {
      axes.push(vec3(c.x / len, c.y / len, c.z / len));
    }
  }

  let minDepth = Infinity;
  let best = vec3(0, 1, 0);
  const d = vec3(obb.center.x - boxCenter.x, obb.center.y - boxCenter.y, obb.center.z - boxCenter.z);

  for (const axis of axes) {
    const rObb =
      obb.half.x * Math.abs(obb.axisX.x * axis.x + obb.axisX.y * axis.y + obb.axisX.z * axis.z) +
      obb.half.y * Math.abs(obb.axisY.x * axis.x + obb.axisY.y * axis.y + obb.axisY.z * axis.z) +
      obb.half.z * Math.abs(obb.axisZ.x * axis.x + obb.axisZ.y * axis.y + obb.axisZ.z * axis.z);
    const rBox =
      boxHalf.x * Math.abs(axis.x) + boxHalf.y * Math.abs(axis.y) + boxHalf.z * Math.abs(axis.z);
    const dist = d.x * axis.x + d.y * axis.y + d.z * axis.z;
    const overlap = rObb + rBox - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < minDepth) {
      minDepth = overlap;
      const sign = dist < 0 ? -1 : 1;
      best = vec3(axis.x * sign, axis.y * sign, axis.z * sign);
    }
  }

  return { normal: best, depth: minDepth };
}

export interface CollisionContact {
  normal: Vec3;
  depth: number;
  wallId: string;
}

export function collideObbWalls(world: World, obb: Obb): CollisionContact[] {
  const contacts: CollisionContact[] = [];
  const extentX =
    obb.half.x * Math.abs(obb.axisX.x) + obb.half.y * Math.abs(obb.axisY.x) + obb.half.z * Math.abs(obb.axisZ.x);
  const extentY =
    obb.half.x * Math.abs(obb.axisX.y) + obb.half.y * Math.abs(obb.axisY.y) + obb.half.z * Math.abs(obb.axisZ.y);
  const extentZ =
    obb.half.x * Math.abs(obb.axisX.z) + obb.half.y * Math.abs(obb.axisY.z) + obb.half.z * Math.abs(obb.axisZ.z);
  const minX = obb.center.x - extentX;
  const maxX = obb.center.x + extentX;
  const minY = obb.center.y - extentY;
  const maxY = obb.center.y + extentY;
  const minZ = obb.center.z - extentZ;
  const maxZ = obb.center.z + extentZ;

  const ids = world.wallHash.size > 0 ? queryHash(world.wallHash, minX, maxX, minZ, maxZ) : world.walls.map((_, i) => i);
  for (const id of ids) {
    const wall = world.walls[id];
    if (!wall) continue;
    if (!overlapAabb(minX, maxX, minY, maxY, minZ, maxZ, wall.box)) continue;
    const mtv = wall.oriented
      ? obbOrientedMtv(obb, wall.oriented, wall.box.minY, wall.box.maxY)
      : obbAabbMtv(obb, wall.box);
    if (mtv && mtv.depth > 0) {
      contacts.push({ normal: mtv.normal, depth: mtv.depth, wallId: wall.id });
    }
  }
  return contacts;
}

export function sweepObbWalls(
  world: World,
  obb: Obb,
  displacement: Vec3,
): { toi: number; contact: CollisionContact } | null {
  const dist = Math.hypot(displacement.x, displacement.y, displacement.z);
  if (dist < 1e-6) return null;
  const steps = Math.max(1, Math.ceil(dist / 0.35));
  let prev = 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const sample: Obb = {
      ...obb,
      center: vec3(
        obb.center.x + displacement.x * t,
        obb.center.y + displacement.y * t,
        obb.center.z + displacement.z * t,
      ),
    };
    const hits = collideObbWalls(world, sample);
    if (hits.length > 0) {
      let lo = prev;
      let hi = t;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) * 0.5;
        const midObb: Obb = {
          ...obb,
          center: vec3(
            obb.center.x + displacement.x * mid,
            obb.center.y + displacement.y * mid,
            obb.center.z + displacement.z * mid,
          ),
        };
        if (collideObbWalls(world, midObb).length > 0) hi = mid;
        else lo = mid;
      }
      const hitObb: Obb = {
        ...obb,
        center: vec3(
          obb.center.x + displacement.x * hi,
          obb.center.y + displacement.y * hi,
          obb.center.z + displacement.z * hi,
        ),
      };
      const contacts = collideObbWalls(world, hitObb);
      const contact = contacts[0];
      if (!contact) return null;
      return { toi: hi, contact };
    }
    prev = t;
  }
  return null;
}
