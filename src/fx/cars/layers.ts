// Layered car paint: metallic or pearl base, flake, clear coat with orange peel, scratches, dust, rain and snow.
// Also carbon weave, glass weather and tire sidewalls. Chained onto whatever material a mesh carries.
import * as THREE from "three";
import { LAYER, releaseLayerTexture, takeLayerTexture } from "./layerMaps";
import type { FxState, Quality } from "./types";

export type LayerPart = "paint" | "glass" | "trim" | "tire" | "rim" | "decal";
export type Finish = "metallic" | "pearl" | "solid";

export interface FinishSpec {
  /** How far flakes tilt out of the base coat. */
  flake: number;
  /** Strength of the colour shift towards grazing angles. */
  pearl: number;
  /** Drop in brightness of the base coat from face on to grazing. */
  flop: number;
}

export const FINISHES: Record<Finish, FinishSpec> = {
  metallic: { flake: 0.34, pearl: 0, flop: 0.42 },
  pearl: { flake: 0.2, pearl: 1, flop: 0.26 },
  solid: { flake: 0, pearl: 0, flop: 0.1 },
};

const BY_CAR: Record<string, Finish> = { "harbor-gt": "metallic", "lakeshore-rs": "solid", "queen-compact": "pearl", "don-valley-v8": "metallic" };
export const finishFor = (carId: string): Finish => BY_CAR[carId] ?? "metallic";

export interface Wear {
  /** Road film, 0 clean to 1 filthy. */
  dirt: number;
  /** Water standing on the body, 0 to 1. */
  rain: number;
  /** Snow lying on flat panels, 0 to 1. */
  snow: number;
}

/** A car that was washed this morning, not one straight from the factory. */
export const CLEAN = 0.12;
const MAX_DIRT = 0.95;

export function startWear(weather: FxState["weather"]): Wear {
  return { dirt: CLEAN, rain: weather === "rain" ? 1 : 0, snow: weather === "snow" ? 0.7 : 0 };
}

/**
 * Dirt follows distance, not time, so a parked car stays as it is and a skipped ahead race still arrives dirty.
 * Rain makes spray and snow makes slush, and both are worse than dust. Water and snow build and clear over time.
 */
export function stepWear(wear: Wear, metres: number, dt: number, speedKmh: number, weather: FxState["weather"]): Wear {
  // One bad frame must not stick, because every later value builds on this one.
  if (![metres, dt, speedKmh].every(Number.isFinite)) return wear;
  const rate = weather === "rain" ? 1 / 3200 : weather === "snow" ? 1 / 3800 : 1 / 5200;
  const travelled = Math.max(0, metres);
  wear.dirt = Math.max(wear.dirt, MAX_DIRT - (MAX_DIRT - wear.dirt) * Math.exp(-travelled * rate));
  const ease = (from: number, to: number, seconds: number): number => to + (from - to) * Math.exp(-Math.max(0, dt) / seconds);
  wear.rain = ease(wear.rain, weather === "rain" ? 1 : 0, weather === "rain" ? 3 : 14);
  // Wind keeps a fast car from building the full depth of a parked one.
  const lying = weather === "snow" ? 1 - 0.35 * Math.min(1, speedKmh / 160) : 0;
  wear.snow = ease(wear.snow, lying, weather === "snow" ? 18 : 10);
  return wear;
}

export interface LayerUniforms {
  uCarMaps: { value: THREE.Texture | null };
  uCarOn: { value: number };
  uCarTime: { value: number };
  /** Dirt, rain, snow, speed from 0 to 1. */
  uCarWear: { value: THREE.Vector4 };
  /** Flake tilt, pearl, flop, scratch strength. */
  uCarFinish: { value: THREE.Vector4 };
  /** Height of the body origin over the road, front axle, rear axle. */
  uCarFrame: { value: THREE.Vector3 };
  /** How far the wind has pushed the rain streaks, in repeats of the pattern. */
  uCarFlow: { value: number };
  /** From the mesh to the car, only for models whose meshes are not in car space already. */
  uCarSpace?: { value: THREE.Matrix4 };
}

