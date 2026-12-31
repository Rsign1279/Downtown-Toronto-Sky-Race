import { CITY, type CityRoad } from "../../world/cityData";

export type LampType = "led" | "cobra" | "heritage";
export const LAMP_TYPES: readonly LampType[] = ["led", "cobra", "heritage"];

export interface LampSpot {
  type: LampType;
  street: string;
  /** Foot of the pole. */
  x: number;
  z: number;
  /** The arm points along (sin yaw, cos yaw), which is towards the road. */
  yaw: number;
  scale: number;
  /** Middle of the lens. */
  headX: number;
  headY: number;
  headZ: number;
}

export interface PointObstacle {
  x: number;
  z: number;
  r: number;
}

/** Lens centre in fixture space at scale 1: height, and reach towards the road. */
export const LAMP_HEAD: Record<LampType, { y: number; reach: number }> = {
  led: { y: 9.12, reach: 2.76 },
  cobra: { y: 9.08, reach: 2.68 },
  heritage: { y: 4, reach: 0 },
};

/** Clear distance from any asphalt edge to the middle of a pole. */
export const CURB_CLEARANCE = 0.55;
const SETBACKS = [0.75, 1.15, 1.6, 2.0, 2.5];
const CORNER_CLEARANCE = 2.6;
const BUILDING_CLEARANCE = 0.55;
/** Barriers sit up to 6.15 m from the racing line and the dressing stream's concrete blocks reach 0.5 m further out. */
export const CIRCUIT_CLEARANCE = 7.1;
const DECK_HALF = 9.4;
const WALK_STEP = 1.5;

const LED_STREETS = new Set([
  "Bay Street",
  "King Street West",
  "Queens Quay West",
  "Queens Quay East",
  "University Avenue",
  "Yonge Street",
]);

/** Old Town streets with post lamps, and how far north (z) the lamps run on each. */
const HERITAGE_STREETS = new Map([
  ["Front Street East", 905],
  ["King Street East", 905],
  ["Church Street", 905],
  ["Jarvis Street", 690],
  ["Wellington Street East", 905],
  ["Colborne Street", 905],
  ["Market Street", 905],
  ["Scott Street", 905],
  ["Toronto Street", 905],
  ["Court Street", 905],
  ["The Esplanade", 905],
]);
const OLD_TOWN = { minX: 285, maxX: 1235 };

const MAIN_KINDS = new Set(["primary", "secondary"]);
const SKIP_KINDS = new Set(["motorway", "motorway_link"]);

export function lampTypeFor(street: string, x: number, z: number): LampType {
  if (x > OLD_TOWN.minX && x < OLD_TOWN.maxX && z < (HERITAGE_STREETS.get(street) ?? -Infinity)) return "heritage";
  return LED_STREETS.has(street) ? "led" : "cobra";
}

interface Segment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ux: number;
  uz: number;
  len: number;
  half: number;
  name: string;
  kind: string;
}

class Grid<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}

  private key(cx: number, cz: number): number {
    return (cx + 4096) * 8192 + (cz + 4096);
  }

  add(minX: number, minZ: number, maxX: number, maxZ: number, item: T): void {
    const s = this.size;
    for (let cx = Math.floor(minX / s); cx <= Math.floor(maxX / s); cx++) {
      for (let cz = Math.floor(minZ / s); cz <= Math.floor(maxZ / s); cz++) {
        const key = this.key(cx, cz);
        const list = this.cells.get(key);
        if (list) list.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  at(x: number, z: number): readonly T[] {
    return this.cells.get(this.key(Math.floor(x / this.size), Math.floor(z / this.size))) ?? [];
  }
}

function segmentDistance(x: number, z: number, s: Segment): number {
  const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.ux + (z - s.az) * s.uz));
  const dx = x - s.ax - s.ux * t;
  const dz = z - s.az - s.uz * t;
  return Math.sqrt(dx * dx + dz * dz);
}

function segmentsOf(pts: number[], half: number, name: string, kind: string): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    out.push({ ax, az, bx, bz, ux: (bx - ax) / len, uz: (bz - az) / len, len, half, name, kind });
  }
  return out;
}

function addSegment(grid: Grid<Segment>, s: Segment, pad: number): void {
  grid.add(Math.min(s.ax, s.bx) - pad, Math.min(s.az, s.bz) - pad, Math.max(s.ax, s.bx) + pad, Math.max(s.az, s.bz) + pad, s);
}

