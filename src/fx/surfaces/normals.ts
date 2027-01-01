/**
 * Normal map detail system for surfaces
 * Adds real relief: tire tracks in snow/slush, asphalt cracks, mud depth.
 * Works through cloned material overlays without editing src/fx/materials.
 */

import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_DIRT, dirtMask } from "./masks";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";
import { NOISE_BUDGETS, fbm, ridgedNoise, smoothstep, clamp01 } from "./noise";

// Track buffer resolutions per quality preset
export const TRACK_BUFFER_SIZES = {
  low: 512,
  medium: 1024,
  high: 2048,
} as const;

// Detail strength multipliers per quality preset
export const DETAIL_STRENGTHS = {
  low: 0.6,
  medium: 0.85,
  high: 1.0,
} as const;

// Ring buffer coverage in world units (metres)
const TRACK_BUFFER_COVERAGE = 200;

// Stamp dimensions
const STAMP_WIDTH = 0.22; // metres, typical tire width
const STAMP_LENGTH = 0.35; // metres, contact patch length
const TREAD_PATTERN_SCALE = 0.03; // metres per tread ridge

// Asphalt detail fade distances
const DETAIL_FADE_NEAR = 25;
const DETAIL_FADE_FAR = 90;

/**
 * Wheel contact data for tire track stamping
 * Compatible with WheelTelemetry from sim/types.ts
 */
export interface WheelContact {
  worldPos: { x: number; y: number; z: number };
  slipRatio: number;
  slipAngle: number;
  contact: boolean;
}

/**
 * Per-frame vehicle data for track system
 */
export interface VehicleTrackData {
  wheels: WheelContact[];
  yaw: number; // Vehicle heading in radians
}

/**
 * Convert VehicleTelemetry to VehicleTrackData
 * Use yawFromQuat from sim/math to get yaw from orientation
 */
export function vehicleToTrackData(
  wheels: WheelContact[],
  yaw: number
): VehicleTrackData {
  return { wheels, yaw };
}

/**
 * Ring buffer for tire track height field
 */
export class TrackRingBuffer {
  readonly size: number;
  readonly coverage: number;
  readonly texture: THREE.DataTexture;
  private data: Float32Array;
  private centerX = 0;
  private centerZ = 0;
  private fadeAccumulator = 0;