/** Scratches are ours to draw only while the surfaces stream does not draw its own. */
export const SCRATCH = { full: 1, shared: 0.3 } as const;

export class PaintLayers {
  private texture: THREE.DataArrayTexture | null = null;
  private readonly on = { value: 1 };
  private readonly time = { value: 0 };
  private common: LayerUniforms | null = null;
  private readonly maps: { value: THREE.Texture | null } = { value: null };

  constructor(private readonly quality: Quality) {}

  /** Uniforms for one car. The on switch, clock and texture are common to all of them. */
  uniforms(finish: FinishSpec, frame: { ground: number; front: number; rear: number }): LayerUniforms {
    this.maps.value = this.texture ??= takeLayerTexture();
    return {
      uCarMaps: this.maps,
      uCarOn: this.on,
      uCarTime: this.time,
      uCarWear: { value: new THREE.Vector4(CLEAN, 0, 0, 0) },
      uCarFinish: { value: new THREE.Vector4(finish.flake, finish.pearl, finish.flop, SCRATCH.full) },
      uCarFrame: { value: new THREE.Vector3(frame.ground, frame.front, frame.rear) },
      uCarFlow: { value: 0 },
    };
  }

  /** Uniforms for the parts all cars share. They outlive any one car, so each frame copies in the player's values. */
  share(from: LayerUniforms): LayerUniforms {
    const to = (this.common ??= this.uniforms(FINISHES.solid, { ground: 0, front: 0, rear: 0 }));
    to.uCarWear.value.copy(from.uCarWear.value);
    to.uCarFinish.value.copy(from.uCarFinish.value);
    to.uCarFrame.value.copy(from.uCarFrame.value);
    to.uCarFlow.value = from.uCarFlow.value;
    return to;
  }

  enable(on: boolean): void {
    this.on.value = on ? 1 : 0;
  }

  tick(dt: number): void {
    this.time.value = (this.time.value + dt) % 1000;
  }

  /** Adds the layers once per material. The materials stream hands out new copies, so this is called every frame. */
  apply(material: THREE.MeshStandardMaterial, part: LayerPart, uniforms: LayerUniforms): void {
    if (material.userData.fxCarLayers) return;
    Object.defineProperty(material.userData, "fxCarLayers", { value: part, configurable: true });
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey;
    const fine = this.quality !== "low";
    const spaced = Boolean(uniforms.uCarSpace);
    material.onBeforeCompile = function (shader, renderer) {
      before.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = weaveVertex(shader.vertexShader, spaced);
      shader.fragmentShader = weaveFragment(shader.fragmentShader, part, fine);
    };
    material.customProgramCacheKey = function () {
      return `${key.call(this)}|car-layers:${part}:${fine ? 1 : 0}${spaced ? ":spaced" : ""}`;
    };
    material.needsUpdate = true;
  }

  dispose(): void {
    if (this.texture) releaseLayerTexture();
    this.texture = null;
    this.maps.value = null;
  }
}

/**
 * Tires and trim carry marks in vertex alpha, which three.js also multiplies into the opacity of a see-through
 * material. The ghost car is one, so its copies go back to one even opacity.
 */
export function evenOpacity(material: THREE.Material): void {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n  diffuseColor.a = opacity;");
  };
  material.customProgramCacheKey = function () {
    return `${key.call(this)}|even-opacity`;
  };
}

/** Most cars are modelled straight in car space. */
const OWN = /* glsl */ `  vCarPos = position;
  vCarNor = normal;
  mat3 carTurn = normalMatrix;
  #ifdef USE_INSTANCING
    carTurn = normalMatrix * mat3(instanceMatrix);
  #endif`;