interface Footprint {
  pts: number[];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function footprintOf(pts: number[]): Footprint {
  const out = { pts, minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (let i = 0; i + 1 < pts.length; i += 2) {
    out.minX = Math.min(out.minX, pts[i]!);
    out.maxX = Math.max(out.maxX, pts[i]!);
    out.minZ = Math.min(out.minZ, pts[i + 1]!);
    out.maxZ = Math.max(out.maxZ, pts[i + 1]!);
  }
  return out;
}

/** True when the point is inside the ring or closer than `clear` to its edge. */
function hitsFootprint(shape: Footprint, x: number, z: number, clear: number): boolean {
  if (x < shape.minX - clear || x > shape.maxX + clear || z < shape.minZ - clear || z > shape.maxZ + clear) return false;
  const pts = shape.pts;
  let inside = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2]!;
    const zi = pts[i * 2 + 1]!;
    const xj = pts[j * 2]!;
    const zj = pts[j * 2 + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const dx = xj - xi;
    const dz = zj - zi;
    const len2 = dx * dx + dz * dz;
    const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / len2));
    const ex = x - xi - dx * t;
    const ez = z - zi - dz * t;
    if (ex * ex + ez * ez < clear * clear) return true;
  }
  return inside;
}

interface SiteIndex {
  roads: Grid<Segment>;
  buildings: Grid<Footprint>;
  circuits: Grid<Segment>;
  decks: Grid<Segment>;
  points: Grid<PointObstacle>;
  shore: number[];
  shoreMaxZ: number;
  slips: Footprint[];
}

const ROAD_PAD = 3.2;

function buildIndex(obstacles: readonly PointObstacle[]): SiteIndex {
  const roads = new Grid<Segment>(24);
  for (const road of CITY.roads) {
    for (const s of segmentsOf(road.pts, road.width / 2, road.name, road.kind)) addSegment(roads, s, s.half + ROAD_PAD);
  }
  const buildings = new Grid<Footprint>(24);
  for (const building of CITY.buildings) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    const shape = footprintOf(building.pts);
    buildings.add(shape.minX - 1, shape.minZ - 1, shape.maxX + 1, shape.maxZ + 1, shape);
  }
  const circuits = new Grid<Segment>(24);
  for (const circuit of CITY.circuits) {
    for (const s of segmentsOf(circuit.line, 0, circuit.id, "circuit")) addSegment(circuits, s, CIRCUIT_CLEARANCE);
  }
  const decks = new Grid<Segment>(24);
  const points = new Grid<PointObstacle>(24);
  const addPoint = (point: PointObstacle) => points.add(point.x - point.r, point.z - point.r, point.x + point.r, point.z + point.r, point);
  for (const pts of CITY.gardiner) {
    for (const s of segmentsOf(pts, DECK_HALF, "", "deck")) {
      addSegment(decks, s, DECK_HALF);
      const steps = Math.max(1, Math.floor(s.len / 26));
      for (let i = 0; i <= steps; i++) {
        const t = (s.len * i) / steps;
        for (const side of [-5.2, 5.2]) addPoint({ x: s.ax + s.ux * t - s.uz * side, z: s.az + s.uz * t + s.ux * side, r: 1.7 });
      }
    }
  }
  for (const sign of CITY.signs) addPoint({ x: sign.x, z: sign.z, r: 1.4 });
  for (const obstacle of obstacles) addPoint(obstacle);
  return { roads, buildings, circuits, decks, points, shore: CITY.water.shoreline, shoreMaxZ: footprintOf(CITY.water.shoreline).maxZ, slips: CITY.water.slips.map(footprintOf) };
}

function inWater(index: SiteIndex, x: number, z: number): boolean {
  if (z > index.shoreMaxZ + 1) return false;
  const shore = index.shore;
  for (let i = 0; i + 3 < shore.length; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    if (x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && Math.abs(bx - ax) > 1e-6) {
      const edge = az + ((bz - az) * (x - ax)) / (bx - ax);
      if (z < edge + 0.8) return true;
    }
  }
  return index.slips.some((slip) => hitsFootprint(slip, x, z, 0.8));
}

