/**
 * Roughness map system for surfaces
 * Controls surface material roughness based on conditions:
 * - Ice patches: very low roughness (0.05-0.15) for mirror-like reflections
 * - Wet roads: moderate roughness (0.2-0.4) for glossy appearance
 * - Puddles: low roughness (~0.1) for water reflections
 * - Dry asphalt: high roughness (0.6-0.8) for matte appearance
 * - Rubber tire marks: very high roughness (0.85-0.95)
 * - Snow: moderate roughness (0.4-0.6) depending on compaction
 *
 * Works through cloned overlay materials without editing src/fx/materials.
 */

import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import {
  MASK_GLSL_SNOW,
  MASK_GLSL_PUDDLE,
  MASK_GLSL_WET,
  MASK_GLSL_ICE,
  icePatchMask,
  puddleMask,
  wetPatchMask,
  snowMask,
} from "./masks";
import { TrackRingBuffer, TRACK_BUFFER_SIZES } from "./normals";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";
import { NOISE_BUDGETS, fbm, smoothstep, clamp01, type NoiseQuality } from "./noise";
import { createOverlayGeometry, markContactOverlay } from "./overlayGeom";

// Roughness constants for different surface types
export const ROUGHNESS_VALUES = {
  // Ice: very shiny, mirror-like
  iceMin: 0.05,
  iceMax: 0.15,

  // Puddles: very glossy water surface
  puddle: 0.10,

  // Wet roads: moderately reflective
  wetMin: 0.20,
  wetMax: 0.40,

  // Snow: moderate roughness
  freshSnow: 0.55,
  compactedSnow: 0.40,

  // Dry asphalt: matte
  dryAsphaltMin: 0.60,
  dryAsphaltMax: 0.80,

  // Road markings: slightly glossier than asphalt
  roadMarking: 0.50,

  // Rubber tire marks: very matte
  rubberMin: 0.85,
  rubberMax: 0.95,
} as const;

// Track buffer coverage for tire marks (metres)
const RUBBER_TRACK_COVERAGE = 200;

export interface RoughnessOptions {
  quality?: NoiseQuality;
  seed?: number;
  temperature?: number; // -20 to 5 Celsius, affects ice glossiness
}

/**
 * Calculate ice roughness based on temperature
 * Colder temperatures produce more glassy (lower roughness) ice
 */
export function iceRoughness(
  iceMask: number,
  temperature: number = 0
): number {
  if (iceMask <= 0) return 1;

  // Colder = lower roughness (more glassy)
  // At -20C: minimum roughness, at 0C: maximum roughness
  const tempFactor = clamp01((temperature + 20) / 20);
  const baseRoughness = ROUGHNESS_VALUES.iceMin +
    (ROUGHNESS_VALUES.iceMax - ROUGHNESS_VALUES.iceMin) * tempFactor;

  return baseRoughness;
}

/**
 * Calculate wet road roughness based on wetness intensity
 * Heavier rain = glossier (lower roughness)
 */
export function wetRoughness(wetMask: number, wetness: number): number {
  if (wetMask <= 0) return 1;

  // Higher wetness = lower roughness
  const wetFactor = clamp01(wetness);
  return ROUGHNESS_VALUES.wetMax -
    (ROUGHNESS_VALUES.wetMax - ROUGHNESS_VALUES.wetMin) * wetFactor;
}

/**
 * Calculate snow roughness based on compaction from tire tracks
 * Fresh snow has higher roughness, compacted snow is glossier
 */
export function snowRoughness(snowMask: number, trackDepth: number): number {
  if (snowMask <= 0) return 1;

  // Track depth indicates compaction (0-1)
  const compaction = clamp01(trackDepth);
  return ROUGHNESS_VALUES.freshSnow -
    (ROUGHNESS_VALUES.freshSnow - ROUGHNESS_VALUES.compactedSnow) * compaction;
}

/**
 * Calculate dry asphalt base roughness with procedural variation
 */