  constructor(size: number, coverage: number) {
    this.size = size;
    this.coverage = coverage;
    this.data = new Float32Array(size * size);
    this.texture = new THREE.DataTexture(
      new Float32Array(size * size),
      size,
      size,
      THREE.RedFormat,
      THREE.FloatType
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
  }

  /**
   * Convert world coordinates to buffer coordinates
   */
  worldToBuffer(worldX: number, worldZ: number): { u: number; v: number; valid: boolean } {
    const halfCoverage = this.coverage / 2;
    const relX = worldX - this.centerX;
    const relZ = worldZ - this.centerZ;
    if (Math.abs(relX) > halfCoverage || Math.abs(relZ) > halfCoverage) {
      return { u: 0, v: 0, valid: false };
    }
    const u = (relX / this.coverage + 0.5);
    const v = (relZ / this.coverage + 0.5);
    return { u, v, valid: true };
  }

  /**
   * Convert buffer UV to world coordinates
   */
  bufferToWorld(u: number, v: number): { x: number; z: number } {
    return {
      x: this.centerX + (u - 0.5) * this.coverage,
      z: this.centerZ + (v - 0.5) * this.coverage,
    };
  }

  /**
   * Recenter buffer around new position, preserving existing data
   */
  recenter(newCenterX: number, newCenterZ: number): void {
    const dx = newCenterX - this.centerX;
    const dz = newCenterZ - this.centerZ;
    const pixelSize = this.coverage / this.size;

    // Only recenter if moved significantly (more than 10% of coverage)
    if (Math.abs(dx) < this.coverage * 0.1 && Math.abs(dz) < this.coverage * 0.1) {
      return;
    }

    const offsetX = Math.round(dx / pixelSize);
    const offsetZ = Math.round(dz / pixelSize);

    if (Math.abs(offsetX) >= this.size || Math.abs(offsetZ) >= this.size) {
      // Complete shift, clear everything
      this.data.fill(0);
    } else {
      // Partial shift, copy valid data
      const newData = new Float32Array(this.size * this.size);
      for (let z = 0; z < this.size; z++) {
        for (let x = 0; x < this.size; x++) {
          const srcX = x + offsetX;
          const srcZ = z + offsetZ;
          if (srcX >= 0 && srcX < this.size && srcZ >= 0 && srcZ < this.size) {
            newData[z * this.size + x] = this.data[srcZ * this.size + srcX]!;
          }
        }
      }
      this.data = newData;
    }

    this.centerX = newCenterX;
    this.centerZ = newCenterZ;
  }

  /**
   * Stamp a wheel contact into the height field
   */
  stamp(
    worldX: number,
    worldZ: number,
    yaw: number,
    strength: number,
    stampWidth = STAMP_WIDTH,
    stampLength = STAMP_LENGTH
  ): void {
    // Guard against invalid dimensions that would cause division by zero
    if (stampWidth <= 0 || stampLength <= 0 || !Number.isFinite(stampWidth) || !Number.isFinite(stampLength)) {
      return;
    }
    // Guard against invalid coordinates
    if (!Number.isFinite(worldX) || !Number.isFinite(worldZ) || !Number.isFinite(yaw) || !Number.isFinite(strength)) {
      return;
    }
    const { u, v, valid } = this.worldToBuffer(worldX, worldZ);
    if (!valid) return;

    const pixelSize = this.coverage / this.size;
    const halfWidthPx = Math.ceil((stampWidth / 2) / pixelSize) + 1;
    const halfLengthPx = Math.ceil((stampLength / 2) / pixelSize) + 1;

    const centerPx = Math.floor(u * this.size);
    const centerPz = Math.floor(v * this.size);

    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);

    // Stamp with oriented ellipse
    const radius = Math.max(halfWidthPx, halfLengthPx);
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const px = centerPx + dx;
        const pz = centerPz + dz;
        if (px < 0 || px >= this.size || pz < 0 || pz >= this.size) continue;

        // World-space offset from stamp center
        const worldDx = dx * pixelSize;
        const worldDz = dz * pixelSize;

        // Rotate into stamp-local coordinates
        const localX = worldDx * cosYaw + worldDz * sinYaw;
        const localZ = -worldDx * sinYaw + worldDz * cosYaw;

        // Ellipse distance (along vs across track)
        const normX = localX / (stampWidth / 2);
        const normZ = localZ / (stampLength / 2);
        const dist = normX * normX + normZ * normZ;
        if (dist > 1) continue;

        // Smooth falloff from center
        const falloff = 1 - Math.sqrt(dist);
        const treadPattern = this.treadRidge(localZ / TREAD_PATTERN_SCALE);

        // Track depression with tread ridges
        const depression = strength * falloff * 0.8 * (1 - treadPattern * 0.4);
        const idx = pz * this.size + px;
        this.data[idx] = Math.min(1, this.data[idx]! + depression);
      }
    }
  }

  /**
   * Generate tread ridge pattern (repeating across track direction)
   */
  private treadRidge(t: number): number {
    // Repeating raised ridges every ~3cm
    const wrapped = t - Math.floor(t);
    return smoothstep(0.3, 0.5, wrapped) * smoothstep(0.7, 0.5, wrapped);
  }

  /**
   * Fade tracks as snow accumulates
   */
  fade(dt: number, snowCover: number): void {
    if (snowCover <= 0.01) return;

    this.fadeAccumulator += dt;
    const fadeInterval = 0.1; // Fade every 100ms for performance

    if (this.fadeAccumulator < fadeInterval) return;
    this.fadeAccumulator = 0;

    // Fade rate depends on snow cover
    const fadeRate = snowCover * 0.05 * fadeInterval;
    for (let i = 0; i < this.data.length; i++) {
      this.data[i] = Math.max(0, this.data[i]! - fadeRate);
    }
  }

  /**
   * Update GPU texture from CPU data
   */
  sync(): void {
    const textureData = this.texture.image.data as Float32Array;
    textureData.set(this.data);
    this.texture.needsUpdate = true;
  }

  /**
   * Get current buffer center
   */
  getCenter(): { x: number; z: number } {
    return { x: this.centerX, z: this.centerZ };
  }

  /**
   * Sample height at world position (for CPU-side normal derivation)
   */
  sampleHeight(worldX: number, worldZ: number): number {
    const { u, v, valid } = this.worldToBuffer(worldX, worldZ);
    if (!valid) return 0;

    const px = Math.floor(u * this.size);
    const pz = Math.floor(v * this.size);
    const idx = pz * this.size + px;
    return this.data[idx] ?? 0;
  }

  /**
   * Derive normal from height field using finite differences
   */
  deriveNormal(worldX: number, worldZ: number, heightScale = 0.05): THREE.Vector3 {
    const pixelSize = this.coverage / this.size;
    const eps = pixelSize;

    const hL = this.sampleHeight(worldX - eps, worldZ);
    const hR = this.sampleHeight(worldX + eps, worldZ);
    const hD = this.sampleHeight(worldX, worldZ - eps);
    const hU = this.sampleHeight(worldX, worldZ + eps);

    // Gradient
    const dx = (hR - hL) / (2 * eps) * heightScale;
    const dz = (hU - hD) / (2 * eps) * heightScale;

    const normal = new THREE.Vector3(-dx, 1, -dz);
    normal.normalize();
    return normal;
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/**
 * CPU-side functions for asphalt relief detail
 */
export function asphaltCrackDepth(x: number, z: number, seed = 0): number {
  const crackNoise = ridgedNoise(x * 0.37, z * 0.37, { octaves: 3, seed: seed + 2.4 });
  const crack2 = ridgedNoise(x * 0.21 + z * 0.33, z * 0.19 - x * 0.28, { octaves: 2, seed: seed + 11.6 });
  const crackMask = smoothstep(0.38, 0.62, fbm(x * 0.068, z * 0.068, { octaves: 2, seed: seed + 5.8 }));
  return Math.max(crackNoise, crack2 * 0.85) * crackMask;
}

export function asphaltPatchEdge(x: number, z: number, seed = 0): number {
  const patchCenter = fbm(x * 0.048, z * 0.048, { octaves: 2, seed: seed + 3.1 });
  const patchEdge = smoothstep(0.54, 0.64, patchCenter) - smoothstep(0.76, 0.82, patchCenter);
  return clamp01(patchEdge);
}

export function manholeRim(x: number, z: number, spacing = 25, seed = 0): number {
  // Find nearest grid point
  const gx = Math.round(x / spacing) * spacing;
  const gz = Math.round(z / spacing) * spacing;

  // Jitter position
  const jitterX = (fbm(gx * 0.1, gz * 0.1, { seed }) - 0.5) * spacing * 0.4;
  const jitterZ = (fbm(gx * 0.1, gz * 0.1, { seed: seed + 7 }) - 0.5) * spacing * 0.4;

  const dist = Math.hypot(x - gx - jitterX, z - gz - jitterZ);
  const radius = 0.4; // Manhole radius in metres
  const rimWidth = 0.04;

  return smoothstep(radius + rimWidth, radius, dist) * smoothstep(radius - rimWidth, radius, dist);
}

export function aggregateDetail(x: number, z: number, seed = 0): number {
  // High-frequency noise for aggregate/gravel texture
  return fbm(x * 3.4, z * 3.4, { octaves: 2, seed: seed + 17.2 });
}

/**
 * Mud rut depth from dirt mask
 */
export function mudRutDepth(
  x: number,
  z: number,
  wetness: number,
  seed = 0
): number {
  const dirt = dirtMask(x, z, { seed });
  const rutPattern = ridgedNoise(x * 0.15, z * 0.4, { octaves: 2, seed: seed + 31 });

  // Stronger in gutters (use fbm to simulate gutter proximity)
  const gutterProximity = smoothstep(0.55, 0.8, fbm(x * 0.02, z * 0.15, { octaves: 2, seed: seed + 73 }));

  // Stronger in rain
  const wetBoost = 1 + wetness * 0.5;

  return dirt * rutPattern * (0.3 + gutterProximity * 0.5) * wetBoost;
}

// GLSL chunks for normal detail

const NORMAL_BLEND_GLSL = /* glsl */ `
// Reoriented Normal Mapping blend (preserves detail better than linear blend)
// Uses immutable temporaries to avoid modifying input arguments
vec3 blendNormalsRNM(vec3 n1, vec3 n2) {
  vec3 t = n1 + vec3(0.0, 0.0, 1.0);
  vec3 u = n2 * vec3(-1.0, -1.0, 1.0);
  return normalize(t * dot(t, u) - u * t.z);
}

// Whiteout blend (simpler, also good)
vec3 blendNormalsWhiteout(vec3 n1, vec3 n2) {
  return normalize(vec3(n1.xy + n2.xy, n1.z * n2.z));
}
`;

const TRACK_NORMAL_GLSL = /* glsl */ `
uniform sampler2D uTrackHeightMap;
uniform vec2 uTrackCenter;
uniform float uTrackCoverage;
uniform float uTrackHeightScale;

vec3 sampleTrackNormal(vec2 worldXZ) {
  vec2 rel = worldXZ - uTrackCenter;
  float halfCov = uTrackCoverage * 0.5;
  if (abs(rel.x) > halfCov || abs(rel.y) > halfCov) {
    return vec3(0.0, 0.0, 1.0);
  }
  
  vec2 uv = rel / uTrackCoverage + 0.5;
  float texelSize = 1.0 / float(textureSize(uTrackHeightMap, 0).x);
  
  float hL = texture2D(uTrackHeightMap, uv + vec2(-texelSize, 0.0)).r;
  float hR = texture2D(uTrackHeightMap, uv + vec2(texelSize, 0.0)).r;
  float hD = texture2D(uTrackHeightMap, uv + vec2(0.0, -texelSize)).r;
  float hU = texture2D(uTrackHeightMap, uv + vec2(0.0, texelSize)).r;
  
  float pixelWorld = uTrackCoverage / float(textureSize(uTrackHeightMap, 0).x);
  float dx = (hR - hL) / (2.0 * pixelWorld) * uTrackHeightScale;
  float dz = (hU - hD) / (2.0 * pixelWorld) * uTrackHeightScale;
  
  return normalize(vec3(-dx, 1.0, -dz));
}
`;

const ASPHALT_DETAIL_GLSL = /* glsl */ `
uniform float uAsphaltDetailStrength;
uniform float uDetailFadeNear;
uniform float uDetailFadeFar;

vec3 asphaltDetailNormal(vec2 worldXZ, float distanceToCamera) {
  float distFade = 1.0 - smoothstep(uDetailFadeNear, uDetailFadeFar, distanceToCamera);
  if (distFade < 0.01) return vec3(0.0, 0.0, 1.0);
  
  vec2 w = surfDomainWarp(worldXZ * 0.05, 9.5, 2, 0.0) * 20.0;
  
  // Cracks
  float crackA = surfRidgedNoise(w * 0.37, 3, 2.0, 0.5, 2.4);
  float crackB = surfRidgedNoise(vec2(w.x * 0.21 + w.y * 0.33, w.y * 0.19 - w.x * 0.28), 2, 2.0, 0.5, 11.6);
  float crackMask = smoothstep(0.38, 0.62, surfFbmSeeded(w * 0.068, 2, 5.8));
  float cracks = max(crackA, crackB * 0.85) * crackMask;
  
  // Patch edges
  float patchCenter = surfFbmSeeded(w * 0.048, 2, 3.1);
  float patchEdge = smoothstep(0.54, 0.64, patchCenter) - smoothstep(0.76, 0.82, patchCenter);
  
  // Aggregate
  float aggregate = surfFbmSeeded(w * 3.4, 2, 17.2);
  
  // Compute normal from combined height
  float eps = 0.5;
  float h0 = cracks + patchEdge * 0.3 + aggregate * 0.15;
  
  vec2 w1 = surfDomainWarp((worldXZ + vec2(eps, 0.0)) * 0.05, 9.5, 2, 0.0) * 20.0;
  float crackA1 = surfRidgedNoise(w1 * 0.37, 3, 2.0, 0.5, 2.4);
  float crackB1 = surfRidgedNoise(vec2(w1.x * 0.21 + w1.y * 0.33, w1.y * 0.19 - w1.x * 0.28), 2, 2.0, 0.5, 11.6);
  float crackMask1 = smoothstep(0.38, 0.62, surfFbmSeeded(w1 * 0.068, 2, 5.8));
  float cracks1 = max(crackA1, crackB1 * 0.85) * crackMask1;
  float patchCenter1 = surfFbmSeeded(w1 * 0.048, 2, 3.1);
  float patchEdge1 = smoothstep(0.54, 0.64, patchCenter1) - smoothstep(0.76, 0.82, patchCenter1);
  float aggregate1 = surfFbmSeeded(w1 * 3.4, 2, 17.2);
  float hR = cracks1 + patchEdge1 * 0.3 + aggregate1 * 0.15;
  
  vec2 w2 = surfDomainWarp((worldXZ + vec2(0.0, eps)) * 0.05, 9.5, 2, 0.0) * 20.0;
  float crackA2 = surfRidgedNoise(w2 * 0.37, 3, 2.0, 0.5, 2.4);
  float crackB2 = surfRidgedNoise(vec2(w2.x * 0.21 + w2.y * 0.33, w2.y * 0.19 - w2.x * 0.28), 2, 2.0, 0.5, 11.6);
  float crackMask2 = smoothstep(0.38, 0.62, surfFbmSeeded(w2 * 0.068, 2, 5.8));
  float cracks2 = max(crackA2, crackB2 * 0.85) * crackMask2;
  float patchCenter2 = surfFbmSeeded(w2 * 0.048, 2, 3.1);
  float patchEdge2 = smoothstep(0.54, 0.64, patchCenter2) - smoothstep(0.76, 0.82, patchCenter2);
  float aggregate2 = surfFbmSeeded(w2 * 3.4, 2, 17.2);
  float hU = cracks2 + patchEdge2 * 0.3 + aggregate2 * 0.15;
  
  float dx = (hR - h0) / eps;
  float dz = (hU - h0) / eps;
  
  vec3 normal = normalize(vec3(-dx * uAsphaltDetailStrength, 1.0, -dz * uAsphaltDetailStrength));
  return mix(vec3(0.0, 0.0, 1.0), normal, distFade);
}
`;

const MUD_DETAIL_GLSL = /* glsl */ `
uniform float uMudDetailStrength;

vec3 mudDetailNormal(vec2 worldXZ, float wetness, float distanceToCamera) {
  float distFade = 1.0 - smoothstep(20.0, 60.0, distanceToCamera);
  if (distFade < 0.01 || wetness < 0.05) return vec3(0.0, 0.0, 1.0);
  
  int octaves = 2;
  float seed = 0.0;
  
  // Dirt mask
  float dirt = surfDirtMask(worldXZ, octaves, seed);
  
  // Rut pattern
  float rut = surfRidgedNoise(worldXZ * vec2(0.15, 0.4), 2, 2.0, 0.5, seed + 31.0);
  
  // Gutter proximity
  float gutter = smoothstep(0.55, 0.8, surfFbmSeeded(worldXZ * vec2(0.02, 0.15), 2, seed + 73.0));
  
  float wetBoost = 1.0 + wetness * 0.5;
  float depth = dirt * rut * (0.3 + gutter * 0.5) * wetBoost;
  
  // Derive normal
  float eps = 0.3;
  float h0 = depth;
  
  float dirt1 = surfDirtMask(worldXZ + vec2(eps, 0.0), octaves, seed);
  float rut1 = surfRidgedNoise((worldXZ + vec2(eps, 0.0)) * vec2(0.15, 0.4), 2, 2.0, 0.5, seed + 31.0);
  float gutter1 = smoothstep(0.55, 0.8, surfFbmSeeded((worldXZ + vec2(eps, 0.0)) * vec2(0.02, 0.15), 2, seed + 73.0));
  float hR = dirt1 * rut1 * (0.3 + gutter1 * 0.5) * wetBoost;
  
  float dirt2 = surfDirtMask(worldXZ + vec2(0.0, eps), octaves, seed);
  float rut2 = surfRidgedNoise((worldXZ + vec2(0.0, eps)) * vec2(0.15, 0.4), 2, 2.0, 0.5, seed + 31.0);
  float gutter2 = smoothstep(0.55, 0.8, surfFbmSeeded((worldXZ + vec2(0.0, eps)) * vec2(0.02, 0.15), 2, seed + 73.0));
  float hU = dirt2 * rut2 * (0.3 + gutter2 * 0.5) * wetBoost;
  
  float dx = (hR - h0) / eps;
  float dz = (hU - h0) / eps;
  
  vec3 normal = normalize(vec3(-dx * uMudDetailStrength, 1.0, -dz * uMudDetailStrength));
  return mix(vec3(0.0, 0.0, 1.0), normal, distFade);
}
`;

interface NormalDetailUniforms extends Record<string, THREE.IUniform> {
  uTrackHeightMap: { value: THREE.Texture | null };
  uTrackCenter: { value: THREE.Vector2 };
  uTrackCoverage: { value: number };
  uTrackHeightScale: { value: number };
  uAsphaltDetailStrength: { value: number };
  uMudDetailStrength: { value: number };
  uDetailFadeNear: { value: number };
  uDetailFadeFar: { value: number };
  uWetness: { value: number };
  uSnowCover: { value: number };
  uEnabled: { value: number };
  uOctaves: { value: number };
  uSeed: { value: number };
}

function createNormalDetailUniforms(): NormalDetailUniforms {
  return {
    uTrackHeightMap: { value: null },
    uTrackCenter: { value: new THREE.Vector2(0, 0) },
    uTrackCoverage: { value: TRACK_BUFFER_COVERAGE },
    uTrackHeightScale: { value: 0.05 },
    uAsphaltDetailStrength: { value: 0.12 },
    uMudDetailStrength: { value: 0.08 },
    uDetailFadeNear: { value: DETAIL_FADE_NEAR },
    uDetailFadeFar: { value: DETAIL_FADE_FAR },
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uEnabled: { value: 1 },
    uOctaves: { value: 3 },
    uSeed: { value: 0 },
  };
}

const NORMAL_OVERLAY_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vDistToCamera;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vDistToCamera = length(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

function createNormalOverlayMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  const noiseGlsl = getNoiseGlsl(quality);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -6,
    uniforms: createNormalDetailUniforms(),
    vertexShader: NORMAL_OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_DIRT}
      ${NORMAL_BLEND_GLSL}
      ${TRACK_NORMAL_GLSL}
      ${ASPHALT_DETAIL_GLSL}
      ${MUD_DETAIL_GLSL}
      
      uniform float uWetness;
      uniform float uSnowCover;
      uniform float uEnabled;
      uniform int uOctaves;
      uniform float uSeed;
      
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vDistToCamera;
      
      void main() {
        if (uEnabled < 0.5) discard;
        
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.3) discard;
        
        vec2 worldXZ = vWorldPos.xz;
        
        // Track normal (tire tracks in snow)
        vec3 trackNormal = vec3(0.0, 0.0, 1.0);
        if (uSnowCover > 0.05) {
          trackNormal = sampleTrackNormal(worldXZ);
        }
        
        // Asphalt detail normal
        vec3 asphaltNormal = asphaltDetailNormal(worldXZ, vDistToCamera);
        
        // Mud detail normal
        vec3 mudNormal = mudDetailNormal(worldXZ, uWetness, vDistToCamera);
        
        // Blend all normals using RNM
        vec3 combined = blendNormalsRNM(asphaltNormal, mudNormal);
        combined = blendNormalsRNM(combined, trackNormal);
        
        // Convert to color for normal map overlay
        // Store as RGB where normal = color * 2 - 1
        vec3 normalColor = combined * 0.5 + 0.5;
        
        // Compute strength based on how much the normal deviates from up
        float deviation = 1.0 - combined.y;
        float strength = clamp(deviation * 3.0, 0.0, 1.0) * upFacing;
        
        if (strength < 0.02) discard;
        
        // Output perturbed lighting as luminance variation
        vec3 lightDir = normalize(vec3(0.4, 1.0, 0.3));
        float baseLit = max(dot(vec3(0.0, 1.0, 0.0), lightDir), 0.0);
        float detailLit = max(dot(combined, lightDir), 0.0);
        
        float lumaDelta = (detailLit - baseLit) * 0.6;
        vec3 color = vec3(0.5 + lumaDelta);
        
        gl_FragColor = vec4(color, strength * 0.4);
      }
    `,
  });
}

export interface NormalDetailSystem {
  trackBuffer: TrackRingBuffer;
  overlayMesh: THREE.Mesh;
  uniforms: NormalDetailUniforms;
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  stampWheels(vehicles: VehicleTrackData[], snowCover: number): void;
  update(dt: number, state: SurfacesFrameState, cameraPos: THREE.Vector3): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

export function createNormalDetailSystem(ctx: SurfacesContext): NormalDetailSystem {
  let quality = ctx.quality;
  let enabled = true;

  const trackBuffer = new TrackRingBuffer(
    TRACK_BUFFER_SIZES[quality],
    TRACK_BUFFER_COVERAGE
  );

  const uniforms = createNormalDetailUniforms();
  uniforms.uTrackHeightMap.value = trackBuffer.texture;
  uniforms.uOctaves.value = NOISE_BUDGETS[quality].octaves;

  // Find road geometry
  let roadGeometry: THREE.BufferGeometry | null = null;
  if (ctx.city) {
    ctx.city.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && !roadGeometry) {
        const surface = mesh.userData.surface || mesh.userData.kind;
        if (surface === "asphalt" || surface === "road" || mesh.name === "roads") {
          roadGeometry = mesh.geometry;
        }
      }
    });
  }

  if (!roadGeometry) {
    roadGeometry = new THREE.PlaneGeometry(2000, 2000);
    roadGeometry.rotateX(-Math.PI / 2);
  }

  const material = createNormalOverlayMaterial(quality);
  Object.assign(material.uniforms, uniforms);

  const overlayMesh = new THREE.Mesh(roadGeometry, material);
  overlayMesh.name = "surfaces-normal-detail-overlay";
  overlayMesh.renderOrder = 101;
  overlayMesh.position.y = 0.03;

  ctx.scene.add(overlayMesh);

  let lastStampTime = 0;
  const stampInterval = 0.05; // Stamp at most every 50ms

  return {
    trackBuffer,
    overlayMesh,
    uniforms,

    setEnabled(on: boolean) {
      enabled = on;
      uniforms.uEnabled.value = on ? 1 : 0;
      overlayMesh.visible = on;
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      uniforms.uOctaves.value = NOISE_BUDGETS[q].octaves;

      // Rebuild track buffer with new size
      const newSize = TRACK_BUFFER_SIZES[q];
      if (newSize !== trackBuffer.size) {
        const center = trackBuffer.getCenter();
        const newBuffer = new TrackRingBuffer(newSize, TRACK_BUFFER_COVERAGE);
        newBuffer.recenter(center.x, center.z);
        // Can't easily transfer data between sizes, so tracks reset on quality change
        uniforms.uTrackHeightMap.value = newBuffer.texture;
        trackBuffer.dispose();
        Object.assign(trackBuffer, newBuffer);
      }

      // Update detail strengths
      const strength = DETAIL_STRENGTHS[q];
      uniforms.uAsphaltDetailStrength.value = 0.12 * strength;
      uniforms.uMudDetailStrength.value = 0.08 * strength;

      // Rebuild material
      overlayMesh.material = createNormalOverlayMaterial(q);
      Object.assign((overlayMesh.material as THREE.ShaderMaterial).uniforms, uniforms);
    },

    stampWheels(vehicles: VehicleTrackData[], snowCover: number) {
      if (!enabled || snowCover < 0.05) return;

      const now = performance.now() / 1000;
      if (now - lastStampTime < stampInterval) return;
      lastStampTime = now;

      for (const vehicle of vehicles) {
        for (const wheel of vehicle.wheels) {
          if (!wheel.contact) continue;

          // Stamp strength based on slip and load
          const slip = Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle));
          const strength = Math.min(1, 0.3 + slip * 0.5);

          trackBuffer.stamp(
            wheel.worldPos.x,
            wheel.worldPos.z,
            vehicle.yaw,
            strength * snowCover
          );
        }
      }

      trackBuffer.sync();
    },

    update(dt: number, state: SurfacesFrameState, cameraPos: THREE.Vector3) {
      uniforms.uWetness.value = state.wetness;
      uniforms.uSnowCover.value = state.snowCover;

      // Recenter track buffer around camera
      trackBuffer.recenter(cameraPos.x, cameraPos.z);
      uniforms.uTrackCenter.value.set(trackBuffer.getCenter().x, trackBuffer.getCenter().z);

      // Fade tracks as snow accumulates
      trackBuffer.fade(dt, state.snowCover);
      trackBuffer.sync();

      // Show overlay only when relevant
      overlayMesh.visible = enabled && !state.inMenu;
    },

    dispose() {
      ctx.scene.remove(overlayMesh);
      trackBuffer.dispose();
      (overlayMesh.material as THREE.Material).dispose();
    },

    stats() {
      return {
        enabled,
        quality,
        trackBufferSize: trackBuffer.size,
        trackBufferCoverage: trackBuffer.coverage,
        detailStrength: DETAIL_STRENGTHS[quality],
        asphaltStrength: uniforms.uAsphaltDetailStrength.value,
        mudStrength: uniforms.uMudDetailStrength.value,
      };
    },
  };
}
