import { CITY } from "../../world/cityData";
import { CITY_BOUNDS } from "../../world/cityWorld";

/**
 * Light that reaches the street after hitting something else first, measured around one spot.
 * Rays walk a height map of the city. A wall or a patch of road only gives light back where the sun
 * really gets to it, so the result follows the hour, the street direction, and the blocks nearby.
 */

type Triple = [number, number, number];

const CELL = 5;
const WIDTH = Math.ceil((CITY_BOUNDS.maxX - CITY_BOUNDS.minX) / CELL);
const DEPTH = Math.ceil((CITY_BOUNDS.maxZ - CITY_BOUNDS.minZ) / CELL);
const AROUND = 24;
const SIGHT = 96;
/** Asphalt and sidewalk together. */
const FLOOR: Triple = [0.25, 0.24, 0.22];

export interface Relief {
  height(x: number, z: number): number;
  /** Share of each colour the wall here throws back. */
  albedo(x: number, z: number): Triple;
  /** True under the raised expressway, which hides the sky and sun but lets light in from the sides. */
  covered?(x: number, z: number): boolean;
}

const DECK_HEIGHT = 7.5;
const DECK_HALF_WIDTH = 11;

const WALLS: Triple[] = [
  [0.58, 0.52, 0.44],
  [0.36, 0.38, 0.39],
  [0.54, 0.33, 0.23],
];

let city: Relief | null = null;

/** Every building outline drawn into a five metre grid, once. */
export function cityRelief(): Relief {
  if (city) return city;
  const heights = new Float32Array(WIDTH * DEPTH);
  const kinds = new Uint8Array(WIDTH * DEPTH);
  for (const building of CITY.buildings) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    const pts = building.pts;
    const n = pts.length / 2;
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < n; i++) {
      low = Math.min(low, pts[i * 2 + 1]!);
      high = Math.max(high, pts[i * 2 + 1]!);
    }
    const kind = building.height >= 68 || building.kind === "office" || building.kind === "hotel"
      ? 1
      : building.kind === "apartments" || building.kind === "residential" || building.kind === "house" ? 2 : 0;
    const first = Math.max(0, Math.floor((low - CITY_BOUNDS.minZ) / CELL));
    const last = Math.min(DEPTH - 1, Math.floor((high - CITY_BOUNDS.minZ) / CELL));
    for (let row = first; row <= last; row++) {
      const z = CITY_BOUNDS.minZ + (row + 0.5) * CELL;
      const cuts: number[] = [];
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const zi = pts[i * 2 + 1]!;
        const zj = pts[j * 2 + 1]!;
        if (zi > z === zj > z) continue;
        cuts.push(pts[i * 2]! + ((pts[j * 2]! - pts[i * 2]!) * (z - zi)) / (zj - zi));
      }
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2) {
        const from = Math.max(0, Math.round((cuts[c]! - CITY_BOUNDS.minX) / CELL));
        const to = Math.min(WIDTH, Math.round((cuts[c + 1]! - CITY_BOUNDS.minX) / CELL));
        for (let col = from; col < to; col++) {
          const at = row * WIDTH + col;
          if (building.height <= heights[at]!) continue;
          heights[at] = building.height;
          kinds[at] = kind;
        }
      }
    }
  }
  const decks = new Uint8Array(WIDTH * DEPTH);
  for (const line of CITY.gardiner) {
    for (let i = 0; i + 3 < line.length; i += 2) {
      const dx = line[i + 2]! - line[i]!;
      const dz = line[i + 3]! - line[i + 1]!;
      const length = Math.hypot(dx, dz) || 1;
      for (let along = 0; along <= length; along += CELL / 2) {
        for (let side = -DECK_HALF_WIDTH; side <= DECK_HALF_WIDTH; side += CELL / 2) {
          const col = Math.floor((line[i]! + (dx * along - dz * side) / length - CITY_BOUNDS.minX) / CELL);
          const row = Math.floor((line[i + 1]! + (dz * along + dx * side) / length - CITY_BOUNDS.minZ) / CELL);
          if (col >= 0 && row >= 0 && col < WIDTH && row < DEPTH) decks[row * WIDTH + col] = 1;
        }
      }
    }
  }
  const at = (x: number, z: number): number => {
    const col = Math.floor((x - CITY_BOUNDS.minX) / CELL);
    const row = Math.floor((z - CITY_BOUNDS.minZ) / CELL);
    return col < 0 || row < 0 || col >= WIDTH || row >= DEPTH ? -1 : row * WIDTH + col;
  };
  city = {
    height: (x, z) => {
      const i = at(x, z);
      return i < 0 ? 0 : heights[i]!;
    },
    albedo: (x, z) => {
      const i = at(x, z);
      return WALLS[i < 0 ? 0 : kinds[i]!]!;
    },
    covered: (x, z) => {
      const i = at(x, z);
      return i >= 0 && decks[i] === 1;
    },
  };
  return city;
}

export interface BounceLight {
  /** Direct sun, colour times strength, and the unit vector toward it. */
  sun: Triple;
  toSun: { x: number; y: number; z: number };
  /** Light a flat open surface gets from the whole sky. */
  sky: Triple;
}