export function dryAsphaltRoughness(x: number, z: number, seed: number = 0): number {
  // Use fbm for natural variation across the surface
  const variation = fbm(x * 0.05, z * 0.05, { octaves: 2, seed: seed + 201 });
  return ROUGHNESS_VALUES.dryAsphaltMin +
    (ROUGHNESS_VALUES.dryAsphaltMax - ROUGHNESS_VALUES.dryAsphaltMin) * variation;
}

/**
 * Detect road markings using procedural patterns
 * Returns 0-1 where 1 indicates road marking
 */
export function roadMarkingMask(x: number, z: number, seed: number = 0): number {
  // Lane markings are typically spaced at regular intervals
  // Use stretched noise along the Z axis (direction of travel)
  const laneNoise = fbm(x * 0.4, z * 0.02, { octaves: 2, seed: seed + 211 });
  const laneMask = smoothstep(0.65, 0.75, laneNoise);

  // Crosswalk markings at intersections
  const crosswalkNoise = fbm(x * 0.03, z * 0.5, { octaves: 2, seed: seed + 223 });
  const crosswalkMask = smoothstep(0.7, 0.8, crosswalkNoise);

  return clamp01(Math.max(laneMask, crosswalkMask));
}

/**
 * Detect rubber tire marks from racing line
 * Returns 0-1 where 1 indicates heavy rubber deposit
 */
export function rubberDepositMask(
  x: number,
  z: number,
  trackDepth: number,
  seed: number = 0
): number {
  // Rubber accumulates where cars brake, accelerate, and corner
  // Use ridged noise for the streaky appearance
  const base = fbm(x * 0.15, z * 0.05, { octaves: 2, seed: seed + 237 });
  const streak = smoothstep(0.5, 0.7, base);

  // More rubber where there are tire tracks
  const trackBoost = clamp01(trackDepth * 1.5);

  return clamp01(streak * 0.6 + trackBoost * 0.4);
}

/**
 * Combined roughness calculation at a world position
 * Layer priorities: ice > puddles > wet > snow > rubber > marking > dry
 */
export function getRoughnessAt(
  x: number,
  z: number,
  state: {
    wetness: number;
    snowCover: number;
    temperature?: number;
  },
  trackDepth: number = 0,
  options: RoughnessOptions = {}
): number {
  const { quality = "medium", seed = 0, temperature = 0 } = options;
  const maskOptions = { quality, seed };

  // Sample all masks
  const ice = icePatchMask(x, z, state.snowCover, state.wetness, maskOptions);
  const puddle = puddleMask(x, z, state.wetness, maskOptions);
  const wet = wetPatchMask(x, z, state.wetness, maskOptions);
  const snow = snowMask(x, 0, z, state.snowCover, maskOptions);

  // Calculate component roughness values
  const iceR = iceRoughness(ice, temperature);
  const puddleR = ROUGHNESS_VALUES.puddle;
  const wetR = wetRoughness(wet, state.wetness);
  const snowR = snowRoughness(snow, trackDepth);
  const rubberMask = rubberDepositMask(x, z, trackDepth, seed);
  const rubberR = ROUGHNESS_VALUES.rubberMin +
    (ROUGHNESS_VALUES.rubberMax - ROUGHNESS_VALUES.rubberMin) * rubberMask;
  const markingMask = roadMarkingMask(x, z, seed);
  const markingR = ROUGHNESS_VALUES.roadMarking;
  const dryR = dryAsphaltRoughness(x, z, seed);

  // Layer blending with priorities (lower roughness wins when present)
  // Start with dry asphalt as base
  let roughness = dryR;

  // Apply road marking (slightly glossier)
  roughness = roughness * (1 - markingMask) + markingR * markingMask;

  // Apply rubber deposits (very matte)
  const rubberInfluence = rubberMask * (1 - snow * 0.8) * (1 - state.wetness * 0.5);
  roughness = roughness * (1 - rubberInfluence) + rubberR * rubberInfluence;

  // Apply snow (overrides rubber)
  roughness = roughness * (1 - snow) + snowR * snow;

  // Apply wet patches (overrides snow and dry)
  roughness = roughness * (1 - wet) + wetR * wet;

  // Apply puddles (overrides wet)
  roughness = roughness * (1 - puddle) + puddleR * puddle;

  // Apply ice (highest priority, overrides everything)
  roughness = roughness * (1 - ice) + iceR * ice;

  return clamp01(roughness);
}