/** A pole foot must be off every carriageway, clear of side street corners, buildings, water, barriers and posts. */
function footIsClear(index: SiteIndex, x: number, z: number, ux: number, uz: number): boolean {
  for (const s of index.roads.at(x, z)) {
    const d = segmentDistance(x, z, s);
    if (d < s.half + CURB_CLEARANCE) return false;
    if (Math.abs(s.ux * ux + s.uz * uz) < 0.85 && d < s.half + CORNER_CLEARANCE) return false;
  }
  for (const s of index.circuits.at(x, z)) if (segmentDistance(x, z, s) < CIRCUIT_CLEARANCE) return false;
  for (const p of index.points.at(x, z)) if ((p.x - x) ** 2 + (p.z - z) ** 2 < p.r * p.r) return false;
  for (const b of index.buildings.at(x, z)) if (hitsFootprint(b, x, z, BUILDING_CLEARANCE)) return false;
  return !inWater(index, x, z);
}

/** True when the ground beyond this curb is a median, with the street's other carriageway behind it. */
function facesOwnCarriageway(index: SiteIndex, s: Segment, x: number, z: number, nx: number, nz: number): boolean {
  if (!s.name) return false;
  for (let d = 0.5; d <= 22; d += 1.5) {
    const px = x + nx * d;
    const pz = z + nz * d;
    for (const other of index.roads.at(px, pz)) {
      if (other.name !== s.name || Math.abs(other.ux * s.ux + other.uz * s.uz) < 0.85) continue;
      if (segmentDistance(px, pz, other) < other.half) return true;
    }
  }
  return false;
}

interface Way {
  pts: number[];
  half: number;
  road: CityRoad;
}

/** Joins the short map ways of one street into long runs so spacing carries across them. */
function chainStreets(): Segment[][] {
  const byStreet = new Map<string, Way[]>();
  for (const road of CITY.roads) {
    if (SKIP_KINDS.has(road.kind)) continue;
    if (!road.name && road.kind.endsWith("_link")) continue;
    const id = road.name || `way-${road.id}`;
    const list = byStreet.get(id);
    const way = { pts: road.pts, half: road.width / 2, road };
    if (list) list.push(way);
    else byStreet.set(id, [way]);
  }
  const chains: Segment[][] = [];
  const near = (ax: number, az: number, bx: number, bz: number) => Math.abs(ax - bx) < 0.05 && Math.abs(az - bz) < 0.05;
  const toSegments = (way: Way, reversed: boolean): Segment[] => {
    const pts = way.pts;
    if (!reversed) return segmentsOf(pts, way.half, way.road.name, way.road.kind);
    const flipped: number[] = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) flipped.push(pts[i]!, pts[i + 1]!);
    return segmentsOf(flipped, way.half, way.road.name, way.road.kind);
  };
  for (const ways of byStreet.values()) {
    const open = new Set(ways);
    for (const seed of ways) {
      if (!open.delete(seed)) continue;
      let chain = toSegments(seed, false);
      if (chain.length === 0) continue;
      for (const forward of [true, false]) {
        for (;;) {
          const end = forward ? chain[chain.length - 1]! : chain[0]!;
          const ex = forward ? end.bx : end.ax;
          const ez = forward ? end.bz : end.az;
          let best: Segment[] | null = null;
          let bestWay: Way | null = null;
          let bestDot = 0.5;
          for (const way of open) {
            const last = way.pts.length - 2;
            const atStart = near(way.pts[0]!, way.pts[1]!, ex, ez);
            const atEnd = near(way.pts[last]!, way.pts[last + 1]!, ex, ez);
            if (!atStart && !atEnd) continue;
            const next = toSegments(way, forward ? !atStart : !atEnd);
            const join = forward ? next[0] : next[next.length - 1];
            if (!join) continue;
            const dot = join.ux * end.ux + join.uz * end.uz;
            if (dot > bestDot) {
              bestDot = dot;
              best = next;
              bestWay = way;
            }
          }
          if (!best || !bestWay) break;
          open.delete(bestWay);
          chain = forward ? chain.concat(best) : best.concat(chain);
        }
      }
      chains.push(chain);
    }
  }
  return chains;
}