/** Others bring a transform per mesh. Undoing it leaves the axes of the car as the camera sees them. */
const SPACED = /* glsl */ `  mat3 carBack = inverse(mat3(uCarSpace));
  vCarPos = (uCarSpace * vec4(position, 1.0)).xyz;
  vCarNor = normalize(normal * carBack);
  mat3 carTurn = mat3(modelViewMatrix) * carBack;
  carTurn = mat3(normalize(carTurn[0]), normalize(carTurn[1]), normalize(carTurn[2]));`;

export function weaveVertex(source: string, spaced = false): string {
  return source
    .replace("#include <common>", `#include <common>
${spaced ? "uniform mat4 uCarSpace;\n" : ""}varying vec3 vCarPos;
varying vec3 vCarNor;
varying vec3 vCarX;
varying vec3 vCarY;
varying vec3 vCarZ;`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
${spaced ? SPACED : OWN}
  vCarX = carTurn[0];
  vCarY = carTurn[1];
  vCarZ = carTurn[2];`);
}

const PARS = /* glsl */ `
uniform highp sampler2DArray uCarMaps;
uniform float uCarOn;
uniform float uCarTime;
uniform vec4 uCarWear;
uniform vec4 uCarFinish;
uniform vec3 uCarFrame;
uniform float uCarFlow;
varying vec3 vCarPos;
varying vec3 vCarNor;
varying vec3 vCarX;
varying vec3 vCarY;
varying vec3 vCarZ;
vec2 carUv, carDx, carDy;
vec3 carU, carV;
float carDirt = 0.0, carSnow = 0.0, carWater = 0.0, carSpark = 0.0, carHair = 0.0, carGloss = 0.0;
vec2 carCoat = vec2(0.0), carFlake = vec2(0.0), carDrift = vec2(0.0);
// Flat projection along the axis the panel faces. Gradients come from the position, so the switch leaves no seam of blurry pixels.
void carProject() {
  vec3 n = abs(vCarNor);
  vec3 dx = dFdx(vCarPos), dy = dFdy(vCarPos);
  if (n.y > max(n.x, n.z)) { carUv = vCarPos.xz; carDx = dx.xz; carDy = dy.xz; carU = vCarX; carV = vCarZ; }
  else if (n.x > n.z) { carUv = vCarPos.zy; carDx = dx.zy; carDy = dy.zy; carU = vCarZ; carV = vCarY; }
  else { carUv = vCarPos.xy; carDx = dx.xy; carDy = dy.xy; carU = vCarX; carV = vCarY; }
}
vec4 carMap(float layer, float metres, vec2 shift) {
  return textureGrad(uCarMaps, vec3(carUv / metres + shift, layer), carDx / metres, carDy / metres);
}
vec3 carTilt(vec3 n, vec2 slope) {
  return normalize(n + carU * slope.x + carV * slope.y);
}
`;

const at = (layer: number): string => layer.toFixed(1);

/** Dirt shared by paint and glass: thrown up behind the wheels, thickest along the sills and on the tail. */
const DIRT = /* glsl */ `
  float carHigh = vCarPos.y + uCarFrame.x;
  float carCloud = carMap(${at(LAYER.wear)}, 1.3, vec2(0.13, 0.41)).g;
  float carGrit = carMap(${at(LAYER.wear)}, 0.19, vec2(0.3, 0.7)).g * 0.6 + carMap(${at(LAYER.runs)}, 0.37, vec2(0.0)).a * 0.4;
  float carLow = 1.0 - smoothstep(0.1, 0.78, carHigh + (carCloud - 0.5) * 0.3);
  vec2 carAft = (vec2(uCarFrame.y, uCarFrame.z) - 0.5 - vCarPos.z) / 0.42;
  float carSpray = (exp(-carAft.x * carAft.x) + exp(-carAft.y * carAft.y)) * (1.0 - smoothstep(0.25, 0.85, carHigh)) * smoothstep(0.1, 0.75, abs(vCarNor.x));
  float carTail = smoothstep(0.4, 0.9, -vCarNor.z) * (1.0 - 0.5 * smoothstep(0.4, 1.0, carHigh));
  float carFlat = smoothstep(0.5, 0.95, vCarNor.y);
  float carFilm = (0.1 + 0.16 * carFlat) * (1.0 - 0.75 * uCarWear.y);
  carDirt = uCarWear.x * (carFilm + 0.72 * carLow + 0.5 * carSpray + 0.3 * carTail) * (0.5 + carCloud);
  // Spray lands as specks that merge into a crust as it thickens.
  carDirt = clamp(carDirt + (carGrit - 0.5) * 1.5 * carDirt * (1.0 - 0.6 * carDirt), 0.0, 0.88);
  vec3 carSoil = mix(vec3(0.215, 0.168, 0.115), vec3(0.085, 0.068, 0.05), max(uCarWear.y, uCarWear.z * 0.6));
`;

const WATER = /* glsl */ `
  if (uCarWear.y > 0.01) {
    float carUp = smoothstep(0.1, 0.75, vCarNor.y);
    vec4 bead = carMap(${at(LAYER.drops)}, 0.52, vec2(0.0));
    vec4 fine = carMap(${at(LAYER.drops)}, 0.23, vec2(0.37, 0.19));
    float keep = CAR_KEEP * uCarWear.y;
    // Beads smaller than a pixel would only read as grain, so each size goes as it gets too small to draw.
    float texel = max(length(carDx), length(carDy));
    float big = 1.0 - smoothstep(0.003, 0.009, texel), little = 1.0 - smoothstep(0.0012, 0.0035, texel);
    float beads = big * bead.b * step(bead.a, keep * (0.12 + 0.2 * carUp)), small = little * fine.b * step(fine.a, keep * 0.2);
    float slide = uCarTime * 0.05;
    vec4 run = carMap(${at(LAYER.runs)}, 0.62, vec2(abs(vCarNor.x) > abs(vCarNor.z) ? uCarFlow : 0.0, slide));
    float runs = run.b * uCarWear.y * (1.0 - carUp);
    carCoat += (bead.rg - 0.5) * step(0.001, beads) * big * 1.3 + (fine.rg - 0.5) * step(0.001, small) * little * 0.9 + (run.rg - 0.5) * step(0.02, runs) * big * 1.1;
    carWater = clamp(max(beads, max(small * 0.8, runs)), 0.0, 1.0);
    // Each bead is a small lens: a hot spot on the side of the sky and a dark rim opposite.
    vec2 lens = (bead.rg - 0.5) * step(0.001, beads) * big + (fine.rg - 0.5) * step(0.001, small) * little + (run.rg - 0.5) * step(0.02, runs) * big * 0.6;
    float face = dot(lens, vec2(0.5, 0.86));
    carSpark = smoothstep(0.05, 0.16, face) - 0.8 * smoothstep(0.04, 0.2, -face);
    carDirt *= 1.0 - 0.75 * runs;
  }
`;

const SNOW = /* glsl */ `
  if (uCarWear.z > 0.01) {
    vec4 crust = carMap(${at(LAYER.runs)}, 0.5, vec2(0.0));
    float lump = carMap(${at(LAYER.wear)}, 0.8, vec2(0.6, 0.2)).g;
    // Flat panels fill first. The ragged edge creeps down the shoulders as more falls, and the crust catches light on its lumps.
    float ragged = (1.0 - smoothstep(0.86, 0.97, vCarNor.y)) * 0.34 + 0.1;
    float lie = vCarNor.y + (lump - 0.5) * ragged + (crust.a - 0.5) * ragged * 0.5;
    float line = 1.02 - 0.44 * uCarWear.z;
    carSnow = smoothstep(line - 0.1, line + 0.07, lie) * smoothstep(0.35, 0.6, carHigh);
    carDrift = (vec2(carMap(0.0, 0.8, vec2(0.62, 0.2)).g, carMap(0.0, 0.8, vec2(0.6, 0.22)).g) - lump) * -2.2 - (crust.a - 0.5) * 0.22;
    carSnow = max(carSnow, 0.22 * uCarWear.z * smoothstep(0.55, 0.8, crust.a) * smoothstep(-0.1, 0.5, vCarNor.y));
  }
`;

/** The library tints its own dirt, wetness and snow into the base colour. These layers draw all three themselves. */
const PLAIN = /* glsl */ `
  diffuseColor.rgb = carPlain;
  #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
    diffuseColor.rgb *= vColor.rgb;
  #endif
`;

const PAINT = /* glsl */ `
  carProject();
  float carFar = length(vViewPosition);
  float carFace = clamp(abs(dot(normalize(vNormal), normalize(vViewPosition))), 0.0, 1.0);
  ${DIRT}
  // Flakes lie flat in the base coat, so it is brightest face on and sinks towards the edges of each panel.
  float carEdge = pow(1.0 - carFace, 1.6);
  diffuseColor.rgb *= mix(1.0 + 0.22 * uCarFinish.z, 1.0 - uCarFinish.z, carEdge);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7 + vec3(0.2, 0.17, 0.24), uCarFinish.y * carEdge * 0.45);
#ifdef CAR_FINE
  vec4 wear = carMap(${at(LAYER.wear)}, 0.46, vec2(0.0));
  carHair = wear.r * uCarFinish.w * (1.0 - smoothstep(2.5, 9.0, carFar));
  // Orange peel: the lacquer never dries perfectly flat. Only readable from about a metre away.
  carCoat += (carMap(${at(LAYER.wear)}, 0.3, vec2(0.5)).ba - 0.5) * 0.05 * (1.0 - smoothstep(0.8, 3.2, carFar));
  if (uCarFinish.x > 0.0 && carFar < 3.4) {
    vec4 flake = carMap(${at(LAYER.flake)}, 0.62, vec2(0.0));
    // A flake smaller than a pixel belongs to the smooth colour. Drawn any sooner, the whole panel turns to sand.
    float near = 1.0 - smoothstep(0.0009, 0.0026, max(length(carDx), length(carDy)));
    // Most flakes lie almost flat. The few that stand up are the ones that flash round a highlight.
    float stand = flake.b * flake.b * flake.b;
    carFlake = (flake.rg - 0.5) * (0.25 + 2.2 * stand) * uCarFinish.x * near;
    diffuseColor.rgb *= 1.0 + (stand - 0.25) * 0.3 * near * uCarFinish.x / 0.34;
  }
  #define CAR_KEEP 1.0
  ${WATER}
#endif
  ${SNOW}
  // Long scratches go through to the pale primer, fine ones only catch the light.
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.5 + vec3(0.2), smoothstep(0.5, 0.95, carHair) * 0.55);
  diffuseColor.rgb = mix(diffuseColor.rgb, carSoil, carDirt);
  diffuseColor.rgb *= 1.0 - 0.16 * uCarWear.y - 0.14 * carWater;
  diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 + 0.55 * min(0.0, carSpark)), vec3(0.62, 0.68, 0.74), 0.55 * max(0.0, carSpark));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), carSnow);
