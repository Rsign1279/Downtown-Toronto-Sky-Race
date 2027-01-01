import { CITY } from "../../world/cityData";
import { inChaseCorridor, insideBuildingFootprint } from "../dressing/exclusion";
import { distToSegment, polylineLength, samplePolyline, yawOffset } from "../dressing/geom";
import { DressingRng } from "../dressing/rng";
import type { Placement } from "../dressing/types";
import { isWet } from "../dressing/waterfront";

export interface Person {
  x: number;
  z: number;
  yaw: number;
  role: "spectator" | "sidewalk" | "waterfront";
  scale: number;
  phase: number;
  shirt: number;
}

const shirts = [0xe73839, 0x14818b, 0xffb632, 0x394fb5, 0xece8db, 0x803a79, 0x242939];

function nearLine(x: number, z: number, pts: number[], radius: number): boolean {
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!, az = pts[i + 1]!, bx = pts[i + 2]!, bz = pts[i + 3]!;
    if (x < Math.min(ax, bx) - radius || x > Math.max(ax, bx) + radius ||
        z < Math.min(az, bz) - radius || z > Math.max(az, bz) + radius) continue;
    if (distToSegment(x, z, ax, az, bx, bz) <= radius) return true;
  }
  return false;
}

export function planCrowd(anchors: Placement[]): Person[] {
  const people: Person[] = [];
  const rng = new DressingRng(1976);
  function add(x: number, z: number, yaw: number, role: Person["role"]) {
    if (insideBuildingFootprint(x, z) || isWet(x, z)) return;
    // Check every road at junctions. The closest centreline can be the narrower street.
    if (CITY.roads.some(road => nearLine(x, z, road.pts, road.width / 2 + 1))) return;
    // The outer barrier offset is 6.15 m. Leave room for outstretched arms too.
    if (CITY.circuits.some(c => nearLine(x, z, c.line, 7.6)) || inChaseCorridor(x, z, 5.2)) return;
    if (people.some(p => Math.hypot(p.x - x, p.z - z) < 1.1)) return;
    people.push({ x, z, role, yaw: yaw + rng.signed() * 0.22, scale: rng.range(0.91, 1.09),
      phase: rng.range(0, 2 * Math.PI), shirt: shirts[rng.int(0, shirts.length - 1)]! });
  }

  // The dressing anchors face the track. Form short banks two rows deep behind them.
  for (let i = 0; i < anchors.length; i += 10) {
    const { x, z, yaw } = anchors[i]!;
    for (const back of [3, 4.6]) {
      for (const across of [-2.6, -1.3, 0, 1.3, 2.6]) {
        const p = yawOffset(x - Math.sin(yaw) * back, z - Math.cos(yaw) * back, yaw, 1, across);
        add(p.x, p.z, yaw, "spectator");
      }
    }
  }

  for (const road of CITY.roads) {
    const quay = road.name.startsWith("Queens Quay");
    if (!quay && !/^(Front Street|Bremner Boulevard|Bay Street|Harbour Street)/.test(road.name)) continue;
    const length = polylineLength(road.pts);
    for (let d = 5; d < length; d += quay ? 22 : 45) {
      const { x, z, yaw } = samplePolyline(road.pts, d)!;
      const p = yawOffset(x, z, yaw, rng.next() < 0.5 ? -1 : 1, road.width / 2 + 1.8);
      add(p.x, p.z, yaw + (rng.next() < 0.5 ? Math.PI : 0), quay ? "waterfront" : "sidewalk");
    }
  }
  return people;
}
