import { VISUAL_BOUNDS } from "./types";

export function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function inVisualBounds(x: number, z: number, pad = 0): boolean {
  return (
    x >= VISUAL_BOUNDS.minX - pad &&
    x <= VISUAL_BOUNDS.maxX + pad &&
    z >= VISUAL_BOUNDS.minZ - pad &&
    z <= VISUAL_BOUNDS.maxZ + pad
  );
}

export function polylineLength(pts: number[]): number {
  let length = 0;
  for (let i = 0; i < pts.length - 2; i += 2) {
    length += Math.hypot(pts[i + 2]! - pts[i]!, pts[i + 3]! - pts[i + 1]!);
  }
  return length;
}

export function samplePolyline(pts: number[], distance: number): { x: number; z: number; yaw: number } | null {
  if (pts.length < 4) return null;
  let remaining = Math.max(0, distance);
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    if (remaining <= len) {
      const t = remaining / len;
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw: Math.atan2(bx - ax, bz - az) };
    }
    remaining -= len;
  }
  const ax = pts[pts.length - 4]!;
  const az = pts[pts.length - 3]!;
  const bx = pts[pts.length - 2]!;
  const bz = pts[pts.length - 1]!;
  return { x: bx, z: bz, yaw: Math.atan2(bx - ax, bz - az) };
}

export function pointInRing(x: number, z: number, pts: number[]): boolean {
  let inside = false;
  const count = pts.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const xi = pts[i * 2]!;
    const zi = pts[i * 2 + 1]!;
    const xj = pts[j * 2]!;
    const zj = pts[j * 2 + 1]!;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function ringCentroid(pts: number[]): { x: number; z: number } {
  let x = 0;
  let z = 0;
  const count = Math.max(1, pts.length / 2);
  for (let i = 0; i < pts.length; i += 2) {
    x += pts[i]!;
    z += pts[i + 1]!;
  }
  return { x: x / count, z: z / count };
}

export function ringBounds(pts: number[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]!);
    maxX = Math.max(maxX, pts[i]!);
    minZ = Math.min(minZ, pts[i + 1]!);
    maxZ = Math.max(maxZ, pts[i + 1]!);
  }
  return { minX, maxX, minZ, maxZ };
}

export function yawOffset(x: number, z: number, yaw: number, side: number, dist: number): { x: number; z: number } {
  const nx = Math.cos(yaw) * side;
  const nz = -Math.sin(yaw) * side;
  return { x: x + nx * dist, z: z + nz * dist };
}