`;

const GLASS = /* glsl */ `
  carProject();
  ${DIRT}
  carDirt *= 0.45;
#ifdef CAR_FINE
  // The wipers keep the middle of the windshield nearly clear.
  float carWiped = smoothstep(0.2, 0.4, vCarNor.z) * (1.0 - smoothstep(0.5, 0.62, abs(vCarPos.x)));
  #define CAR_KEEP (1.0 - 0.72 * carWiped)
  ${WATER}
  carDirt *= 1.0 - 0.8 * carWiped;
#else
  float carWiped = 0.0;
#endif
  ${SNOW}
  carSnow *= 1.0 - carWiped;
  diffuseColor.rgb = mix(diffuseColor.rgb, carSoil, carDirt);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), carSnow);
  diffuseColor.a = mix(diffuseColor.a, 1.0, max(carSnow * 0.94, max(carDirt * 0.7, carWater * 0.16)));
`;

/** Parts built with a vertex alpha under one are carbon. The material is opaque, so that alpha is free to carry the mark. */
const TRIM = /* glsl */ `
  float carCarbon = 0.0;
#if defined(USE_COLOR_ALPHA)
  carCarbon = step(vColor.a, 0.75);
#endif
  carProject();
  ${DIRT}
  if (carCarbon > 0.5) {
    vec4 tow = carMap(${at(LAYER.weave)}, 0.16, vec2(0.0));
    // Each tow is a bundle of fibres: it lights up when the light lies across it.
    vec3 along = tow.g > 0.5 ? carV : carU;
    float sheen = 1.0 - abs(dot(normalize(along), normalize(vViewPosition)));
    diffuseColor.rgb = mix(vec3(0.012), vec3(0.085, 0.088, 0.094), tow.r * (0.25 + 0.75 * sheen * sheen));
    carCoat = vec2(0.0);
    carFlake = (tow.g > 0.5 ? vec2(tow.a - 0.64, 0.0) : vec2(0.0, tow.a - 0.64)) * 0.12;
    carGloss = 1.0;
  }
  ${SNOW}
  diffuseColor.rgb = mix(diffuseColor.rgb, carSoil, carDirt * 0.5);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), carSnow);