// GLSL uniforms interface
interface RoughnessUniforms extends Record<string, THREE.IUniform> {
  uWetness: { value: number };
  uSnowCover: { value: number };
  uTemperature: { value: number };
  uOctaves: { value: number };
  uSeed: { value: number };
  uEnabled: { value: number };
  uTrackHeightMap: { value: THREE.Texture | null };
  uTrackCenter: { value: THREE.Vector2 };
  uTrackCoverage: { value: number };
}

function createRoughnessUniforms(): RoughnessUniforms {
  return {
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uTemperature: { value: 0 },
    uOctaves: { value: 3 },
    uSeed: { value: 0 },
    uEnabled: { value: 1 },
    uTrackHeightMap: { value: null },
    uTrackCenter: { value: new THREE.Vector2(0, 0) },
    uTrackCoverage: { value: RUBBER_TRACK_COVERAGE },
  };
}

// GLSL chunk for roughness calculation
export const ROUGHNESS_GLSL = /* glsl */ `
// Roughness constants
const float ROUGHNESS_ICE_MIN = 0.05;
const float ROUGHNESS_ICE_MAX = 0.15;
const float ROUGHNESS_PUDDLE = 0.10;
const float ROUGHNESS_WET_MIN = 0.20;
const float ROUGHNESS_WET_MAX = 0.40;
const float ROUGHNESS_FRESH_SNOW = 0.55;
const float ROUGHNESS_COMPACTED_SNOW = 0.40;
const float ROUGHNESS_DRY_MIN = 0.60;
const float ROUGHNESS_DRY_MAX = 0.80;
const float ROUGHNESS_MARKING = 0.50;
const float ROUGHNESS_RUBBER_MIN = 0.85;
const float ROUGHNESS_RUBBER_MAX = 0.95;

uniform float uWetness;
uniform float uSnowCover;
uniform float uTemperature;
uniform int uOctaves;
uniform float uSeed;
uniform sampler2D uTrackHeightMap;
uniform vec2 uTrackCenter;
uniform float uTrackCoverage;

float sampleTrackDepth(vec2 worldXZ) {
  vec2 rel = worldXZ - uTrackCenter;
  float halfCov = uTrackCoverage * 0.5;
  if (abs(rel.x) > halfCov || abs(rel.y) > halfCov) {
    return 0.0;
  }
  vec2 uv = rel / uTrackCoverage + 0.5;
  return texture2D(uTrackHeightMap, uv).r;
}

float calcIceRoughness(float iceMask, float temperature) {
  if (iceMask <= 0.0) return 1.0;
  float tempFactor = clamp((temperature + 20.0) / 20.0, 0.0, 1.0);
  return ROUGHNESS_ICE_MIN + (ROUGHNESS_ICE_MAX - ROUGHNESS_ICE_MIN) * tempFactor;
}

float calcWetRoughness(float wetMask, float wetness) {
  if (wetMask <= 0.0) return 1.0;
  float wetFactor = clamp(wetness, 0.0, 1.0);
  return ROUGHNESS_WET_MAX - (ROUGHNESS_WET_MAX - ROUGHNESS_WET_MIN) * wetFactor;
}

float calcSnowRoughness(float snowMask, float trackDepth) {
  if (snowMask <= 0.0) return 1.0;
  float compaction = clamp(trackDepth, 0.0, 1.0);
  return ROUGHNESS_FRESH_SNOW - (ROUGHNESS_FRESH_SNOW - ROUGHNESS_COMPACTED_SNOW) * compaction;
}

float calcDryAsphaltRoughness(vec2 pos, float seed) {
  float variation = surfFbmSeeded(pos * 0.05, 2, seed + 201.0);
  return ROUGHNESS_DRY_MIN + (ROUGHNESS_DRY_MAX - ROUGHNESS_DRY_MIN) * variation;
}

float calcRoadMarkingMask(vec2 pos, float seed) {
  float laneNoise = surfFbmSeeded(pos * vec2(0.4, 0.02), 2, seed + 211.0);
  float laneMask = smoothstep(0.65, 0.75, laneNoise);
  float crosswalkNoise = surfFbmSeeded(pos * vec2(0.03, 0.5), 2, seed + 223.0);
  float crosswalkMask = smoothstep(0.7, 0.8, crosswalkNoise);
  return clamp(max(laneMask, crosswalkMask), 0.0, 1.0);
}

float calcRubberDepositMask(vec2 pos, float trackDepth, float seed) {
  float base = surfFbmSeeded(pos * vec2(0.15, 0.05), 2, seed + 237.0);
  float streak = smoothstep(0.5, 0.7, base);
  float trackBoost = clamp(trackDepth * 1.5, 0.0, 1.0);
  return clamp(streak * 0.6 + trackBoost * 0.4, 0.0, 1.0);
}

float surfaceRoughness(vec2 worldXZ, float baseRoughness) {
  // Sample track depth for rubber and snow compaction
  float trackDepth = sampleTrackDepth(worldXZ);
  
  // Sample all masks
  float ice = surfIcePatchMask(worldXZ, uSnowCover, uWetness, uOctaves, uSeed);
  float puddle = surfPuddleMask(worldXZ, uWetness, uOctaves, uSeed);
  float wet = surfWetPatchMask(worldXZ, uWetness, uOctaves, uSeed);
  float snow = surfSnowMask(vec3(worldXZ.x, 0.0, worldXZ.y), uSnowCover, uOctaves, uSeed);
  
  // Calculate component roughness values
  float iceR = calcIceRoughness(ice, uTemperature);
  float puddleR = ROUGHNESS_PUDDLE;
  float wetR = calcWetRoughness(wet, uWetness);
  float snowR = calcSnowRoughness(snow, trackDepth);
  
  float rubberMask = calcRubberDepositMask(worldXZ, trackDepth, uSeed);
  float rubberR = ROUGHNESS_RUBBER_MIN + (ROUGHNESS_RUBBER_MAX - ROUGHNESS_RUBBER_MIN) * rubberMask;
  
  float markingMask = calcRoadMarkingMask(worldXZ, uSeed);
  float markingR = ROUGHNESS_MARKING;
  
  float dryR = calcDryAsphaltRoughness(worldXZ, uSeed);
  
  // Layer blending with priorities
  float roughness = dryR;
  
  // Apply road marking
  roughness = roughness * (1.0 - markingMask) + markingR * markingMask;
  
  // Apply rubber deposits
  float rubberInfluence = rubberMask * (1.0 - snow * 0.8) * (1.0 - uWetness * 0.5);
  roughness = roughness * (1.0 - rubberInfluence) + rubberR * rubberInfluence;
  
  // Apply snow
  roughness = roughness * (1.0 - snow) + snowR * snow;
  
  // Apply wet patches
  roughness = roughness * (1.0 - wet) + wetR * wet;
  
  // Apply puddles
  roughness = roughness * (1.0 - puddle) + puddleR * puddle;
  
  // Apply ice (highest priority)
  roughness = roughness * (1.0 - ice) + iceR * ice;
  
  return clamp(roughness, 0.0, 1.0);
}
`;

