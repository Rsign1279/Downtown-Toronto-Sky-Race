import * as THREE from "three";
import { clamp01 } from "./noise";

/** Linear albedo of weathered downtown asphalt before wear is layered on. */
export const ROAD_ALBEDO: [number, number, number] = [0.128, 0.126, 0.121];
/** The wear tile covers four lanes, so its joint cracks land on lane joints. */
export const WEAR_METERS = 12.6;
export const GRAIN_METERS = 1.6;
export const MACRO_METERS = 74;
/** Direction of the downtown street grid, used where streets cross. */
export const GRID_ANGLE = (17.418 * Math.PI) / 180;

/** Cloud tone between which cracks fade in. Areas below it stay sound. */
export const CRACK_MASK: [number, number] = [0.42, 0.54];
/** Length of street that can hold one utility cut, and how many of those stretches have one. */
export const PATCH_CELL = 19;
export const PATCH_SHARE = 0.62;

/** Paint loss on sound ground, and how much more tired areas add. */
/** Sun and weather leave open asphalt this dull. */
export const ROAD_ROUGH = 0.94;
/** How much smoother the tyres leave their path, and how wide that path is either side of its middle. */
export const WHEEL_POLISH = 0.34;
export const WHEEL_WIDTH = 0.23;
export const PAINT_LOSS: [number, number] = [0.2, 0.3];

const WEAR_SIZE = 1024;
const GRAIN_SIZE = 512;
const IRON_SIZE = 512;

export interface RoadPixels {
  size: number;
  data: Uint8Array;
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise, several octaves, stretched to fill 0 to 1. */
function tileNoise(size: number, first: number, octaves: number, gain: number, rand: () => number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  for (let o = 0, cells = first; o < octaves && cells <= size; o++, cells *= 2, amp *= gain) {
    const lattice = Float32Array.from({ length: cells * cells }, rand);
    const at = new Int32Array(size);
    const weight = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const p = (i * cells) / size;
      at[i] = Math.floor(p);
      const f = p - at[i]!;
      weight[i] = f * f * (3 - 2 * f);
    }
    for (let y = 0; y < size; y++) {
      const row0 = at[y]! * cells;
      const row1 = ((at[y]! + 1) % cells) * cells;
      const wy = weight[y]!;
      for (let x = 0; x < size; x++) {
        const c0 = at[x]!;
        const c1 = (c0 + 1) % cells;
        const wx = weight[x]!;
        const top = lattice[row0 + c0]! + (lattice[row0 + c1]! - lattice[row0 + c0]!) * wx;
        const low = lattice[row1 + c0]! + (lattice[row1 + c1]! - lattice[row1 + c0]!) * wx;
        out[y * size + x]! += (top + (low - top) * wy) * amp;
      }
    }
  }
  let min = Infinity;
  let max = -Infinity;
  for (const value of out) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! - min) / (max - min);
  return out;
}

/**
 * Cracks and their repairs for one tile, four lanes wide and as long.
 * Red is open cracks, green is tar seal, blue is alligator cracking, alpha is cloudy tone noise.
 */
