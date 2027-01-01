/**
 * Surface masks built from procedural noise
 * These masks control snow coverage, dirt, puddles, wet patches, and ice.
 */

import {
  clamp01,
  fbm,
  hash2,
  puddleShape,
  ridgedNoise,
  smoothstep,
  snowBreakup,
  valueNoise,
  worley,
  worleyPuddle,
  worleySnow,
  type FbmOptions,
  type NoiseQuality,
  NOISE_BUDGETS,
} from "./noise";

export interface MaskOptions {
  quality?: NoiseQuality;
  seed?: number;
}

/**
 * Snow mask - coverage broken up by fbm, thicker in sheltered spots and along curbs
 * @param x World X coordinate in metres
 * @param y World Y coordinate in metres (height)
 * @param z World Z coordinate in metres
 * @param snowCover Base snow coverage (0-1)
 * @param options Quality and seed options
 * @returns Snow mask value (0-1)
 */
export function snowMask(
  x: number,
  y: number,
  z: number,
  snowCover: number,
  options: MaskOptions = {}
): number {
  if (snowCover <= 0) return 0;

  const { quality = "medium", seed = 0 } = options;
  const octaves = NOISE_BUDGETS[quality].octaves;

  // Base snow breakup
  const breakup = snowBreakup(x, z, snowCover, { seed, octaves });

  // Sheltered areas (near walls) get more snow
  // Use fbm to vary shelter effect
  const shelterNoise = fbm(x * 0.02, z * 0.02, { octaves: 2, seed: seed + 33 });
  const shelter = smoothstep(0.4, 0.7, shelterNoise) * 0.15;

  // Curb accumulation - snow piles along edges
  // Simulate curbs with low-frequency noise
  const curbNoise = fbm(x * 0.08, z * 0.08, { octaves: 2, seed: seed + 47 });
  const curb = smoothstep(0.6, 0.85, curbNoise) * 0.2;

  // Height affects snow (higher = more snow)
  const heightBonus = clamp01(y * 0.01) * 0.1;

  // Combine
  const combined = breakup + shelter + curb + heightBonus;

  // Apply coverage threshold with smooth falloff
  return clamp01(combined * snowCover);
}

/**
 * Dirt mask - grime in gutters, near walls, behind wheels
 * @param x World X coordinate in metres
 * @param z World Z coordinate in metres
 * @param options Quality and seed options
 * @returns Dirt mask value (0-1)
 */
export function dirtMask(
  x: number,
  z: number,
  options: MaskOptions = {}
): number {
  const { quality = "medium", seed = 0 } = options;
  const octaves = NOISE_BUDGETS[quality].octaves;

  // Base grime from fbm
  const baseGrime = fbm(x * 0.05, z * 0.05, { octaves, seed: seed + 61 });

  // Gutter dirt - accumulates along road edges
  // Use stretched noise to simulate linear gutters
  const gutterNoise = fbm(x * 0.02, z * 0.15, { octaves: 2, seed: seed + 73 });
  const gutter = smoothstep(0.55, 0.8, gutterNoise) * 0.4;

  // Wall proximity dirt (simulated)
  const wallNoise = fbm(x * 0.03, z * 0.03, { octaves: 2, seed: seed + 89 });
  const wall = smoothstep(0.6, 0.85, wallNoise) * 0.3;

  // Tire tracks - stretched along Z
  const tireNoise = fbm(x * 0.4, z * 0.05, { octaves: 2, seed: seed + 97 });
  const tire = smoothstep(0.65, 0.9, tireNoise) * 0.25;

  // Combine with base
  const combined = baseGrime * 0.3 + gutter + wall + tire;

  return clamp01(combined);
}

/**
 * Puddle mask - Worley cells warped by fbm, filled as wetness rises
 * This is the primary puddle shape used by reflections and other modules.
 * @param x World X coordinate in metres
 * @param z World Z coordinate in metres
 * @param wetness Current wetness level (0-1)
 * @param options Quality and seed options
 * @returns Puddle mask value (0-1)
 */
export function puddleMask(
  x: number,
  z: number,
  wetness: number,
  options: MaskOptions = {}
): number {
  if (wetness <= 0.05) return 0;

  const { quality = "medium", seed = 0 } = options;
  const octaves = NOISE_BUDGETS[quality].octaves;

  // Use the puddleShape function from noise module
  const shape = puddleShape(x, z, wetness, { seed, octaves });

  // Add some variation in puddle depth
  const depth = fbm(x * 0.08, z * 0.08, { octaves: 2, seed: seed + 111 });
  const depthVar = 0.8 + depth * 0.4;

  return clamp01(shape * depthVar);
}

