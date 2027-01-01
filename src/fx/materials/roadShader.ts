import type * as THREE from "three";
import { CRACK_MASK, GRAIN_METERS, GRID_ANGLE, MACRO_METERS, PAINT_LOSS, PATCH_CELL, PATCH_SHARE, ROAD_ALBEDO, ROAD_ROUGH, WEAR_METERS, WHEEL_POLISH, WHEEL_WIDTH } from "./roadWear";
import { PUDDLE_GLSL } from "./puddles";
import { LANE_METERS } from "../../render/roadSpace";

const f = (value: number) => value.toFixed(5);

/** Shader cost steps. 0 is for the low preset and CPU rasterizers, 2 for the high preset. */
export type RoadTier = 0 | 1 | 2;

export function injectRoadVertex(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>
attribute vec4 aRoad;
attribute vec4 aRoadDir;
varying vec4 vRoad;
varying vec4 vRoadDir;`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
vRoad = aRoad;
vRoadDir = aRoadDir;`);
}

export const ROAD_PARS = `
varying vec4 vRoad;
varying vec4 vRoadDir;
uniform sampler2D uRoadGrain;
uniform sampler2D uRoadWear;
uniform sampler2D uRoadIron;
uniform float uRoadKind;

vec4 fxCell(vec2 p) {
  vec4 q = fract(p.xyxy * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}

float fxBand(float value, float half_, float soft) {
  return clamp((half_ - abs(value)) / soft + 0.5, 0.0, 1.0);
}
${PUDDLE_GLSL}`;