export function bakeRoadWear(size = WEAR_SIZE): RoadPixels {
  const rand = random(4711);
  const data = new Uint8Array(size * size * 4);
  const unit = size / 1024;

  const dot = (x: number, y: number, radius: number, strength: number, channel: number) => {
    const reach = Math.ceil(radius + 1);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const px = Math.round(x) + dx;
        const py = Math.round(y) + dy;
        const value = clamp01(radius + 0.5 - Math.hypot(px - x, py - y)) * strength * 255;
        const i = ((((py % size) + size) % size) * size + (((px % size) + size) % size)) * 4 + channel;
        if (value > data[i]!) data[i] = value;
      }
    }
  };

  /** Jagged walk from one point to another. Ends can wrap around the tile. */
  const crack = (x0: number, y0: number, x1: number, y1: number, jag: number, sealed: number, depth = 0) => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(2, Math.round(length / ((sealed > 0 ? 17 : 8) * unit)));
    let points: [number, number][] = [];
    const nx = -(y1 - y0) / length;
    const ny = (x1 - x0) / length;
    let drift = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ease = Math.min(1, Math.min(t, 1 - t) * 6);
      drift = drift * 0.93 + (rand() - 0.5) * jag * (sealed > 0 ? 1 : 0.6);
      const off = (drift + (rand() - 0.5) * jag * (sealed > 0 ? 0.3 : 0.55)) * ease;
      points.push([x0 + (x1 - x0) * t + nx * off, y0 + (y1 - y0) * t + ny * off]);
    }
    // Poured tar rounds off the corners of the crack it covers.
    for (let pass = 0; pass < (sealed > 0 ? 2 : 0); pass++) {
      const smooth: [number, number][] = [points[0]!];
      for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1]!;
        const [bx, by] = points[i]!;
        smooth.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      smooth.push(points[points.length - 1]!);
      points = smooth;
    }
    let width = 0.3 + rand() * 0.4;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1]!;
      const [bx, by] = points[i]!;
      width = Math.min(depth > 0 ? 0.6 : 1, Math.max(0.1, width + (rand() - 0.5) * 0.35));
      const t = i / points.length;
      const tar = sealed > 0 && t > 0.03 && t < sealed;
      const count = Math.ceil(Math.hypot(bx - ax, by - ay) / (0.7 * unit));
      for (let k = 0; k < count; k++) {
        const f = k / count;
        const x = ax + (bx - ax) * f;
        const y = ay + (by - ay) * f;
        // The tar band is poured by hand, so it swells and narrows.
        if (tar) dot(x, y, (2.5 + 0.9 * Math.sin((i + f) * 0.31 + x0) + 0.5 * Math.sin((i + f) * 0.83)) * unit, 0.9, 1);
        else if (k % 2 === 0) dot(x, y, width * unit, 0.55 + rand() * 0.45, 0);
      }
      if (!tar && depth < 2 && rand() < (sealed > 0 ? 0.03 : 0.07)) {
        const angle = Math.atan2(by - ay, bx - ax) + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.9);
        const reach = (25 + rand() * 90) * unit;
        crack(bx, by, bx + Math.cos(angle) * reach, by + Math.sin(angle) * reach, 9 * unit, 0, depth + 1);
      }
    }
  };

  // Joints between paving lanes open first. Each covers only part of the tile.
  const lane = size / 4;
  for (let k = 0; k < 4; k++) {
    const y = k * lane + (rand() - 0.5) * 10 * unit;
    const from = rand() * size;
    const length = size * (0.45 + rand() * 0.35);
    crack(from, y, from + length, y + (rand() - 0.5) * 12 * unit, 7 * unit, k % 2 === 0 ? 0.95 : 0);
  }
  // Thermal cracks run from kerb to kerb, seldom straight.
  for (let k = 0; k < 3; k++) {
    const x = ((k + 0.2 + rand() * 0.6) / 3) * size;
    const from = k === 0 ? 0 : rand() * size;
    const length = k === 0 ? size : size * (0.35 + rand() * 0.4);
    crack(x, from, x + (rand() - 0.5) * 90 * unit, from + length, 20 * unit, k === 0 ? 0.9 : k === 1 ? 0.5 : 0);
  }
  // Wandering fatigue cracks in the lanes.
  for (let k = 0; k < 9; k++) {
    const x = rand() * size;
    const y = rand() * size;
    const angle = (rand() - 0.5) * 1.5 + (rand() < 0.3 ? Math.PI / 2 : 0);
    const length = (110 + rand() * 260) * unit;
    crack(x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length, 16 * unit, k % 4 === 1 ? 0.85 : 0);
  }

  // Alligator cracking is a fine polygon net. The shader only lets it show in tired areas.
  const cells = 48;
  const jitter = Float32Array.from({ length: cells * cells * 2 }, rand);
  const fine = tileNoise(size / 2, 4, 7, 0.62, rand);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const cy = Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const wobble = fine[(y >> 1) * (size >> 1) + (x >> 1)]!;
      data[i + 3] = Math.round(wobble * 255);
      const gx = (x / size) * cells + (wobble - 0.5) * 2;
      const cx = Math.floor(gx);
      let first = 9;
      let second = 9;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = (((cy + dy + cells) % cells) * cells + ((cx + dx + cells) % cells)) * 2;
          const ox = cx + dx + jitter[c]! - gx;
          const oy = cy + dy + jitter[c + 1]! - gy;
          const d = ox * ox + oy * oy;
          if (d < first) {
            second = first;
            first = d;
          } else if (d < second) second = d;
        }
      }
      data[i + 2] = Math.round(clamp01(1 - (Math.sqrt(second) - Math.sqrt(first)) / 0.085) * 255);
    }
  }
  return { size, data };
}

/** Stones in binder. Red is tone with a mean near one half, green and blue are slope, alpha is stone height. */
export function bakeRoadGrain(size = GRAIN_SIZE): RoadPixels {
  const rand = random(2203);
  const cells = Math.round(GRAIN_METERS / 0.0105);
  const stones = new Float32Array(cells * cells * 4);
  for (let i = 0; i < stones.length; i += 4) {
    stones[i] = rand();
    stones[i + 1] = rand();
    const pick = rand();
    // Mostly grey crushed limestone and granite, with a few pale chips and dark ones.
    stones[i + 2] = pick > 0.96 ? 1.5 + rand() * 0.6 : pick < 0.25 ? 0.5 + rand() * 0.2 : 0.8 + rand() * 0.45;
    stones[i + 3] = 0.34 + rand() * 0.34;
  }
  const height = new Float32Array(size * size);
  const tone = new Float32Array(size * size);
  let sum = 0;
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const cy = Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const cx = Math.floor(gx);
      let best = 0;
      let colour = 0.62;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = (((cy + dy + cells) % cells) * cells + ((cx + dx + cells) % cells)) * 4;
          const ox = cx + dx + stones[c]! - gx;
          const oy = cy + dy + stones[c + 1]! - gy;
          const dome = 1 - (ox * ox + oy * oy) / (stones[c + 3]! * stones[c + 3]!);
          if (dome > best) {
            best = dome;
            colour = 0.62 + (stones[c + 2]! - 0.62) * Math.min(1, dome * 3);
          }
        }
      }
      const i = y * size + x;
      height[i] = Math.min(1, best * 1.6);
      tone[i] = colour;
      sum += colour;
    }
  }
  const scale = 127.5 / (sum / tone.length);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const right = height[y * size + ((x + 1) % size)]! - height[y * size + ((x + size - 1) % size)]!;
      const down = height[((y + 1) % size) * size + x]! - height[((y + size - 1) % size) * size + x]!;
      data[i * 4] = Math.min(255, tone[i]! * scale);
      data[i * 4 + 1] = Math.round(127.5 - right * 60);
      data[i * 4 + 2] = Math.round(127.5 - down * 60);
      data[i * 4 + 3] = Math.round(height[i]! * 255);
    }
  }
  return { size, data };
}

