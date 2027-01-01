/**
 * Cloud shapes worked out once on the CPU. Plain numbers, no three.js, so tests can measure them.
 * The sky is a tile of distinct heaps. Each one is a cluster of bubbles standing on a shared flat base.
 */

/** Width of one tile of sky, metres. It repeats only far beyond the haze. */
export const CLOUD_TILE = 26000;
/** Height of the flat bases and the tallest top above them, metres. */
export const CLOUD_BASE = 1250;
export const CLOUD_DEPTH = 1500;

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CloudHeap {
  x: number;
  z: number;
  radius: number;
  bubbles: Array<{ x: number; z: number; y: number; r: number }>;
}

/** Scatters heaps of many sizes with clear gaps between them. Most are small, a few tower. */
export function cloudHeaps(seed = 11): CloudHeap[] {
  const rand = random(seed);
  const heaps: CloudHeap[] = [];
  const wrapped = (a: number, b: number) => {
    const d = Math.abs(a - b);
    return Math.min(d, CLOUD_TILE - d);
  };
  for (let tries = 0; tries < 5200 && heaps.length < 300; tries++) {
    const big = rand();
    const radius = heaps.length < 34 ? 700 + big * 600 : 160 + big * big * 560;
    const x = rand() * CLOUD_TILE;
    const z = rand() * CLOUD_TILE;
    if (heaps.some((h) => Math.hypot(wrapped(h.x, x), wrapped(h.z, z)) < (h.radius + radius) * 1.06 + 140)) continue;
    const stretch = 0.6 + rand() * 0.35;
    const turn = rand() * Math.PI;
    const bubbles: CloudHeap["bubbles"] = [];
    const count = Math.round(12 + (radius / 1300) * 44);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const out = Math.sqrt(rand()) * 0.86;
      const along = Math.cos(a) * out * radius;
      const across = Math.sin(a) * out * radius * stretch;
      // Bubbles shrink toward the rim. A few near the middle climb, so the top is a cluster of towers, not a cone.
      const size = radius * (0.4 - 0.22 * out) * (0.6 + rand() * 0.75);
      const climb = rand();
      bubbles.push({
        x: along * Math.cos(turn) - across * Math.sin(turn),
        z: along * Math.sin(turn) + across * Math.cos(turn),
        y: radius * (out < 0.6 ? 0.06 + 0.52 * climb * climb : 0.1 * climb),
        r: size,
      });
    }
    heaps.push({ x, z, radius, bubbles });
  }
  return heaps;
}

function valueNoise(size: number, cells: number, rand: () => number): Float32Array {
  const grid = Float32Array.from({ length: cells * cells }, rand);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells;
      const v = (y / size) * cells;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
      const fx = smooth(u - x0);
      const fy = smooth(v - y0);
      const at = (i: number, j: number) => grid[(j % cells) * cells + (i % cells)]!;
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
      out[y * size + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}

function fbm(size: number, cells: number, octaves: number, seed: number): Float32Array {
  const rand = random(seed);
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves && cells <= size; o++, cells *= 2, amplitude *= 0.5) {
    const layer = valueNoise(size, cells, rand);
    for (let i = 0; i < out.length; i++) out[i]! += layer[i]! * amplitude;
    total += amplitude;
  }
  let low = Infinity;
  let high = -Infinity;
  for (const value of out) {
    low = Math.min(low, value / total);
    high = Math.max(high, value / total);
  }
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! / total - low) / (high - low);
  return out;
}

/** One texel holds cloud top height, two independent billow layers for overcast, and fine grain. */
export function cloudMap(size: number): Uint8Array {
  const tops = new Float32Array(size * size);
  const texel = CLOUD_TILE / size;
  for (const heap of cloudHeaps()) {
    for (const bubble of heap.bubbles) {
      const cx = (heap.x + bubble.x) / texel;
      const cz = (heap.z + bubble.z) / texel;
      const reach = Math.ceil(bubble.r / texel);
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const px = Math.floor(cx) + dx;
          const pz = Math.floor(cz) + dz;
          const d = Math.hypot(px + 0.5 - cx, pz + 0.5 - cz) * texel;
          if (d >= bubble.r) continue;
          const height = bubble.y + Math.sqrt(bubble.r * bubble.r - d * d);
          const at = (((pz % size) + size) % size) * size + (((px % size) + size) % size);
          if (height > tops[at]!) tops[at] = height;
        }
      }
    }
  }
  const layers = [fbm(size, 8, 6, 3), fbm(size, 20, 5, 7), fbm(size, 64, 4, 19)];
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < tops.length; i++) {
    data[i * 4] = Math.min(255, Math.round((tops[i]! / CLOUD_DEPTH) * 255));
    for (let c = 0; c < 3; c++) data[i * 4 + 1 + c] = Math.round(layers[c]![i]! * 255);
  }
  return data;
}

/** Tiling cauliflower noise: inverted cell distance over three octaves. 1 is the crown of a puff. */
export function billowNoise(size: number): Uint8Array {
  const rand = random(5);
  const out = new Float32Array(size ** 3);
  for (const [cells, weight] of [[4, 0.58], [8, 0.28], [16, 0.14]] as const) {
    const points = Float32Array.from({ length: cells ** 3 * 3 }, rand);
    const scale = cells / size;
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const px = (x + 0.5) * scale;
          const py = (y + 0.5) * scale;
          const pz = (z + 0.5) * scale;
          const ix = Math.floor(px);
          const iy = Math.floor(py);
          const iz = Math.floor(pz);
          let best = 9;
          for (let k = -1; k <= 1; k++) {
            for (let j = -1; j <= 1; j++) {
              for (let i = -1; i <= 1; i++) {
                const a = (ix + i + cells) % cells;
                const b = (iy + j + cells) % cells;
                const c = (iz + k + cells) % cells;
                const at = ((c * cells + b) * cells + a) * 3;
                const dx = ix + i + points[at]! - px;
                const dy = iy + j + points[at + 1]! - py;
                const dz = iz + k + points[at + 2]! - pz;
                const d = dx * dx + dy * dy + dz * dz;
                if (d < best) best = d;
              }
            }
          }
          out[(z * size + y) * size + x]! += weight * Math.max(0, 1 - best);
        }
      }
    }
  }
  return Uint8Array.from(out, (value) => Math.round(Math.min(1, value) * 255));
}
