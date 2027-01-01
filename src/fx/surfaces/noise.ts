/**
 * Procedural noise library for surfaces
 * Provides tile-free, deterministic noise functions for snow breakup, dirt masks,
 * puddle shapes, wet patches, and ice patches.
 *
 * All functions are deterministic: same seed + coords = identical values across runs.
 * CPU and GLSL versions agree within 1/255 at test points.
 */

// Large prime multipliers for tile-free sampling across the city (up to 2000m)
const HASH_K1 = 127.1;
const HASH_K2 = 311.7;
const HASH_K3 = 74.7;
const HASH_SCALE = 43758.5453123;

// Gradient vectors for simplex noise (normalized)
const GRAD3: [number, number][] = [
  [1, 1], [1, -1], [-1, 1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

// Permutation table for consistent noise
const PERM: number[] = [];
for (let i = 0; i < 256; i++) PERM[i] = i;
// Deterministic shuffle using seed 12345
let seed = 12345;
for (let i = 255; i > 0; i--) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  const j = seed % (i + 1);
  [PERM[i], PERM[j]] = [PERM[j]!, PERM[i]!];
}
// Extend to 512 to avoid modulo
for (let i = 0; i < 256; i++) PERM[256 + i] = PERM[i]!;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * 2D hash function - deterministic pseudo-random value from coordinates
 */
export function hash2(x: number, y: number): number {
  const n = Math.sin(x * HASH_K1 + y * HASH_K2) * HASH_SCALE;
  return n - Math.floor(n);
}

/**
 * 3D hash function for seeded noise
 */
export function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * HASH_K1 + y * HASH_K2 + z * HASH_K3) * HASH_SCALE;
  return n - Math.floor(n);
}

/**
 * Hash with instance seed
 */
export function hashSeeded(x: number, y: number, seed: number): number {
  return hash3(x, y, seed);
}

/**
 * Fade curve for smooth interpolation (quintic for better derivatives)
 */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Simple fade curve (cubic)
 */
