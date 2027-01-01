import { CITY, type CityRoad } from "../world/cityData";

/** A nominal Toronto lane. Road widths in the city data are multiples of it. */
export const LANE_METERS = 3.15;
/** How far from an intersection braking and launch marks start. */
export const APPROACH_METERS = 16;

/** One straight piece of road. Left is the side of the positive normal, and edge is the signed distance to an intersection. */
export interface RoadPiece {
  left0: [number, number];
  right0: [number, number];
  left1: [number, number];
  right1: [number, number];
  ux: number;
  uz: number;
  along0: number;
  along1: number;
  /** -1 where the way runs against the street it continues, so wear stays continuous. */
  sign: 1 | -1;
  stations: Array<{ f: number; edge: number }>;
}

interface Segment {
  road: number;
  s0: number;
  length: number;
  ux: number;
  uz: number;
  half: number;
  quad: [number, number][];
}

type Interval = [number, number];

function cleanPoints(pts: number[]): number[] {
  const out = [pts[0]!, pts[1]!];
  for (let i = 2; i < pts.length; i += 2) {
    const last = out.length;
    if (Math.hypot(pts[i]! - out[last - 2]!, pts[i + 1]! - out[last - 1]!) < 0.2) continue;
    out.push(pts[i]!, pts[i + 1]!);
  }
  return out;
}

function lengthOf(pts: number[]): number {
  let sum = 0;
  for (let i = 2; i < pts.length; i += 2) sum += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
  return sum;
}

interface Link {
  road: number;
  atStart: boolean;
}

/** Ways that continue each other end to end, so wear does not restart at every map split. */
function linkEnds(lines: number[][], roads: CityRoad[]): Map<string, Link> {
  const ends = new Map<string, Array<Link & { dx: number; dz: number }>>();
  lines.forEach((pts, road) => {
    if (pts.length < 4) return;
    const n = pts.length;
    for (const atStart of [true, false]) {
      const [x, z, nx, nz] = atStart
        ? [pts[0]!, pts[1]!, pts[2]!, pts[3]!]
        : [pts[n - 2]!, pts[n - 1]!, pts[n - 4]!, pts[n - 3]!];
      const len = Math.hypot(nx - x, nz - z);
      const key = `${x.toFixed(1)},${z.toFixed(1)}`;
      const list = ends.get(key) ?? [];
      list.push({ road, atStart, dx: (nx - x) / len, dz: (nz - z) / len });
      ends.set(key, list);
    }
  });
  const links = new Map<string, Link>();
  for (const list of ends.values()) {
    const pairs: Array<{ a: Link; b: Link; score: number }> = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (a.road === b.road || roads[a.road]!.width !== roads[b.road]!.width) continue;
        const straight = -(a.dx * b.dx + a.dz * b.dz);
        if (straight > 0.82) pairs.push({ a, b, score: straight });
      }
    }
    pairs.sort((p, q) => q.score - p.score);
    for (const { a, b } of pairs) {
      const ka = `${a.road}|${a.atStart}`;
      const kb = `${b.road}|${b.atStart}`;
      if (links.has(ka) || links.has(kb)) continue;
      links.set(ka, b);
      links.set(kb, a);
    }
  }
  return links;
}

/** Sutherland Hodgman clip of two convex quads. */
function clipConvex(subject: [number, number][], clip: [number, number][]): [number, number][] {
  let area = 0;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const wind = area < 0 ? -1 : 1;
  let out = subject;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (p: [number, number]) => wind * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const next: [number, number][] = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k]!;
      const q = out[(k + 1) % out.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    out = next;
  }
  return out;
}

function mergeIntervals(list: Interval[], length: number): Interval[] {
  const padded = list.map(([a, b]): Interval => [Math.max(0, a - 0.8), Math.min(length, b + 0.8)]).sort((p, q) => p[0] - q[0]);
  const out: Interval[] = [];
  for (const item of padded) {
    const last = out[out.length - 1];
    if (last && item[0] - last[1] < 5) last[1] = Math.max(last[1], item[1]);
    else out.push([...item]);
  }
  return out;
}

/** Positive outside intersections, negative inside, clamped to the range the shader needs. */
export function junctionEdge(s: number, intervals: readonly Interval[]): number {
  let edge = APPROACH_METERS;
  for (const [a, b] of intervals) {
    if (s >= a && s <= b) return -Math.min(3, s - a, b - s);
    edge = Math.min(edge, s < a ? a - s : s - b);
  }
  return edge;
}