/** Cast iron: sewer cover, hydro cover, catch basin grate, water valve, one per quarter. Slope, tone, coverage. */
export function bakeRoadIron(size = IRON_SIZE): RoadPixels {
  const tile = size / 2;
  const data = new Uint8Array(size * size * 4);
  const soft = 2.5 / tile;
  const step = (edge: number, value: number) => clamp01((value - edge) / soft + 0.5);
  /** Height 0 to 1 and coverage for a point in -0.5 to 0.5. */
  const shape = (kind: number, x: number, y: number): [number, number] => {
    const r = Math.hypot(x, y) * 2.16;
    const a = Math.atan2(y, x);
    if (kind === 2) {
      const ax = Math.abs(x) * 2.16;
      const ay = Math.abs(y) * 2.16;
      const box = Math.max(ax, ay);
      const cover = 1 - step(0.98, box);
      if (box > 0.86) return [0.8, cover];
      // Slots set crosswise to the street, so bicycle wheels do not drop in.
      const slot = Math.abs(((x * 2.16 + 1) * 4.5) % 1 - 0.5) * 2;
      const spine = step(0.07, Math.abs(ay)) * step(0.05, Math.abs(ay - 0.46));
      return [1 - step(0.42, slot) * spine, cover];
    }
    const cover = 1 - step(0.98, r);
    if (r > 0.86) return [0.85, cover];
    const gap = step(0.03, Math.abs(r - 0.85));
    if (kind === 3) return [Math.min(gap, 0.45 + 0.5 * step(0.12, Math.abs(r - 0.35))), cover];
    if (kind === 1) {
      const ring = Math.abs(((r * 4.2) % 1) - 0.5) * 2;
      const spoke = Math.abs((((a / (Math.PI * 2)) * (r > 0.5 ? 24 : 12) + 30) % 1) - 0.5) * 2;
      return [Math.min(gap, 0.35 + 0.6 * step(0.35, ring) * step(0.28, spoke)), cover];
    }
    // Raised studs on a square grid, a plain band, and two pick holes.
    const stud = Math.max(Math.abs(((x * 2.16 * 6 + 20) % 1) - 0.5), Math.abs(((y * 2.16 * 6 + 20) % 1) - 0.5)) * 2;
    const hole = step(0.055, Math.hypot(Math.abs(x) * 2.16 - 0.55, y * 2.16));
    const band = r > 0.64 && r < 0.74 ? 0.9 : 0.35 + 0.6 * (1 - step(0.62, stud));
    return [Math.min(gap, hole, band), cover];
  };
  const height = new Float32Array(size * size);
  const covered = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const kind = (x >= tile ? 1 : 0) + (y >= tile ? 2 : 0);
      const [h, cover] = shape(kind, ((x % tile) + 0.5) / tile - 0.5, ((y % tile) + 0.5) / tile - 0.5);
      height[y * size + x] = h;
      covered[y * size + x] = cover;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const cover = covered[i]!;
      const sx = height[y * size + Math.min(size - 1, x + 1)]! - height[y * size + Math.max(0, x - 1)]!;
      const sy = height[Math.min(size - 1, y + 1) * size + x]! - height[Math.max(0, y - 1) * size + x]!;
      data[i * 4] = Math.round(127.5 - sx * 110 * cover);
      data[i * 4 + 1] = Math.round(127.5 - sy * 110 * cover);
      data[i * 4 + 2] = Math.round((0.12 + 0.88 * height[i]!) * 255);
      data[i * 4 + 3] = Math.round(cover * 255);
    }
  }
  return { size, data };
}

export function roadTexture(pixels: RoadPixels, anisotropy: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(pixels.data, pixels.size, pixels.size);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.userData.shared = true;
  texture.needsUpdate = true;
  return texture;
}

let baked: RoadPixels | null = null;

/** The crack tile, baked once and shared by the texture and the CPU side of the wear maths. */
export function roadWearPixels(): RoadPixels {
  baked ??= bakeRoadWear();
  return baked;
}