`;

/** Tires keep their place on the sidewall in vertex alpha: 0 at the rim, 1 at the tread. */
const TIRE = /* glsl */ `
  float carWall = 0.0;
#if defined(USE_COLOR_ALPHA)
  carWall = smoothstep(0.55, 0.85, vCarNor.x);
  #ifdef CAR_FINE
  if (carWall > 0.0) {
    vec2 spoke = vCarPos.yz;
    float r2 = max(1e-4, dot(spoke, spoke));
    vec2 turn = vec2(-spoke.y, spoke.x) / r2;
    float k = 3.0 / 6.2831853;
    vec2 uv = vec2(atan(spoke.y, spoke.x) * -k, (vColor.a - 0.2) / 0.62);
    vec2 dx = vec2(-dot(turn, dFdx(spoke)) * k, dFdx(vColor.a) / 0.62), dy = vec2(-dot(turn, dFdy(spoke)) * k, dFdy(vColor.a) / 0.62);
    float inside = step(0.0, uv.y) * step(uv.y, 1.0);
    float letter = textureGrad(uCarMaps, vec3(uv.x, 1.0 - uv.y, ${at(LAYER.weave)}), vec2(dx.x, -dx.y), vec2(dy.x, -dy.y)).b * inside;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.2, 0.205), letter * 0.8 * carWall);
  }
  #endif
