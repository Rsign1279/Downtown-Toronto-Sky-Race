import { CITY } from "../../world/cityData";
import { SKYLINE, coreBuildings, extraBuildings } from "./data";
import { openRing } from "./geom";
import type { SkylineBuilding, Viewpoint } from "./types";

interface CachedBuilding {
  id: number;
  height: number;
  pts: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

let cachedBuildings: CachedBuilding[] | null = null;

function ringBounds(pts: number[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i]!;
    const z = pts[i + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

function clearanceBuildings(): CachedBuilding[] {
  if (cachedBuildings) return cachedBuildings;
  const source: SkylineBuilding[] = [...coreBuildings(), ...extraBuildings(), ...(SKYLINE.parts ?? [])];
  cachedBuildings = [];
  for (const building of source) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    cachedBuildings.push({
      id: building.id,
      height: building.height,
      pts: building.pts,
      ...ringBounds(building.pts),
    });
  }
  return cachedBuildings;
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

function distToRing(x: number, z: number, pts: number[]): number {
  const ring = openRing(pts);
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

export interface ClearanceHit {
  id: number;
  inside: boolean;
  distance: number;
  height: number;
}

export function viewpointClearance(viewpoint: Viewpoint, pad = 8): ClearanceHit | null {
  const x = viewpoint.position[0];
  const y = viewpoint.position[1];
  const z = viewpoint.position[2];
  let worst: ClearanceHit | null = null;
  for (const building of clearanceBuildings()) {
    if (x < building.minX - pad || x > building.maxX + pad || z < building.minZ - pad || z > building.maxZ + pad) continue;
    const inside = pointInRing(x, z, building.pts);
    const distance = inside ? 0 : distToRing(x, z, building.pts);
    if (!inside && distance > pad) continue;
    if (y > building.height + 2) continue;
    const hit = { id: building.id, inside, distance, height: building.height };
    if (!worst || hit.distance < worst.distance) worst = hit;
  }
  void CITY;
  return worst;
}

export function clearanceHeightAt(x: number, z: number, pad = 8): number {
  let need = 6;
  for (const building of clearanceBuildings()) {
    if (x < building.minX - pad || x > building.maxX + pad || z < building.minZ - pad || z > building.maxZ + pad) continue;
    const inside = pointInRing(x, z, building.pts);
    const distance = inside ? 0 : distToRing(x, z, building.pts);
    if (!inside && distance > pad) continue;
    need = Math.max(need, building.height + 3);
  }
  return need;
}

export function allViewpointsClear(viewpoints: Viewpoint[], pad = 8): Array<{ id: string; hit: ClearanceHit }> {
  const blocked: Array<{ id: string; hit: ClearanceHit }> = [];
  for (const viewpoint of viewpoints) {
    const hit = viewpointClearance(viewpoint, pad);
    if (hit) blocked.push({ id: viewpoint.id, hit });
  }
  return blocked;
}

export function viewpointLookBlocked(viewpoint: Viewpoint, distance = 42): ClearanceHit | null {
  const dx = viewpoint.target[0] - viewpoint.position[0];
  const dz = viewpoint.target[2] - viewpoint.position[2];
  const len = Math.hypot(dx, dz) || 1;
  const probe: Viewpoint = {
    ...viewpoint,
    position: [
      viewpoint.position[0] + (dx / len) * distance,
      viewpoint.position[1],
      viewpoint.position[2] + (dz / len) * distance,
    ],
  };
  return viewpointClearance(probe, 4);
}
