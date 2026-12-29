import { CITY } from "../../world/cityData";
import { distToSegment } from "./geom";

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