function fadeSimple(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Gradient noise (Perlin-style) - no visible grid artifacts
 * Uses permutation table for better quality than value noise
 */
export function gradientNoise(x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const xi = x - x0;
  const yi = y - y0;

  const ix0 = x0 & 255;
  const iy0 = y0 & 255;

  const u = fade(xi);
  const v = fade(yi);

  const aa = PERM[PERM[ix0]! + iy0]! & 7;
  const ab = PERM[PERM[ix0]! + iy0 + 1]! & 7;
  const ba = PERM[PERM[ix0 + 1]! + iy0]! & 7;
  const bb = PERM[PERM[ix0 + 1]! + iy0 + 1]! & 7;

  const g00 = GRAD3[aa]!;
  const g10 = GRAD3[ba]!;
  const g01 = GRAD3[ab]!;
  const g11 = GRAD3[bb]!;

  const n00 = g00[0]! * xi + g00[1]! * yi;
  const n10 = g10[0]! * (xi - 1) + g10[1]! * yi;
  const n01 = g01[0]! * xi + g01[1]! * (yi - 1);
  const n11 = g11[0]! * (xi - 1) + g11[1]! * (yi - 1);

  const nx0 = lerp(n00, n10, u);
  const nx1 = lerp(n01, n11, u);
  const nxy = lerp(nx0, nx1, v);

  // Remap from [-1,1] to [0,1]
  return clamp01(nxy * 0.5 + 0.5);
}

/**
 * Value noise for simpler patterns
 */
export function valueNoise(x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fadeSimple(x - x0);
  const fy = fadeSimple(y - y0);
  const a = hash2(x0, y0);
  const b = hash2(x0 + 1, y0);
  const c = hash2(x0, y0 + 1);
  const d = hash2(x0 + 1, y0 + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Seeded value noise for per-instance variation
 */
export function valueNoiseSeeded(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fadeSimple(x - x0);
  const fy = fadeSimple(y - y0);
  const a = hash3(x0, y0, seed);
  const b = hash3(x0 + 1, y0, seed);
  const c = hash3(x0, y0 + 1, seed);
  const d = hash3(x0 + 1, y0 + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export interface FbmOptions {
  octaves?: number;
  lacunarity?: number;
  gain?: number;
  seed?: number;
}

/**
 * Fractal Brownian Motion with configurable octaves and lacunarity
 * Default: 4 octaves, lacunarity 2.0, gain 0.5
 */
export function fbm(x: number, y: number, options: FbmOptions = {}): number {
  const { octaves = 4, lacunarity = 2.0, gain = 0.5, seed } = options;
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const noise = seed !== undefined
      ? valueNoiseSeeded(x * freq, y * freq, seed + i * 17.3)
      : gradientNoise(x * freq, y * freq);
    sum += noise * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }

  return sum / Math.max(1e-6, norm);
}

/**
 * Ridged noise for cracks and edges
 * Creates sharp ridges by taking absolute value of signed noise
 */
export function ridgedNoise(x: number, y: number, options: FbmOptions = {}): number {
  const { octaves = 4, lacunarity = 2.0, gain = 0.5, seed } = options;
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let weight = 1.0;

  for (let i = 0; i < octaves; i++) {
    const noise = seed !== undefined
      ? valueNoiseSeeded(x * freq, y * freq, seed + i * 23.7)
      : gradientNoise(x * freq, y * freq);
    // Remap [0,1] to [-1,1], take abs, invert for ridges
    let signal = 1 - Math.abs(noise * 2 - 1);
    signal = signal * signal * weight;
    weight = clamp01(signal * 2.0);
    sum += signal * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }

  return sum / Math.max(1e-6, norm);
}

/**
 * Domain warping for organic shapes
 * Warps the input coordinates before sampling noise
 */
export function domainWarp(x: number, y: number, strength = 1.0, options: FbmOptions = {}): { x: number; y: number } {
  const warpX = fbm(x * 0.4 + 3.1, y * 0.4 + 8.4, options) - 0.5;
  const warpY = fbm(x * 0.4 + 14.7, y * 0.4 + 1.9, options) - 0.5;
  return {
    x: x + warpX * strength,
    y: y + warpY * strength,
  };
}

/**
 * Warped FBM for more organic patterns
 */
export function warpedFbm(x: number, y: number, warpStrength = 8.0, options: FbmOptions = {}): number {
  const warped = domainWarp(x * 0.05, y * 0.05, warpStrength, options);
  return fbm(warped.x * 20, warped.y * 20, options);
}

/**
 * Worley (cellular) noise for puddle cells and snow clumps
 * Returns distance to closest point and optionally second closest
 */
export function worley(
  x: number,
  y: number,
  options: { scale?: number; seed?: number; jitter?: number } = {}
): { f1: number; f2: number; cellId: number } {
  const { scale = 1.0, seed = 0, jitter = 0.9 } = options;
  const px = x * scale;
  const py = y * scale;

  const cellX = Math.floor(px);
  const cellY = Math.floor(py);

  let f1 = 1e10;
  let f2 = 1e10;
  let cellId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = cellX + dx;
      const cy = cellY + dy;

      // Point position within cell
      const pointX = cx + 0.5 + (hash3(cx, cy, seed) - 0.5) * jitter;
      const pointY = cy + 0.5 + (hash3(cx, cy, seed + 7.3) - 0.5) * jitter;

      const dist = Math.hypot(px - pointX, py - pointY);

      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        cellId = hash3(cx, cy, seed + 13.7);
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }

  return { f1: clamp01(f1), f2: clamp01(f2), cellId };
}

/**
 * Worley noise suitable for puddles
 * Returns value 0-1 where higher = closer to cell center
 */
export function worleyPuddle(x: number, y: number, options: { scale?: number; seed?: number } = {}): number {
  const { f1 } = worley(x, y, { ...options, jitter: 0.8 });
  // Invert and smooth for puddle shapes
  return smoothstep(0.3, 0.05, f1);
}

/**
 * Worley noise for snow clumps
 */
export function worleySnow(x: number, y: number, options: { scale?: number; seed?: number } = {}): number {
  const { f1, f2 } = worley(x, y, { ...options, jitter: 0.6 });
  // Use f2-f1 for cell boundary patterns
  return smoothstep(0.0, 0.25, f2 - f1);
}

/**
 * Curl noise for wind-drifted snow streaks
 * Computes curl of potential field for divergence-free flow
 */
export function curlNoise(x: number, y: number, options: FbmOptions = {}): { x: number; y: number } {
  const eps = 0.01;

  // Sample potential field at offset points
  const n1 = fbm(x, y + eps, options);
  const n2 = fbm(x, y - eps, options);
  const n3 = fbm(x + eps, y, options);
  const n4 = fbm(x - eps, y, options);

  // Curl is perpendicular to gradient
  const dx = (n1 - n2) / (2 * eps);
  const dy = (n3 - n4) / (2 * eps);

  return { x: dx, y: -dy };
}

/**
 * Snow streak pattern using curl noise
 */
export function snowStreak(x: number, y: number, windDir = 0.3, options: FbmOptions = {}): number {
  const curl = curlNoise(x * 0.03, y * 0.03, options);
  // Project onto wind direction
  const cosW = Math.cos(windDir);
  const sinW = Math.sin(windDir);
  const alignment = curl.x * cosW + curl.y * sinW;

  // Combine with stretched noise
  const stretch = fbm(
    x * 0.02 + alignment * 4,
    y * 0.08,
    { ...options, octaves: 3 }
  );

  return smoothstep(0.35, 0.65, stretch);
}

/**
 * Combined noise for snow breakup
 */
export function snowBreakup(
  x: number,
  y: number,
  coverage: number,
  options: { seed?: number; octaves?: number } = {}
): number {
  const { seed = 0, octaves = 4 } = options;

  // Base FBM for large-scale variation
  const base = fbm(x * 0.015, y * 0.015, { octaves, seed });

  // Finer detail
  const detail = fbm(x * 0.05, y * 0.05, { octaves: Math.min(octaves, 3), seed: seed + 11 });

  // Streaky patterns
  const streak = snowStreak(x, y, 0.2, { octaves: 2, seed: seed + 23 });

  // Combine
  const combined = base * 0.5 + detail * 0.3 + streak * 0.2;

  // Apply coverage threshold
  return smoothstep(1 - coverage - 0.1, 1 - coverage + 0.1, combined);
}

/**
 * Combined noise for puddle shapes
 */
export function puddleShape(
  x: number,
  y: number,
  wetness: number,
  options: { seed?: number; octaves?: number } = {}
): number {
  const { seed = 0, octaves = 3 } = options;

  // Worley cells as base
  const cells = worleyPuddle(x, y, { scale: 0.12, seed });

  // Warp with FBM for organic edges
  const warped = domainWarp(x * 0.04, y * 0.04, 12.0, { octaves: 2, seed: seed + 5 });
  const warpedCells = worleyPuddle(warped.x * 25, warped.y * 25, { scale: 0.12, seed });

  // Combine
  const combined = cells * 0.4 + warpedCells * 0.6;

  // Fill as wetness rises
  return smoothstep(0.9 - wetness * 0.8, 0.95 - wetness * 0.6, combined);
}

/**
 * Generate seed from world position (for instanced geometry)
 */
export function seedFromPosition(x: number, y: number, z: number): number {
  return hash3(Math.floor(x * 0.1), Math.floor(y * 0.1), Math.floor(z * 0.1)) * 1000;
}

/**
 * Generate seed from instance matrix (element indices 12, 13, 14 are translation)
 */
export function seedFromInstanceMatrix(elements: number[]): number {
  return seedFromPosition(elements[12] ?? 0, elements[13] ?? 0, elements[14] ?? 0);
}

export const NOISE_BUDGETS = {
  low: { octaves: 2, textureSize: 256 },
  medium: { octaves: 3, textureSize: 512 },
  high: { octaves: 4, textureSize: 1024 },
} as const;

export type NoiseQuality = keyof typeof NOISE_BUDGETS;