/** Every distance where junctionEdge changes slope, so vertex interpolation reproduces it exactly. */
function junctionStops(intervals: readonly Interval[], length: number): number[] {
  const stops: number[] = [];
  let free = 0;
  intervals.forEach(([a, b], index) => {
    stops.push(a, b);
    if (b - a > 6) stops.push(a + 3, b - 3);
    else stops.push((a + b) / 2);
    const room = index === 0 ? Infinity : a - free;
    if (room > APPROACH_METERS * 2) {
      stops.push(a - APPROACH_METERS);
      if (index > 0) stops.push(free + APPROACH_METERS);
    } else stops.push((a + free) / 2);
    free = b;
  });
  if (intervals.length > 0) stops.push(free + APPROACH_METERS);
  return stops.filter((s) => s > 0.01 && s < length - 0.01);
}

export function buildRoadSpace(roads: CityRoad[]): RoadPiece[][] {
  const lines = roads.map((road) => cleanPoints(road.pts));
  const lengths = lines.map(lengthOf);
  const links = linkEnds(lines, roads);

  // Walk each street once so distance and side stay continuous across its ways.
  const origin: Array<{ along: number; sign: 1 | -1 } | undefined> = roads.map(() => undefined);
  roads.forEach((_, start) => {
    if (origin[start]) return;
    origin[start] = { along: (start * 137.31) % 900, sign: 1 };
    const queue = [start];
    while (queue.length > 0) {
      const id = queue.pop()!;
      const own = origin[id]!;
      for (const atStart of [true, false]) {
        const link = links.get(`${id}|${atStart}`);
        if (!link || origin[link.road]) continue;
        const along = own.along + (atStart ? 0 : own.sign * lengths[id]!);
        const sign = (link.atStart !== atStart ? own.sign : -own.sign) as 1 | -1;
        origin[link.road] = { sign, along: link.atStart ? along : along - sign * lengths[link.road]! };
        queue.push(link.road);
      }
    }
  });

  const segments: Segment[] = [];
  const perRoad: Segment[][] = roads.map(() => []);
  lines.forEach((pts, road) => {
    const half = roads[road]!.width * 0.5;
    const dirs: [number, number][] = [];
    for (let i = 0; i < pts.length - 2; i += 2) {
      const len = Math.hypot(pts[i + 2]! - pts[i]!, pts[i + 3]! - pts[i + 1]!);
      dirs.push([(pts[i + 2]! - pts[i]!) / len, (pts[i + 3]! - pts[i + 1]!) / len]);
    }
    if (dirs.length === 0) return;
    // Direction of travel just past each end and the room there, taken from the way that continues the street.
    const beyond = (atStart: boolean): { dir: [number, number]; length: number } | null => {
      const link = links.get(`${road}|${atStart}`);
      if (!link) return null;
      const other = lines[link.road]!;
      const n = other.length;
      const from = link.atStart ? [other[0]!, other[1]!] : [other[n - 2]!, other[n - 1]!];
      const to = link.atStart ? [other[2]!, other[3]!] : [other[n - 4]!, other[n - 3]!];
      const len = Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!);
      const flip = atStart ? -1 : 1;
      return { dir: [(flip * (to[0]! - from[0]!)) / len, (flip * (to[1]! - from[1]!)) / len], length: len };
    };
    const before = beyond(true);
    const after = beyond(false);
    let s0 = 0;
    for (let i = 0; i < dirs.length; i++) {
      const [ux, uz] = dirs[i]!;
      const ax = pts[i * 2]!;
      const az = pts[i * 2 + 1]!;
      const bx = pts[i * 2 + 2]!;
      const bz = pts[i * 2 + 3]!;
      const length = Math.hypot(bx - ax, bz - az);
      // How far the left corner slides along the road so neighbouring pieces share an edge.
      const slide = (other: [number, number] | null | undefined, neighbour: number) => {
        if (!other) return 0;
        const cross = ux * other[1] - uz * other[0];
        const dot = ux * other[0] + uz * other[1];
        const shift = (cross / (1 + Math.max(-0.99, dot))) * half;
        return Math.abs(shift) < 0.45 * Math.min(length, neighbour) ? shift : 0;
      };
      const neighbourLength = (k: number) => Math.hypot(pts[k * 2 + 2]! - pts[k * 2]!, pts[k * 2 + 3]! - pts[k * 2 + 1]!);
      const start = i > 0 ? slide(dirs[i - 1], neighbourLength(i - 1)) : slide(before?.dir, before?.length ?? 0);
      const end = i < dirs.length - 1 ? slide(dirs[i + 1], neighbourLength(i + 1)) : slide(after?.dir, after?.length ?? 0);
      const nx = -uz * half;
      const nz = ux * half;
      const segment: Segment = {
        road, s0, length, ux, uz, half,
        quad: [
          [ax + nx - ux * start, az + nz - uz * start],
          [bx + nx - ux * end, bz + nz - uz * end],
          [bx - nx + ux * end, bz - nz + uz * end],
          [ax - nx + ux * start, az - nz + uz * start],
        ],
      };
      s0 += length;
      segments.push(segment);
      perRoad[road]!.push(segment);
    }
  });

  const CELL = 40;
  const grid = new Map<string, number[]>();
  const bounds = (segment: Segment) => {
    const xs = segment.quad.map((p) => p[0]);
    const zs = segment.quad.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const;
  };
  const boxes = segments.map(bounds);
  boxes.forEach(([x0, z0, x1, z1], index) => {
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
        const key = `${x},${z}`;
        const list = grid.get(key);
        if (list) list.push(index);
        else grid.set(key, [index]);
      }
    }
  });

  const crossings: Interval[][] = roads.map(() => []);
  segments.forEach((segment, index) => {
    const near = new Set<number>();
    const [x0, z0, x1, z1] = boxes[index]!;
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
        for (const other of grid.get(`${x},${z}`) ?? []) near.add(other);
      }
    }
    const continues = [links.get(`${segment.road}|true`)?.road, links.get(`${segment.road}|false`)?.road];
    const [l0, l1, r1, r0] = segment.quad as [[number, number], [number, number], [number, number], [number, number]];
    for (const id of near) {
      const other = segments[id]!;
      if (other.road === segment.road || continues.includes(other.road)) continue;
      const box = boxes[id]!;
      if (box[0] > x1 || box[2] < x0 || box[1] > z1 || box[3] < z0) continue;
      const shape = clipConvex(segment.quad, other.quad);
      if (shape.length < 3) continue;
      let low = 1;
      let high = 0;
      for (const [x, z] of shape) {
        // Fraction along the piece, measured between its two possibly slanted ends.
        const across = ((x - l0[0]) * -segment.uz + (z - l0[1]) * segment.ux) / (segment.half * 2) + 1;
        const at = (left: [number, number], right: [number, number]) =>
          [right[0] + (left[0] - right[0]) * across, right[1] + (left[1] - right[1]) * across] as const;
        const a = at(l0, r0);
        const b = at(l1, r1);
        const span = (b[0] - a[0]) * segment.ux + (b[1] - a[1]) * segment.uz;
        const f = ((x - a[0]) * segment.ux + (z - a[1]) * segment.uz) / Math.max(0.01, span);
        low = Math.min(low, f);
        high = Math.max(high, f);
      }
      if (high - low < 1e-4) continue;
      crossings[segment.road]!.push([
        segment.s0 + Math.max(0, low) * segment.length,
        segment.s0 + Math.min(1, high) * segment.length,
      ]);
    }
  });

  return perRoad.map((list, road) => {
    const length = lengths[road]!;
    const intervals = mergeIntervals(crossings[road]!, length);
    const stops = junctionStops(intervals, length);
    const { along, sign } = origin[road]!;
    return list.map((segment) => {
      const end = segment.s0 + segment.length;
      const inside = stops.filter((s) => s > segment.s0 + 0.01 && s < end - 0.01);
      const all = [...new Set([segment.s0, ...inside.sort((a, b) => a - b), end])];
      const [left0, left1, right1, right0] = segment.quad as [[number, number], [number, number], [number, number], [number, number]];
      return {
        left0, left1, right0, right1,
        ux: segment.ux,
        uz: segment.uz,
        along0: along + sign * segment.s0,
        along1: along + sign * end,
        sign,
        stations: all.map((s) => ({ f: (s - segment.s0) / segment.length, edge: junctionEdge(s, intervals) })),
      };
    });
  });
}