#endif
  carGloss = carWall * 0.55;
  carDirt = uCarWear.x * mix(0.5, 0.26, carWall);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.15, 0.135, 0.115), vec3(0.03), uCarWear.y), carDirt);
`;

const RIM = /* glsl */ `
  // Brake dust gathers round the hub and in the corners of the spokes.
  float carHub = 1.0 - smoothstep(0.06, 0.24, length(vCarPos.yz));
  carDirt = uCarWear.x * (0.2 + 0.35 * carHub);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.085, 0.07), carDirt);
`;

/** Panel gaps, plates and race numbers get dirty with the paint round them and vanish under the snow. */
const DECAL = /* glsl */ `
  carProject();
  ${DIRT}
  ${SNOW}
  diffuseColor.rgb = mix(diffuseColor.rgb, carSoil, carDirt * 0.75);
  diffuseColor.a *= 1.0 - smoothstep(0.15, 0.7, carSnow);
`;

const COLOUR: Record<LayerPart, string> = { paint: PAINT, glass: GLASS, trim: TRIM, tire: TIRE, rim: RIM, decal: DECAL };

const FINISH_SURFACE = /* glsl */ `
  if (uCarOn > 0.5) {
    float carDull = max(carDirt, carSnow);
    roughnessFactor = mix(roughnessFactor, mix(0.88, 0.7, carSnow), carDull);
    roughnessFactor = mix(roughnessFactor, 0.14, carWater * 0.8);
    metalnessFactor *= 1.0 - carDull;
    CAR_ROUGH
  }