// Everything about one road pixel is worked out once here. The roughness and normal steps reuse it.
export const ROAD_ALBEDO_STEP = `
float fxRoadRough = 0.9;
float fxRoadIron = 0.0;
float fxRoadPuddle = 0.0;
vec2 fxRoadSlope = vec2(0.0);
{
  vec2 xz = vFxWorldPos.xz;
  vec2 wx = dFdx(xz);
  vec2 wy = dFdy(xz);
  float amount = uImperfection;
  // 0 is a street, 1 is paint on one, 2 is open paved ground without covers or utility cuts.
  bool paintKind = uRoadKind > 0.5 && uRoadKind < 1.5;
  bool lotKind = uRoadKind > 1.5;
  float wet = clamp(uWetness, 0.0, 1.0);
  // Where streets cross, both ribbons use the same world space pattern, so they cannot flicker.
  bool street = vRoad.z > 0.01 && vRoad.w > 0.0;
  vec2 dir = street ? normalize(vRoadDir.xy) : vec2(${f(Math.cos(GRID_ANGLE))}, ${f(Math.sin(GRID_ANGLE))});
  vec2 side = vec2(-dir.y, dir.x);
  float halfWidth = street ? vRoad.z : 6.3;
  vec2 rd = street ? vRoad.xy : vec2(dot(xz, dir), dot(xz, side));
  vec2 gx = vec2(dot(wx, dir), dot(wx, side));
  vec2 gy = vec2(dot(wy, dir), dot(wy, side));
  vec2 soft = max(abs(gx) + abs(gy), vec2(0.004));
  float lanes = max(1.0, floor(halfWidth / ${f(LANE_METERS / 2)} + 0.5));
  float laneWidth = halfWidth * 2.0 / lanes;
  float lane = (rd.y + halfWidth) / laneWidth;
  float inLane = (fract(lane) - 0.5) * laneWidth;

  vec4 grain = textureGrad(uRoadGrain, xz / ${f(GRAIN_METERS)}, wx / ${f(GRAIN_METERS)}, wy / ${f(GRAIN_METERS)});
  float macro = textureGrad(uRoadWear, xz / ${f(MACRO_METERS)}, wx / ${f(MACRO_METERS)}, wy / ${f(MACRO_METERS)}).a;
  vec2 wearUv = vec2(rd.x / ${f(WEAR_METERS)}, street ? lane * 0.25 : rd.y / ${f(WEAR_METERS)});
  vec2 wearX = gx / ${f(WEAR_METERS)};
  vec2 wearY = gy / ${f(WEAR_METERS)};
  vec4 wear = textureGrad(uRoadWear, wearUv, wearX, wearY);
  float cloud = wear.a;
  vec2 here = wear.rg;
  float pick = smoothstep(${f(CRACK_MASK[0])}, ${f(CRACK_MASK[1])}, macro);
  #if FX_ROAD_TIER > 0
  {
    // A second, mirrored and longer reading swaps in by area, so the tile never lines up with itself.
    vec2 flip = vec2(0.6173, -1.0);
    vec4 other = textureGrad(uRoadWear, wearUv * flip + vec2(0.37, 0.0), wearX * flip, wearY * flip);
    wear.rgb = mix(other.rgb, wear.rgb, pick);
    cloud = mix(cloud, other.a, 0.5);
  }
  #else
    wear.rg *= pick;
  #endif

  // Streets are paved lane by lane in long runs, and each run ages to its own grey.
  float runAt = rd.x / 87.0 + 0.31 * floor(lane * 0.5);
  vec4 paving = fxCell(vec2(floor(runAt), street ? floor(lane * 0.5) : 9.0));
  float run = paving.x;
  // Some runs were resurfaced last summer, others are overdue. Cracks gather in the old ones.
  float age = clamp(smoothstep(0.15, 0.75, paving.y) + (0.5 - macro) * 1.2, 0.08, 1.0);
  float tone = 1.0 + (run - 0.5) * 0.24 + (macro - 0.46) * 0.5 + (cloud - 0.46) * 0.42;
  float runJoint = street ? fxBand(min(fract(runAt), 1.0 - fract(runAt)) * 87.0, 0.018, soft.x) : 0.0;

  // Traffic wanders a little, so the worn bands do too.
  float sway = (macro - 0.5) * 0.6;
  float track = (abs(inLane + sway) - 0.83) / ${f(WHEEL_WIDTH)};
  float wheel = street ? exp(-track * track) * (0.55 + 0.45 * smoothstep(0.25, 0.6, cloud)) : 0.0;
  float drip = (inLane + sway) / 0.36;
  float oil = street ? exp(-drip * drip) * smoothstep(0.3, 0.72, cloud + macro * 0.3) : 0.0;
  float approach = street ? 1.0 - smoothstep(1.0, 15.0, vRoad.w) : 0.0;
  float rubber = wheel * approach * smoothstep(0.34, 0.6, cloud);
  float gutter = street ? smoothstep(0.75, 0.05, halfWidth - abs(rd.y)) : 0.0;

  // Utility cuts. At most one per cell, sawn square to the street and sealed at the joint.
  float strip = street ? halfWidth : 6.3;
  vec2 cellSize = vec2(${f(PATCH_CELL)}, strip);
  vec2 cell = floor(rd / cellSize);
  vec4 h = fxCell(cell + 17.0);
  float cut = 0.0;
  float seam = 0.0;
  float cutTone = 0.0;
  if (!lotKind && h.x < ${f(PATCH_SHARE)}) {
    vec4 k = fxCell(cell + 71.0);
    vec2 size = h.y < 0.3 ? vec2(0.32 + k.x * 0.3, strip * 0.5) : vec2(0.7 + k.x * k.x * 4.6, 0.45 + k.y * 1.05);
    size.y = min(size.y, strip * 0.5);
    vec2 room = max(vec2(0.0), cellSize * 0.5 - size - vec2(0.06, 0.0));
    vec2 centre = (cell + 0.5) * cellSize + (k.zw * 2.0 - 1.0) * room;
    vec2 away = abs(rd - centre) - size;
    vec2 fill = clamp(0.5 - away / soft, 0.0, 1.0);
    cut = fill.x * fill.y;
    vec2 lip = clamp((0.03 - abs(away)) / soft + 0.5, 0.0, 1.0) * clamp(0.5 - (away - 0.03) / soft, 0.0, 1.0).yx;
    seam = max(lip.x, lip.y) * step(0.25, h.z);
    cutTone = h.w < 0.6 ? 0.58 + h.z * 0.18 : 1.14 + h.z * 0.16;
  }

  float tired = smoothstep(0.60, 0.72, macro + (cloud - 0.5) * 0.35) * (street ? 0.25 + 0.75 * wheel : 0.5);
  float crack = clamp(wear.r + wear.b * tired * 0.9, 0.0, 1.0) * (1.0 - cut * 0.85) * age * amount;
  float tar = wear.g * (1.0 - cut * 0.9) * smoothstep(0.02, 0.3, cloud);
  tar = max(tar, max(seam * 0.85, runJoint * 0.8)) * amount;

  // Covers and grates.
  vec2 spot = vec2(1e3);
  float spotSize = 1.0;
  vec2 quarter = vec2(0.0);
  float round_ = 1.0;
  vec4 m = fxCell(vec2(floor(rd.x / 36.0), street ? 3.0 : floor(rd.y / 18.0) + 40.0));
  {
    vec2 at = vec2((floor(rd.x / 36.0) + 0.1 + 0.8 * m.x) * 36.0, street
      ? -halfWidth + (floor(m.y * lanes) + 0.5) * laneWidth + (m.w - 0.5) * 0.7
      : (floor(rd.y / 18.0) + 0.15 + 0.7 * m.y) * 18.0);
    vec2 d = rd - at;
    if (!lotKind && m.z < 0.72 && max(abs(d.x), abs(d.y)) < 0.8) {
      spot = d;
      spotSize = 0.76;
      quarter.x = step(0.36, m.z);
    }
  }
  if (street) {
    vec4 b = fxCell(vec2(floor(rd.x / 29.0), rd.y > 0.0 ? 5.0 : 6.0));
    vec2 d = vec2(rd.x - (floor(rd.x / 29.0) + 0.1 + 0.8 * b.x) * 29.0, halfWidth - abs(rd.y) - 0.36);
    if (b.y < 0.8 && max(abs(d.x), abs(d.y)) < 0.6) {
      spot = d;
      spotSize = 0.64;
      quarter = vec2(0.0, 1.0);
      round_ = 0.0;
    }
    #if FX_ROAD_TIER > 0
    vec4 v = fxCell(vec2(floor(rd.x / 15.0), 8.0));
    d = vec2(rd.x - (floor(rd.x / 15.0) + 0.1 + 0.8 * v.x) * 15.0, rd.y - (v.y * 2.0 - 1.0) * (halfWidth - 0.8));
    if (v.z < 0.5 && max(abs(d.x), abs(d.y)) < 0.25) {
      spot = d;
      spotSize = 0.2;
      quarter = vec2(1.0);
      round_ = 1.0;
    }
    #endif
  }
  vec4 iron = vec4(0.5, 0.5, 0.0, 0.0);
  float collar = 0.0;
  float collarSeam = 0.0;
  if (spot.x < 100.0) {
    vec2 local = spot / spotSize;
    float reach = mix(max(abs(local.x), abs(local.y)), length(local), round_);
    float blur = max(soft.x, soft.y) / spotSize;
    collar = clamp((0.74 - reach) / blur + 0.5, 0.0, 1.0);
    collarSeam = clamp((0.028 - abs(reach - 0.73)) / blur + 0.5, 0.0, 1.0);
    if (max(abs(local.x), abs(local.y)) < 0.5) {
      iron = textureGrad(uRoadIron, (local + 0.5 + quarter) * 0.5, gx / spotSize * 0.5, gy / spotSize * 0.5);
    }
  }
  float metal = iron.a * amount;

  vec3 base = vec3(${ROAD_ALBEDO.map(f).join(", ")});
  vec3 ground = paintKind ? base : diffuseColor.rgb * (lotKind ? 0.7 : 1.0);
  float stones = mix(1.0, grain.r * 2.0, 0.7);
  float worn = mix(1.0, tone, amount);
  worn *= mix(1.0, cutTone, cut * amount);
  worn *= mix(1.0, 0.74, collar * amount);
  worn *= 1.0 + wheel * 0.15 * amount;
  worn *= 1.0 - oil * 0.32 * amount;
  worn *= 1.0 - gutter * 0.3 * amount;
  worn *= 1.0 - rubber * 0.5 * amount;
  ground *= worn * mix(stones, 1.0, max(rubber * 0.5, cut * 0.25));
  ground *= 1.0 - crack * 0.8;
  vec3 tarColor = vec3(0.021, 0.020, 0.021);
  float tarred = max(tar, collarSeam * 0.8 * amount);
  ground = mix(ground, tarColor, tarred * 0.92);
  // Repainted streets keep a grey ghost of the old line beside the new one.
  float laneEdge = min(fract(lane), 1.0 - fract(lane)) * laneWidth;
  float ghost = street ? fxBand(laneEdge - 0.34, 0.05, soft.y) * step(0.5, fract(lane)) * step(1.0, halfWidth - abs(rd.y))
    * smoothstep(0.5, 0.62, macro) : 0.0;
  ground = mix(ground, vec3(0.24), ghost * 0.3 * grain.a * amount);
  ground = mix(ground, vec3(0.095, 0.082, 0.070) * (0.25 + 0.95 * iron.b), metal);

  // Tyres polish the stones in their path. Between them the surface stays open and dull, a little by the run.
  fxRoadRough = ${f(ROAD_ROUGH)} + (cloud - 0.5) * 0.14 + (run - 0.5) * 0.08 - (grain.a - 0.5) * 0.10;
  fxRoadRough -= (wheel * ${f(WHEEL_POLISH)} + oil * 0.14) * amount;
  fxRoadRough += (cutTone < 1.0 ? -0.16 : 0.04) * cut * amount;
  fxRoadRough = mix(fxRoadRough, 0.36, tarred * 0.9);
  fxRoadRough = mix(fxRoadRough, 0.46, metal);
  fxRoadRough = mix(fxRoadRough, 0.97, crack);
  fxRoadIron = metal;

  // Slopes along x and z. Mipmaps flatten them with distance.
  vec2 slope = (grain.gb - 0.5) * (1.0 - wheel * 0.45) * 0.9 * (1.0 - tarred * 0.75) * (1.0 - metal);
  vec2 ironSlope = (iron.rg - 0.5) * 2.0 * metal;
  slope += dir * ironSlope.x + side * ironSlope.y;
  #if FX_ROAD_TIER > 1
  {
    float e = 1.3 / 1024.0;
    vec2 a = textureGrad(uRoadWear, wearUv + vec2(e, 0.0), wearX, wearY).rg;
    vec2 b = textureGrad(uRoadWear, wearUv + vec2(0.0, e), wearX, wearY).rg;
    vec2 rise = vec2((a.r - here.r) - (a.g - here.g) * 0.6, (b.r - here.r) - (b.g - here.g) * 0.6);
    rise *= pick * 1.1 * (1.0 - cut) * (1.0 - metal) * amount;
    slope += dir * rise.x + side * rise.y;
  }
  #endif

  if (paintKind) {
    // Paint sits on the stones, so it wears off the tops first and breaks along cracks.
    vec3 paint = diffuseColor.rgb * (0.58 + 0.24 * cloud) * (0.85 + 0.3 * grain.r);
    float flake = textureGrad(uRoadWear, rd / 2.9, gx / 2.9, gy / 2.9).a;
    float edgeWear = vRoadDir.z == 0.0 ? 0.0 : smoothstep(0.5, 1.05, abs(vRoadDir.z));
    float loss = ${f(PAINT_LOSS[0])} + ${f(PAINT_LOSS[1])} * smoothstep(0.3, 0.66, cloud) + wheel * 0.2 + approach * 0.1 + edgeWear * 0.3;
    float film = smoothstep(loss - 0.16, loss + 0.16, flake * 0.62 + grain.a * 0.38);
    film = mix(0.92, film, 0.92 * amount);
    film *= (1.0 - crack * 0.9) * (1.0 - tar * 0.85) * (1.0 - metal);
    ground = mix(ground, paint, film);
    fxRoadRough = mix(fxRoadRough, 0.62, film);
    slope *= 1.0 - film * 0.5;
  }

  // Water films everything, then stands in ruts, along the kerb and in the low spots.
  if (wet > 0.001) fxRoadPuddle = fxPuddle(xz, vRoad, wet);
  ground *= 1.0 - wet * mix(0.42, 0.62, fxRoadPuddle);
  fxRoadRough = mix(fxRoadRough, fxRoadRough * 0.5, min(1.0, wet * 1.6));
  fxRoadRough = mix(fxRoadRough, 0.05, fxRoadPuddle);
  slope *= 1.0 - fxRoadPuddle * 0.95;

  float snow = clamp(uSnow, 0.0, 1.0);
  if (snow > 0.001) {
    // Tyres keep the wheel paths thin while snow banks up between them and at the kerb.
    float cover = clamp(snow * (1.7 - wheel * 1.15 + gutter * 0.5 + (cloud - 0.5) * 0.9), 0.0, 1.0);
    ground = mix(ground, vec3(0.80, 0.83, 0.87), cover * 0.92);
    fxRoadRough = mix(fxRoadRough, 0.7, cover);
    slope *= 1.0 - min(1.0, cover * 1.6);
    fxRoadIron *= 1.0 - cover;
  }
  diffuseColor.rgb = ground * (1.0 - uDirt * 0.2);
  fxRoadSlope = slope;
}
`;

export const ROAD_ROUGHNESS_STEP = `
roughnessFactor = clamp(fxRoadRough, 0.045, 1.0);
`;

export const ROAD_METALNESS_STEP = `
metalnessFactor = mix(metalnessFactor, 0.55, fxRoadIron * (1.0 - fxRoadPuddle));
metalnessFactor = mix(metalnessFactor, min(0.18, metalnessFactor + 0.12), clamp(uWetness, 0.0, 1.0) * (1.0 - fxRoadIron));
`;

export const ROAD_NORMAL_STEP = `
normal = normalize(normal + mat3(viewMatrix) * vec3(fxRoadSlope.x, 0.0, fxRoadSlope.y));
`;