/**
 * Wet patch mask - damp areas that are not full puddles
 * These are areas that are wet but don't have standing water
 * @param x World X coordinate in metres
 * @param z World Z coordinate in metres
 * @param wetness Current wetness level (0-1)
 * @param options Quality and seed options
 * @returns Wet patch mask value (0-1)
 */
export function wetPatchMask(
  x: number,
  z: number,
  wetness: number,
  options: MaskOptions = {}
): number {
  if (wetness <= 0.02) return 0;

  const { quality = "medium", seed = 0 } = options;
  const octaves = NOISE_BUDGETS[quality].octaves;

  // Broader, softer pattern than puddles
  const base = fbm(x * 0.03, z * 0.03, { octaves, seed: seed + 127 });

  // Add some variation with warped noise
  const warp = fbm(x * 0.02, z * 0.02, { octaves: 2, seed: seed + 139 });
  const warped = fbm(
    x * 0.04 + warp * 5,
    z * 0.04 + warp * 5,
    { octaves: 2, seed: seed + 151 }
  );

  const combined = base * 0.6 + warped * 0.4;

  // Fill more as wetness increases
  const threshold = 1 - wetness * 0.9;
  const wet = smoothstep(threshold, threshold + 0.15, combined);

  // Exclude areas that are full puddles
  const puddle = puddleMask(x, z, wetness, options);

  return clamp01(wet * (1 - puddle * 0.8));
}

/**
 * Ice patch mask - for snow mode, where snow is thin or packed
 * @param x World X coordinate in metres
 * @param z World Z coordinate in metres
 * @param snowCover Snow coverage (0-1)
 * @param wetness Wetness level (0-1)
 * @param options Quality and seed options
 * @returns Ice patch mask value (0-1)
 */
export function icePatchMask(
  x: number,
  z: number,
  snowCover: number,
  wetness: number,
  options: MaskOptions = {}
): number {
  // Ice forms where snow is present but thin, or where wet + cold
  if (snowCover <= 0.05 && wetness <= 0.1) return 0;

  const { quality = "medium", seed = 0 } = options;
  const octaves = NOISE_BUDGETS[quality].octaves;

  // Base ice pattern
  const base = fbm(x * 0.04, z * 0.04, { octaves, seed: seed + 167 });

  // Packed snow areas - use ridged noise for tire tracks
  const packed = ridgedNoise(x * 0.1, z * 0.02, { octaves: 2, seed: seed + 179 });
  const trackIce = smoothstep(0.5, 0.75, packed) * snowCover;

  // Thin snow areas - where snow mask is low but present
  const snow = snowMask(x, 0, z, snowCover, options);
  const thinSnow = smoothstep(0.1, 0.4, snowCover) * smoothstep(0.5, 0.2, snow);

  // Wet ice - puddles that froze
  const wetIce = puddleMask(x, z, wetness, options) * smoothstep(0.3, 0.5, snowCover);

  // Combine
  const combined = base * 0.2 + trackIce * 0.4 + thinSnow * 0.25 + wetIce * 0.35;

  return clamp01(combined);
}

/**
 * Combined surface state at a point
 */
export interface SurfaceState {
  snow: number;
  dirt: number;
  puddle: number;
  wetPatch: number;
  ice: number;
}

/**
 * Get all surface masks at a point
 */
export function surfaceStateAt(
  x: number,
  y: number,
  z: number,
  wetness: number,
  snowCover: number,
  options: MaskOptions = {}
): SurfaceState {
  return {
    snow: snowMask(x, y, z, snowCover, options),
    dirt: dirtMask(x, z, options),
    puddle: puddleMask(x, z, wetness, options),
    wetPatch: wetPatchMask(x, z, wetness, options),
    ice: icePatchMask(x, z, snowCover, wetness, options),
  };
}

// GLSL chunks for masks - these use the noise functions from noise.glsl.ts

export const MASK_GLSL_SNOW = /* glsl */ `
float surfSnowMask(vec3 pos, float snowCover, int octaves, float seed) {
  if (snowCover <= 0.0) return 0.0;
  
  float breakup = surfSnowBreakup(pos.xz, snowCover, octaves, seed);
  
  // Shelter and curb accumulation
  float shelter = smoothstep(0.4, 0.7, surfFbmSeeded(pos.xz * 0.02, 2, seed + 33.0)) * 0.15;
  float curb = smoothstep(0.6, 0.85, surfFbmSeeded(pos.xz * 0.08, 2, seed + 47.0)) * 0.2;
  float heightBonus = clamp(pos.y * 0.01, 0.0, 1.0) * 0.1;
  
  float combined = breakup + shelter + curb + heightBonus;
  return clamp(combined * snowCover, 0.0, 1.0);
}
`;