`;

const COAT = /* glsl */ `
#ifdef USE_CLEARCOAT
  if (uCarOn > 0.5) {
    float carBare = 1.0 - min(1.0, carDirt * 0.92 + carSnow);
    material.clearcoat *= carBare;
    // Modern lacquer over flake throws back more than bare resin would, and water on top adds its own sheet.
    material.clearcoatF0 = vec3(0.075 + 0.02 * uCarWear.y);
    material.clearcoatRoughness = clamp(material.clearcoatRoughness + carHair * 0.16 + carDirt * 0.45, 0.02, 1.0);
  }
#endif
`;

/** Fine scratches show where the sun or a lamp is nearly mirrored: they circle every highlight. */
const GLINT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
  if (uCarOn > 0.5 && carHair > 0.01) {
    vec3 bounce = reflect(-geometryViewDir, normal);
    float close = pow(max(dot(bounce, directionalLights[0].direction), 0.0), 10.0);
    float lit = 1.0;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    if (receiveShadow && close > 0.002) {
      lit = getShadow(
        directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]
      );
    }
    #endif
    reflectedLight.directSpecular += directionalLights[0].color * lit * carHair * close * 0.07 * (1.0 - carDirt) * (1.0 - carSnow);
  }
#endif
`;

export function weaveFragment(source: string, part: LayerPart, fine: boolean): string {
  const bends = part === "paint" || part === "glass" || part === "trim";
  const rough = part === "trim" ? "roughnessFactor = mix(roughnessFactor, 0.2, carGloss * (1.0 - carDull));" : part === "tire" ? "roughnessFactor = mix(roughnessFactor, 0.5, carGloss);" : "";
  let out = source
    .replace("#include <common>", `#include <common>\n${fine ? "#define CAR_FINE" : ""}\n${PARS}`)
    .replace("#include <map_fragment>", `vec3 carPlain = diffuseColor.rgb;\n#include <map_fragment>`)
    .replace("#include <color_fragment>", `#include <color_fragment>\n  if (uCarOn > 0.5) {\n${part === "decal" ? "" : PLAIN}${COLOUR[part]}\n  }`)
    .replace("#include <normal_fragment_begin>", `${FINISH_SURFACE.replace("CAR_ROUGH", rough)}\n#include <normal_fragment_begin>`);
  if (bends) {
    // Flake and weave bend the base coat only. Peel and water sit on the lacquer, or on the surface itself where there is none.
    out = out
      .replace("#include <clearcoat_normal_fragment_begin>", `
  if (uCarOn > 0.5) {
    normal = carTilt(normal, carFlake * (1.0 - carDirt) * (1.0 - carSnow) + carDrift * carSnow);
    #ifndef USE_CLEARCOAT
      normal = carTilt(normal, carCoat * (1.0 - carSnow));
    #endif
  }
#include <clearcoat_normal_fragment_begin>`)
      .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>
#ifdef USE_CLEARCOAT
  if (uCarOn > 0.5) clearcoatNormal = carTilt(clearcoatNormal, carCoat * (1.0 - carSnow));
#endif`);
  }
  if (part === "paint") {
    out = out
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>\n${COAT}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n${GLINT}`);
  }
  return out;
}
