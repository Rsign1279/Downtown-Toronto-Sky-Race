import type { CityCircuit } from "../world/cityData";

export interface TrackPoint {
  x: number;
  z: number;
}

export interface TrackSample {
  index: number;
  distance: number;
  lateral: number;
  heading: number;
  x: number;
  z: number;
}

export function linePoints(circuit: CityCircuit): TrackPoint[] {
  const points: TrackPoint[] = [];
  for (let i = 0; i < circuit.line.length; i += 2) {
    points.push({ x: circuit.line[i]!, z: circuit.line[i + 1]! });
  }
  if (points.length > 1) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (first.x === last.x && first.z === last.z) points.pop();
  }
  return points;
}

export function wrapAngle(angle: number): number {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
}

export function sampleTrack(points: TrackPoint[], x: number, z: number, hint = 0): TrackSample {
  const count = points.length;
  let best = hint % count;
  let bestDist = Infinity;
  const start = hint > 0 ? hint - 8 : 0;
  const span = hint > 0 ? 28 : count;
  for (let look = 0; look < span; look++) {
    const index = (start + look + count) % count;
    const point = points[index]!;
    const dist = Math.hypot(point.x - x, point.z - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  }
  const point = points[best]!;
  const next = points[(best + 1) % count]!;
  const heading = Math.atan2(next.x - point.x, next.z - point.z);
  const tx = Math.sin(heading);
  const tz = Math.cos(heading);
  const lateral = (x - point.x) * tz - (z - point.z) * tx;
  let distance = 0;
  for (let i = 0; i < best; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    distance += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return { index: best, distance, lateral, heading, x: point.x, z: point.z };
}

export function pointBehind(points: TrackPoint[], distance: number): TrackSample {
  const count = points.length;
  let remaining = distance;
  let index = 0;
  while (remaining > 0) {
    const prev = (index - 1 + count) % count;
    const a = points[index]!;
    const b = points[prev]!;
    const step = Math.hypot(a.x - b.x, a.z - b.z);
    if (step >= remaining) {
      const t = remaining / (step || 1);
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const heading = Math.atan2(a.x - b.x, a.z - b.z);
      return { index: prev, distance: 0, lateral: 0, heading, x, z };
    }
    remaining -= step;
    index = prev;
  }
  const point = points[0]!;
  const next = points[1]!;
  return {
    index: 0,
    distance: 0,
    lateral: 0,
    heading: Math.atan2(next.x - point.x, next.z - point.z),
    x: point.x,
    z: point.z,
  };
}

export function poseBefore(points: TrackPoint[], lineIndex: number, backMeters: number): { x: number; z: number; yaw: number } {
  const count = points.length;
  if (backMeters < 0) return poseAhead(points, lineIndex, -backMeters);
  let remaining = backMeters;
  let index = ((lineIndex % count) + count) % count;
  while (remaining > 0) {
    const prev = (index - 1 + count) % count;
    const a = points[index]!;
    const b = points[prev]!;
    const step = Math.hypot(a.x - b.x, a.z - b.z) || 1;
    if (step >= remaining) {
      const t = remaining / step;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      return { x, z, yaw: Math.atan2(a.x - b.x, a.z - b.z) };
    }
    remaining -= step;
    index = prev;
  }
  const point = points[index]!;
  const next = points[(index + 1) % count]!;
  return { x: point.x, z: point.z, yaw: Math.atan2(next.x - point.x, next.z - point.z) };
}

export function poseAhead(points: TrackPoint[], lineIndex: number, aheadMeters: number): { x: number; z: number; yaw: number } {
  const count = points.length;
  let remaining = aheadMeters;
  let index = ((lineIndex % count) + count) % count;
  while (remaining > 0) {
    const next = (index + 1) % count;
    const a = points[index]!;
    const b = points[next]!;
    const step = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    if (step >= remaining) {
      const t = remaining / step;
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        yaw: Math.atan2(b.x - a.x, b.z - a.z),
      };
    }
    remaining -= step;
    index = next;
  }
  const point = points[index]!;
  const next = points[(index + 1) % count]!;
  return { x: point.x, z: point.z, yaw: Math.atan2(next.x - point.x, next.z - point.z) };
}

export function gridSlot(points: TrackPoint[], slot: number): { x: number; z: number; yaw: number } {
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1.7 : 1.7;
  const behind = pointBehind(points, 36 + row * 12);
  const rightX = Math.cos(behind.heading);
  const rightZ = -Math.sin(behind.heading);
  return {
    x: behind.x + rightX * side,
    z: behind.z + rightZ * side,
    yaw: behind.heading,
  };
}

export function sectorForCheckpoint(checkpoint: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(2, Math.floor((checkpoint / total) * 3));
}