function hash01(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const SPACING: Record<LampType, number> = { led: 34, cobra: 35, heritage: 21 };

export function spacingFor(type: LampType): number {
  return SPACING[type];
}

export function computeLampPlan(obstacles: readonly PointObstacle[] = []): LampSpot[] {
  const index = buildIndex(obstacles);
  const chains = chainStreets();
  const rank = (chain: Segment[]) => (lampTypeFor(chain[0]!.name, chain[0]!.ax, chain[0]!.az) === "heritage" ? 0 : MAIN_KINDS.has(chain[0]!.kind) ? 1 : 2);
  const ordered = chains
    .map((chain, order) => ({ chain, order, rank: rank(chain) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  const spots: LampSpot[] = [];
  const placed = new Grid<LampSpot>(30);

  const crowded = (type: LampType, x: number, z: number, yaw: number, spacing: number): boolean => {
    for (const other of placed.at(x, z)) {
      const d = Math.hypot(other.x - x, other.z - z);
      if (d < (type === "heritage" && other.type === "heritage" ? 7.5 : 11)) return true;
      if (d < spacing * 0.68 && Math.cos(other.yaw - yaw) > 0.5) return true;
    }
    return false;
  };

  const tryPlace = (s: Segment, t: number, side: number, type: LampType): boolean => {
    const nx = -s.uz * side;
    const nz = s.ux * side;
    const cx = s.ax + s.ux * t;
    const cz = s.az + s.uz * t;
    const spacing = SPACING[type];
    const yaw = Math.atan2(-nx, -nz);
    for (const setback of SETBACKS) {
      const x = cx + nx * (s.half + setback);
      const z = cz + nz * (s.half + setback);
      if (!footIsClear(index, x, z, s.ux, s.uz)) continue;
      if (setback === SETBACKS[0] && crowded(type, x, z, yaw, spacing)) return false;
      if (facesOwnCarriageway(index, s, x, z, nx, nz)) return false;
      if (crowded(type, x, z, yaw, spacing)) return false;
      const small = type !== "heritage" && !MAIN_KINDS.has(s.kind);
      let scale = small ? 0.86 : 1;
      const head = LAMP_HEAD[type];
      const hx = x - nx * head.reach * scale;
      const hz = z - nz * head.reach * scale;
      const underDeck = (px: number, pz: number) => index.decks.at(px, pz).some((deck) => segmentDistance(px, pz, deck) < DECK_HALF);
      if (type !== "heritage" && (underDeck(x, z) || underDeck(hx, hz))) scale = 0.74;
      // A short arm set far back would light the sidewalk instead of the road.
      if (type !== "heritage" && head.reach * scale < setback + 0.25) return false;
      const spot: LampSpot = {
        type,
        street: s.name,
        x,
        z,
        yaw,
        scale,
        headX: x - nx * head.reach * scale,
        headY: head.y * scale,
        headZ: z - nz * head.reach * scale,
      };
      spots.push(spot);
      const reach = SPACING.cobra * 0.7;
      placed.add(x - reach, z - reach, x + reach, z + reach, spot);
      return true;
    }
    return false;
  };

  for (const { chain } of ordered) {
    const first = chain[0]!;
    const seed = hash01(first.name || `${first.ax},${first.az}`);
    const preferred = seed < 0.5 ? 1 : -1;
    // Distance walked since the last pole on each side. The offsets stagger the two sides of a street.
    let left = Infinity;
    let right = Infinity;
    for (const s of chain) {
      const type = lampTypeFor(s.name, (s.ax + s.bx) / 2, (s.az + s.bz) / 2);
      const spacing = SPACING[type];
      if (left === Infinity) {
        left = spacing * 0.8;
        right = type === "heritage" ? spacing * 0.8 : spacing * 0.3;
      }
      const both = type === "heritage" || MAIN_KINDS.has(s.kind) || s.half >= 6;
      const step = Math.min(WALK_STEP, s.len);
      // Quiet streets light one side, and cross over only when that side has no room.
      const patience = both ? 1 : 1.6;
      for (let t = step / 2; t < s.len; t += WALK_STEP) {
        left += step;
        right += step;
        if (left >= spacing && (both || preferred === 1 || right >= spacing * patience) && tryPlace(s, t, 1, type)) {
          left = 0;
          if (!both) right = 0;
        }
        if (right >= spacing && (both || preferred === -1 || left >= spacing * patience) && tryPlace(s, t, -1, type)) {
          right = 0;
          if (!both) left = 0;
        }
      }
    }
  }
  return spots;
}

let cached: { key: string; spots: LampSpot[] } | null = null;

/** The plan depends only on the map, so every scene build after the first reuses it. */
export function lampPlan(obstacles: readonly PointObstacle[] = []): LampSpot[] {
  const first = obstacles[0];
  const key = `${obstacles.length}:${first ? `${first.x},${first.z}` : ""}`;
  if (cached?.key !== key) cached = { key, spots: computeLampPlan(obstacles) };
  return cached.spots;
}