export const MASK_GLSL_DIRT = /* glsl */ `
float surfDirtMask(vec2 pos, int octaves, float seed) {
  float baseGrime = surfFbmSeeded(pos * 0.05, octaves, seed + 61.0);
  float gutter = smoothstep(0.55, 0.8, surfFbmSeeded(pos * vec2(0.02, 0.15), 2, seed + 73.0)) * 0.4;
  float wall = smoothstep(0.6, 0.85, surfFbmSeeded(pos * 0.03, 2, seed + 89.0)) * 0.3;
  float tire = smoothstep(0.65, 0.9, surfFbmSeeded(pos * vec2(0.4, 0.05), 2, seed + 97.0)) * 0.25;
  
  return clamp(baseGrime * 0.3 + gutter + wall + tire, 0.0, 1.0);
}
`;

export const MASK_GLSL_PUDDLE = /* glsl */ `
float surfPuddleMask(vec2 pos, float wetness, int octaves, float seed) {
  if (wetness <= 0.05) return 0.0;
  
  float shape = surfPuddleShape(pos, wetness, octaves, seed);
  float depth = surfFbmSeeded(pos * 0.08, 2, seed + 111.0);
  float depthVar = 0.8 + depth * 0.4;
  
  return clamp(shape * depthVar, 0.0, 1.0);
}
`;

export const MASK_GLSL_WET = /* glsl */ `
float surfWetPatchMask(vec2 pos, float wetness, int octaves, float seed) {
  if (wetness <= 0.02) return 0.0;
  
  float base = surfFbmSeeded(pos * 0.03, octaves, seed + 127.0);
  float warp = surfFbmSeeded(pos * 0.02, 2, seed + 139.0);
  float warped = surfFbmSeeded(pos * 0.04 + warp * 5.0, 2, seed + 151.0);
  
  float combined = base * 0.6 + warped * 0.4;
  float threshold = 1.0 - wetness * 0.9;
  float wet = smoothstep(threshold, threshold + 0.15, combined);
  
  float puddle = surfPuddleMask(pos, wetness, octaves, seed);
  return clamp(wet * (1.0 - puddle * 0.8), 0.0, 1.0);
}
`;

export const MASK_GLSL_ICE = /* glsl */ `
float surfIcePatchMask(vec2 pos, float snowCover, float wetness, int octaves, float seed) {
  if (snowCover <= 0.05 && wetness <= 0.1) return 0.0;
  
  float base = surfFbmSeeded(pos * 0.04, octaves, seed + 167.0);
  float packed = surfRidgedNoise(pos * vec2(0.1, 0.02), 2, 2.0, 0.5, seed + 179.0);
  float trackIce = smoothstep(0.5, 0.75, packed) * snowCover;
  
  float snow = surfSnowMask(vec3(pos.x, 0.0, pos.y), snowCover, octaves, seed);
  float thinSnow = smoothstep(0.1, 0.4, snowCover) * smoothstep(0.5, 0.2, snow);
  
  float wetIce = surfPuddleMask(pos, wetness, octaves, seed) * smoothstep(0.3, 0.5, snowCover);
  
  return clamp(base * 0.2 + trackIce * 0.4 + thinSnow * 0.25 + wetIce * 0.35, 0.0, 1.0);
}
`;

export const MASK_GLSL_ALL = /* glsl */ `
${MASK_GLSL_SNOW}
${MASK_GLSL_DIRT}
${MASK_GLSL_PUDDLE}
${MASK_GLSL_WET}
${MASK_GLSL_ICE}

struct SurfaceState {
  float snow;
  float dirt;
  float puddle;
  float wetPatch;
  float ice;
};

SurfaceState surfStateAt(vec3 pos, float wetness, float snowCover, int octaves, float seed) {
  SurfaceState s;
  s.snow = surfSnowMask(pos, snowCover, octaves, seed);
  s.dirt = surfDirtMask(pos.xz, octaves, seed);
  s.puddle = surfPuddleMask(pos.xz, wetness, octaves, seed);
  s.wetPatch = surfWetPatchMask(pos.xz, wetness, octaves, seed);
  s.ice = surfIcePatchMask(pos.xz, snowCover, wetness, octaves, seed);
  return s;
}
`;

/**
 * Shared puddle mask uniform name for Codex SSR
 * Other modules can read this uniform to get puddle information
 */
export const PUDDLE_MASK_UNIFORM = "uSurfacePuddleMask";

/**
 * GLSL chunk for reading puddle mask in other shaders (e.g., Codex SSR)
 * Include this in shaders that need puddle information
 */
export const PUDDLE_MASK_READER_GLSL = /* glsl */ `
// Puddle mask for SSR and other effects
// This is the organic puddle shape from the surfaces module
uniform float uSurfaceWetness;
uniform float uSurfaceSeed;
uniform int uSurfaceOctaves;

float getPuddleMask(vec2 worldXZ) {
  return surfPuddleMask(worldXZ, uSurfaceWetness, uSurfaceOctaves, uSurfaceSeed);
}
`;