// Roughness overlay vertex shader
const ROUGHNESS_OVERLAY_VERTEX = /* glsl */ `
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

function createRoughnessOverlayMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  const noiseGlsl = getNoiseGlsl(quality);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.SrcColorFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -8,
    uniforms: createRoughnessUniforms(),
    vertexShader: ROUGHNESS_OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_SNOW}
      ${MASK_GLSL_PUDDLE}
      ${MASK_GLSL_WET}
      ${MASK_GLSL_ICE}
      ${ROUGHNESS_GLSL}
      
      uniform float uEnabled;
      
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vDistToCamera;
      
      void main() {
        if (uEnabled < 0.5) discard;
        
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.3) discard;
        
        vec2 worldXZ = vWorldPos.xz;
        
        // Dry chase frames skip the wet and ice masks. Those masks only
        // change the overlay once rain or snow is present.
        float puddle = 0.0;
        float wet = 0.0;
        float ice = 0.0;
        if (uWetness > 0.05) {
          puddle = surfPuddleMask(worldXZ, uWetness, uOctaves, uSeed);
          wet = surfWetPatchMask(worldXZ, uWetness, uOctaves, uSeed);
        }
        if (uSnowCover > 0.05) {
          // The shared ice mask uses stretched ridged tracks, which read as
          // arrows once the overlay lifts them. Chase gloss uses warped blobs.
          vec2 iceWarp = vec2(
            surfFbmSeeded(worldXZ * 0.038, 3, 19.0),
            surfFbmSeeded(worldXZ * 0.038 + 13.0, 3, 27.0)
          );
          vec2 icePos = worldXZ + (iceWarp - 0.5) * 7.0;
          float sheet = surfFbmSeeded(icePos * 0.088, 3, 19.0);
          float lobe = surfFbmSeeded(icePos * 0.185 + 4.0, 3, 27.0);
          float bite = surfFbmSeeded(icePos * 0.36, 2, 33.0);
          float iceBlob = smoothstep(0.58, 0.70, sheet) * smoothstep(0.50, 0.64, lobe);
          iceBlob *= mix(0.42, 1.0, smoothstep(0.34, 0.56, bite));
          ice = iceBlob * smoothstep(0.12, 0.40, uSnowCover);
          // Keep wheel ruts darker than the glossy sheets beside them.
          float path = surfFbmSeeded(worldXZ * vec2(0.42, 0.05), 2, 9.0);
          float wheel = smoothstep(0.20, 0.52, path);
          ice *= mix(1.0, 0.06, wheel);
        }
        float roughness = 0.78 - wet * 0.22 - puddle * 0.58 - ice * 0.62;
        roughness = clamp(roughness, 0.04, 0.96);
        
        // Distance fade (roughness detail fades at distance)
        float distFade = 1.0 - smoothstep(50.0, 150.0, vDistToCamera);
        if (distFade < 0.01) discard;
        
        // The overlay modifies the apparent specularity
        // Low roughness = high specularity = bright highlights
        // High roughness = low specularity = diffuse
        float specularity = 1.0 - roughness;
        
        // Only show overlay where there's significant deviation from neutral.
        // Ice often lands near 0.5 roughness, so that gate must not hide ice.
        float iceHighlight = smoothstep(0.30, 0.52, ice);
        float neutralRoughness = 0.5;
        float deviation = abs(roughness - neutralRoughness);
        if (iceHighlight < 0.06 && deviation < 0.05) discard;
        
        // Encode roughness as luminance variation
        // < 0.5 roughness = brighter (more specular)
        // > 0.5 roughness = darker (more matte)
        // Dry asphalt stays near the base look. Wet film does not lift albedo.
        // Ice keeps a highlight later; rain puddles stay dark.
        // Snow itself stays matte. Only icy patches get the glossy lift.
        if (uSnowCover > 0.08 && iceHighlight < 0.06) discard;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float graze = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 1.15);
        float iceCore = smoothstep(0.36, 0.62, ice);
        // Ice only lifts. Cap the peak so glossy patches stay short of the
        // old white arrow clip, while chase p95 still rises.
        float iceSpec = iceHighlight * (0.48 + 0.08 * graze) + iceCore * 0.06;
        float wetLift = iceHighlight * 0.58;
        float lumaDelta = uSnowCover > 0.08
          ? clamp(iceSpec, 0.0, wetLift)
          : clamp((neutralRoughness - roughness) * 0.16, -0.025, 0.0);
        float modulate = 0.5 + lumaDelta * distFade * upFacing;
        gl_FragColor = vec4(vec3(modulate), 1.0);
      }
    `,
  });
}