export interface Bounce {
  /** Light arriving on a surface that faces +x, -x, +z, -z, and straight up. */
  east: Triple;
  west: Triple;
  north: Triple;
  south: Triple;
  up: Triple;
  /** Light the ground sends up. A wall sees half of it. */
  floor: Triple;
  /** Share of the sky left open to flat ground and to a wall. */
  openUp: number;
  openSide: number;
  /** Share of the nearby ground in direct sun. */
  litGround: number;
}

function reachesSun(relief: Relief, x: number, y: number, z: number, sun: BounceLight["toSun"]): boolean {
  if (sun.y <= 0.02) return false;
  const flat = Math.hypot(sun.x, sun.z);
  if (flat < 1e-3) return true;
  const climb = sun.y / flat;
  const deck = (DECK_HEIGHT - y) / climb;
  if (deck > 0 && relief.covered?.(x + (sun.x / flat) * deck, z + (sun.z / flat) * deck)) return false;
  // No tower here is taller than 300 m, so the walk can stop once the ray clears that.
  const far = Math.min(520, (300 - y) / climb);
  for (let d = 7; d < far; d += 7) {
    if (relief.height(x + (sun.x / flat) * d, z + (sun.z / flat) * d) > y + climb * d) return false;
  }
  return true;
}

export function measureBounce(relief: Relief, x: number, z: number, light: BounceLight): Bounce {
  const { sun, sky, toSun } = light;
  const faces: Triple[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const up: Triple = [0, 0, 0];
  let openUp = 0;
  let openSide = 0;
  const slice = (Math.PI * 2) / AROUND;
  for (let i = 0; i < AROUND; i++) {
    const a = (i + 0.5) * slice;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    let hit = 0;
    for (let d = 5; d <= SIGHT && !hit; d += 3) if (relief.height(x + dx * d, z + dz * d) > 3) hit = d;
    if (!hit) {
      openUp += 1 / AROUND;
      openSide += 1 / AROUND;
      continue;
    }
    const wx = x + dx * hit;
    const wz = z + dz * hit;
    const height = relief.height(wx, wz);
    // Which way the wall faces, from where the solid cells are around the hit.
    let nx = 0;
    let nz = 0;
    for (let k = 0; k < 8; k++) {
      const b = (k * Math.PI) / 4;
      if (relief.height(wx + Math.cos(b) * 6, wz + Math.sin(b) * 6) > 3) continue;
      nx += Math.cos(b);
      nz += Math.sin(b);
    }
    let length = Math.hypot(nx, nz);
    if (length < 0.1 || nx * dx + nz * dz > 0) {
      nx = -dx;
      nz = -dz;
      length = 1;
    }
    nx /= length;
    nz /= length;
    const facing = Math.max(0, nx * toSun.x + nz * toSun.z);
    const albedo = relief.albedo(wx, wz);
    const top = Math.atan2(height, hit);
    openUp += Math.cos(top) ** 2 / AROUND;
    openSide += (1 - (2 / Math.PI) * (top + Math.sin(top) * Math.cos(top))) / AROUND;
    let under = 0;
    for (let band = 0; band < 3; band++) {
      const over = (top * (band + 1)) / 3;
      const middle = Math.tan((under + over) / 2) * hit;
      const lit = facing > 0 && reachesSun(relief, wx + nx * 6, middle, wz + nz * 6, toSun) ? facing : 0;
      const side = 0.5 * (over + Math.sin(over) * Math.cos(over) - under - Math.sin(under) * Math.cos(under));
      const flat = 0.5 * (Math.sin(over) ** 2 - Math.sin(under) ** 2);
      for (let c = 0; c < 3; c++) {
        const glow = (albedo[c]! * (sun[c]! * lit + sky[c]! * 0.25)) / Math.PI;
        faces[0]![c]! += glow * Math.max(0, dx) * slice * side;
        faces[1]![c]! += glow * Math.max(0, -dx) * slice * side;
        faces[2]![c]! += glow * Math.max(0, dz) * slice * side;
        faces[3]![c]! += glow * Math.max(0, -dz) * slice * side;
        up[c]! += glow * slice * flat;
      }
      under = over;
    }
  }
  let ground = 0;
  let litGround = 0;
  for (let row = -2; row <= 2; row++) {
    for (let col = -2; col <= 2; col++) {
      const gx = x + col * 9;
      const gz = z + row * 9;
      if (relief.height(gx, gz) > 3) continue;
      ground += 1;
      if (reachesSun(relief, gx, 0.2, gz, toSun)) litGround += 1;
    }
  }
  litGround /= Math.max(1, ground);
  if (relief.covered?.(x, z)) {
    openUp *= 0.22;
    openSide *= 0.5;
  }
  // Light keeps bouncing between walls. Each round is weaker, and more of it escapes where the sky is open.
  const again = 1 / (1 - 0.38 * (1 - openUp));
  const floor = FLOOR.map((share, c) => share * (sun[c]! * Math.max(0, toSun.y) * litGround + sky[c]! * openUp) * again) as Triple;
  const gain = (value: Triple): Triple => value.map((v) => v * again) as Triple;
  return {
    east: gain(faces[0]!),
    west: gain(faces[1]!),
    north: gain(faces[2]!),
    south: gain(faces[3]!),
    up: gain(up),
    floor,
    openUp,
    openSide,
    litGround,
  };
}
