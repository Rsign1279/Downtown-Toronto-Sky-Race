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

export interface Wall {
  id: string;
  box: Aabb;
}

export interface WorldHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
}

export interface ProvingGroundWorld {
  kind: "proving-ground";
  halfExtent: number;
  walls: Wall[];
  patches: SurfacePatch[];
  spawn: { x: number; y: number; z: number; yaw: number };
  crashWallZ: number;
}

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

  return {
    kind: "proving-ground",
    halfExtent: half,
    walls,
    patches,
    spawn: { x: 0, y: 0.55, z: -110, yaw: 0 },
    crashWallZ: 108,
  };
}

export function groundHeight(_world: ProvingGroundWorld, _x: number, _z: number): number {
  return 0;
}

export function surfaceAt(world: ProvingGroundWorld, x: number, z: number): SurfaceId {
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
  world: ProvingGroundWorld,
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

export function collideObbWalls(world: ProvingGroundWorld, obb: Obb): CollisionContact[] {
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

  for (const wall of world.walls) {
    if (!overlapAabb(minX, maxX, minY, maxY, minZ, maxZ, wall.box)) continue;
    const mtv = obbAabbMtv(obb, wall.box);
    if (mtv && mtv.depth > 0) {
      contacts.push({ normal: mtv.normal, depth: mtv.depth, wallId: wall.id });
    }
  }
  return contacts;
}

export function sweepObbWalls(
  world: ProvingGroundWorld,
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