export interface RoughnessSystem {
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  getRoughnessAt(x: number, z: number): number;
  ROUGHNESS_GLSL: string;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

const STORAGE_KEY = "toronto-fx-surfaces-roughness";

function loadEnabled(): boolean {
  try {
    const saved = window.localStorage?.getItem(STORAGE_KEY);
    if (saved !== null) {
      return JSON.parse(saved) === true;
    }
  } catch {
    // Storage unavailable
  }
  return true; // Default enabled
}

function saveEnabled(on: boolean): void {
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(on));
  } catch {
    // Storage unavailable
  }
}

export function createRoughnessSystem(ctx: SurfacesContext): RoughnessSystem {
  let quality = ctx.quality;
  let enabled = loadEnabled();
  let temperature = 0;

  const uniforms = createRoughnessUniforms();
  uniforms.uOctaves.value = NOISE_BUDGETS[quality].octaves;

  // Create track buffer for rubber marks and snow compaction
  const trackBuffer = new TrackRingBuffer(
    TRACK_BUFFER_SIZES[quality],
    RUBBER_TRACK_COVERAGE
  );
  uniforms.uTrackHeightMap.value = trackBuffer.texture;

  const roadGeometry = createOverlayGeometry(ctx, THREE);

  const material = createRoughnessOverlayMaterial(quality);
  Object.assign(material.uniforms, uniforms);

  const overlayMesh = new THREE.Mesh(roadGeometry, material);
  overlayMesh.name = "surfaces-roughness-overlay";
  // Draw after snow polish so icy highlights are not multiplied away.
  overlayMesh.renderOrder = 114;
  overlayMesh.position.y = 0.04; // 4cm lift
  markContactOverlay(overlayMesh);

  ctx.scene.add(overlayMesh);

  let lastState: SurfacesFrameState = {
    timeOfDay: "day",
    weather: "dry",
    wetness: 0,
    snowCover: 0,
    cameraMode: "chase",
    speedKmh: 0,
    inReplay: false,
    inMenu: true,
  };

  return {
    setEnabled(on: boolean) {
      enabled = on;
      uniforms.uEnabled.value = on ? 1 : 0;
      overlayMesh.visible = on;
      saveEnabled(on);
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      uniforms.uOctaves.value = NOISE_BUDGETS[q].octaves;

      // Rebuild track buffer with new size
      const newSize = TRACK_BUFFER_SIZES[q];
      if (newSize !== trackBuffer.size) {
        const center = trackBuffer.getCenter();
        const newBuffer = new TrackRingBuffer(newSize, RUBBER_TRACK_COVERAGE);
        newBuffer.recenter(center.x, center.z);
        uniforms.uTrackHeightMap.value = newBuffer.texture;
        trackBuffer.dispose();
        Object.assign(trackBuffer, newBuffer);
      }

      // Rebuild material
      overlayMesh.material = createRoughnessOverlayMaterial(q);
      Object.assign((overlayMesh.material as THREE.ShaderMaterial).uniforms, uniforms);
    },

    update(_dt: number, state: SurfacesFrameState) {
      lastState = state;
      uniforms.uWetness.value = state.wetness;
      uniforms.uSnowCover.value = state.snowCover;

      // Estimate temperature from snow cover
      // More snow = colder temperature
      temperature = state.snowCover > 0.5 ? -10 - state.snowCover * 10 : 5 - state.snowCover * 15;
      uniforms.uTemperature.value = temperature;

      // Recenter track buffer around camera
      const cameraPos = ctx.camera.getWorldPosition(new THREE.Vector3());
      trackBuffer.recenter(cameraPos.x, cameraPos.z);
      uniforms.uTrackCenter.value.set(trackBuffer.getCenter().x, trackBuffer.getCenter().z);

      // Sync track buffer
      if (state.wetness > 0.05 || state.snowCover > 0.05) trackBuffer.sync();

      // Show overlay only when relevant and not in menu
      overlayMesh.visible = enabled && !state.inMenu && (state.wetness > 0.05 || state.snowCover > 0.05);
    },

    getRoughnessAt(x: number, z: number): number {
      const trackDepth = trackBuffer.sampleHeight(x, z);
      return getRoughnessAt(x, z, lastState, trackDepth, {
        quality,
        seed: uniforms.uSeed.value,
        temperature,
      });
    },

    ROUGHNESS_GLSL,

    dispose() {
      ctx.scene.remove(overlayMesh);
      trackBuffer.dispose();
      overlayMesh.geometry.dispose();
      (overlayMesh.material as THREE.Material).dispose();
    },

    stats() {
      return {
        enabled,
        quality,
        temperature,
        wetness: lastState.wetness,
        snowCover: lastState.snowCover,
        trackBufferSize: trackBuffer.size,
      };
    },
  };
}