let city: RoadPiece[][] | null = null;

/** Road space for every road in the city, in the order of CITY.roads. */
export function cityRoadSpace(): RoadPiece[][] {
  city ??= buildRoadSpace(CITY.roads);
  return city;
}

/** Point on a piece. f runs along it, side runs from -1 on the right edge to 1 on the left. */
export function pieceAt(piece: RoadPiece, f: number, side: number): [number, number] {
  const t = (side + 1) / 2;
  const lx = piece.left0[0] + (piece.left1[0] - piece.left0[0]) * f;
  const lz = piece.left0[1] + (piece.left1[1] - piece.left0[1]) * f;
  const rx = piece.right0[0] + (piece.right1[0] - piece.right0[0]) * f;
  const rz = piece.right0[1] + (piece.right1[1] - piece.right0[1]) * f;
  return [rx + (lx - rx) * t, rz + (lz - rz) * t];
}

export function pieceEdge(piece: RoadPiece, f: number): number {
  const { stations } = piece;
  for (let i = 1; i < stations.length; i++) {
    const a = stations[i - 1]!;
    const b = stations[i]!;
    if (f <= b.f) return a.edge + ((b.edge - a.edge) * (f - a.f)) / Math.max(1e-6, b.f - a.f);
  }
  return stations[stations.length - 1]!.edge;
}

export function laneCount(width: number): number {
  return Math.max(1, Math.round(width / LANE_METERS));
}
