import * as THREE from "three";
import { floorHeight } from "./data";
import { applyEnvMap, ensureSkylineEnvMap } from "./env";
import type { FacadeKind, SkylineQuality, TimeOfDay } from "./types";

export type GlassTint = "blue" | "teal" | "dark";

export interface FacadeMaterial extends THREE.MeshStandardMaterial {
  userData: {
    windows?: boolean;
    skylineFacade?: boolean;
    floorH?: number;
    bayW?: number;
    floorBase?: number;
    nightBoost?: number;
    glassTint?: GlassTint | "auto";
    mapped?: boolean;
    plain?: boolean;
    facadeMap?: THREE.Texture;
    shader?: unknown;
  };
}

const KIND_INDEX: Record<FacadeKind, number> = {
  glass: 0,
  condo: 1,
  concrete: 2,
  masonry: 3,
  brick: 4,
};

function isGlassTint(value: unknown): value is GlassTint {
  return value === "blue" || value === "teal" || value === "dark";
}

function bayWidth(kind: FacadeKind): number {
  if (kind === "condo") return 2.7;
  if (kind === "glass") return 1.72;
  if (kind === "brick") return 2.35;
  if (kind === "masonry") return 2.85;
  return 3.1;
}

function materialLook(kind: FacadeKind, tint: GlassTint | "auto"): {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
} {
  // Roughness and metalness here only matter until the shader has sorted glass from frame.
  if (kind === "glass") {
    if (tint === "dark") return { roughness: 0.2, metalness: 0.28, envMapIntensity: 0.78 };
    if (tint === "teal") return { roughness: 0.18, metalness: 0.26, envMapIntensity: 0.82 };
    return { roughness: 0.16, metalness: 0.26, envMapIntensity: 0.86 };
  }
  if (kind === "condo") return { roughness: 0.52, metalness: 0.06, envMapIntensity: 0.8 };
  if (kind === "brick") return { roughness: 0.9, metalness: 0.02, envMapIntensity: 0.6 };
  if (kind === "masonry") return { roughness: 0.84, metalness: 0.03, envMapIntensity: 0.62 };
  return { roughness: 0.82, metalness: 0.04, envMapIntensity: 0.64 };
}

/** Share of each unit period covered by [a, b], averaged over a pixel `w` wide. The shader uses the same sum. */
export function stripeCover(x: number, a: number, b: number, w: number): number {
  const width = Math.max(w, 1e-4);
  const upTo = (t: number) => Math.floor(t) * (b - a) + Math.min(b - a, Math.max(0, t - Math.floor(t) - a));
  return Math.min(1, Math.max(0, (upTo(x + width * 0.5) - upTo(x - width * 0.5)) / width));
}

/** The three choices a style number makes, each from 0 to 1. Geometry and shader agree on them. */
export function facadeStyle(style: number): [number, number, number] {
  const part = (step: number) => (style * step) % 1;
  return [part(0.61803399), part(0.75487767), part(0.56984029)];
}

const FACADE_PARS = `
varying vec3 vSkyWorld;
varying vec3 vSkyNormal;
varying vec2 vSkyUv;
varying vec4 vSkyTint;
uniform float uFloorH;
uniform float uFloorBase;
uniform float uBayW;
uniform float uKind;
uniform float uNight;
uniform float uDetail;
uniform float uPlain;
float skyRough;
float skyMetal;
vec3 skyGlow;
vec3 skyPaneTilt;
float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Exact average over the pixel, so grids settle into their mean colour with distance instead of shimmering.
float skyStripe(float x, float a, float b, float w) {
  w = max(w, 1e-4);
  float hi = x + 0.5 * w;
  float lo = x - 0.5 * w;
  float span = b - a;
  float up = floor(hi) * span + clamp(fract(hi) - a, 0.0, span);
  float down = floor(lo) * span + clamp(fract(lo) - a, 0.0, span);
  return clamp((up - down) / w, 0.0, 1.0);
}
float skyOnce(float x, float a, float b, float w) {
  w = max(w, 1e-4);
  return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0);
}
void skyFacade(inout vec3 albedo) {
  vec3 n = normalize(vSkyNormal);
  float wall = 1.0 - smoothstep(0.42, 0.78, abs(n.y));
  float roofFace = smoothstep(0.42, 0.78, n.y);
  float style = floor(vSkyTint.a * 255.0 + 0.5);
  float s1 = fract(style * 0.61803399);
  float s2 = fract(style * 0.75487767);
  float s3 = fract(style * 0.56984029);
  vec3 tint = vSkyTint.rgb * vSkyTint.rgb;
  float u = vSkyUv.x;
  float y = vSkyWorld.y;
  float wu = fwidth(u);
  float wy = fwidth(y);
  float fy = (y - uFloorBase) / uFloorH;
  float wf = wy / uFloorH;
  float bay = uBayW;
  skyGlow = vec3(0.0);
  skyPaneTilt = vec3(0.0);
  if (uPlain > 0.5) {
    albedo = mix(tint, vec3(0.3), roofFace);
    skyRough = 0.7;
    skyMetal = 0.0;
    return;
  }

  float pane = 0.0;
  vec3 solid = tint;
  vec3 glass = tint;
  float solidRough = 0.7;
  float glassMetal = 0.62;
  float cellW = bay;

  if (uKind < 0.5) {
    // Curtain wall: shadow box at each slab, mullions or proud fins, a louvred plant floor now and then.
    bay *= s1 < 0.5 ? 0.88 : 1.0;
    float box = mix(0.16, 0.36, s2);
    float spandrel = skyStripe(fy, 0.0, box, wf);
    bool fins = s3 > 0.58;
    float post = skyStripe(u / bay, 0.0, fins ? 0.13 : 0.055, wu / bay);
    float cap = skyStripe(fy, box, box + 0.025, wf);
    float plant = skyStripe((fy + style) / 21.0, 0.0, 0.06, wf / 21.0);
    vec3 metalwork = fins ? mix(vec3(0.52, 0.55, 0.57), tint * 1.4, 0.3) : mix(tint * 0.34, vec3(0.1), 0.3);
    vec3 boxCol = s1 > 0.62 ? mix(tint, vec3(0.44, 0.47, 0.49), 0.55) : tint * 0.55;
    pane = (1.0 - post) * (1.0 - spandrel) * (1.0 - cap) * (1.0 - plant);
    solid = mix(boxCol, metalwork, clamp(max(post, cap), 0.0, 1.0));
    solid = mix(solid, vec3(0.085, 0.09, 0.095) + 0.05 * skyStripe(y / 0.5, 0.0, 0.4, wy / 0.5), plant);
    solidRough = 0.42;
    cellW = bay;
  } else if (uKind < 1.5) {
    // Condominium: a white slab edge every floor, balconies stacked in bays, window wall between them.
    float slab = skyStripe(fy, 0.0, 0.1, wf);
    bool wrap = s1 < 0.34;
    float period = mix(8.0, 13.5, s2);
    float share = wrap ? 1.0 : mix(0.36, 0.62, s3);
    float balcony = wrap ? 1.0 : skyStripe(u / period + s1, 0.0, share, wu / period);
    float rail = skyStripe(fy, 0.1, 0.43, wf) * balcony;
    float shadow = skyStripe(fy, 0.66, 1.0, wf) * balcony;
    bay = 1.52;
    float post = skyStripe(u / bay, 0.0, 0.07, wu / bay);
    float pier = wrap ? skyStripe(u / period + s3, 0.0, 0.08, wu / period) : skyStripe(u / period + s1, share, share + 0.1, wu / period);
    float upstand = skyStripe(fy, 0.1, 0.24, wf) * (1.0 - balcony);
    bool pale = s3 > 0.4;
    vec3 slabCol = pale ? vec3(0.5, 0.505, 0.5) : vec3(0.3, 0.31, 0.32);
    vec3 railCol = s2 > 0.72 ? slabCol * 0.92 : mix(tint * 0.8, vec3(0.33, 0.38, 0.4), 0.5);
    vec3 pierCol = s2 < 0.4 ? vec3(0.13, 0.135, 0.145) : slabCol * 0.86;
    pane = (1.0 - slab) * (1.0 - post * 0.9) * (1.0 - pier) * (1.0 - upstand) * (1.0 - rail * 0.86);
    solid = mix(tint * 0.42, railCol, rail);
    solid = mix(solid, tint * 0.6, upstand);
    solid = mix(solid, pierCol, pier);
    solid = mix(solid, slabCol, slab);
    glass = tint * mix(1.0, 0.52, balcony);
    glass *= 1.0 - 0.55 * shadow;
    solidRough = 0.62;
    glassMetal = 0.5;
    cellW = bay * 2.0;
  } else {
    // Punched or ribbon windows in precast, limestone and brick.
    float wide = uKind < 2.5 ? mix(0.46, 0.76, s1) : mix(0.36, 0.52, s1);
    float tall = uKind < 2.5 ? mix(0.42, 0.6, s2) : mix(0.46, 0.58, s2);
    bool ribbon = uKind < 2.5 && s3 > 0.7;
    float across = ribbon ? 1.0 - skyStripe(u / bay, 0.0, 0.05, wu / bay) : skyStripe(u / bay, 0.5 - wide * 0.5, 0.5 + wide * 0.5, wu / bay);
    float opening = skyStripe(fy, 0.3, 0.3 + tall, wf);
    pane = across * opening;
    float sill = skyStripe(fy, 0.25, 0.3, wf) * across;
    float reveal = skyStripe(fy, 0.3 + tall - 0.07, 0.3 + tall, wf) * across;
    float joint = skyStripe(fy, 0.0, 0.02, wf);
    solid *= 1.0 + 0.14 * sill;
    solid *= 1.0 - 0.34 * joint;
    if (uKind > 3.5) {
      float course = skyStripe(y / 0.075, 0.0, 0.14, wy / 0.075);
      float keep = 1.0 - smoothstep(0.2, 0.7, wy / 0.075);
      float brick = skyHash(floor(vec2(u / 0.22 + mod(floor(y / 0.075), 2.0) * 0.5, y / 0.075)));
      solid *= mix(1.0, 0.8 + 0.4 * brick, keep);
      solid = mix(solid, vec3(0.45, 0.42, 0.38), course * keep * 0.55);
    }
    glass = vec3(0.13, 0.16, 0.18) * (1.0 - 0.5 * reveal);
    solidRough = 0.84;
    glassMetal = 0.4;
  }

  // Rooms differ: blinds half down, lamps, curtains. Fades to the mean once a pane is smaller than a pixel.
  vec2 cell = vec2(floor(u / cellW), floor(fy));
  float room = skyHash(cell + style * 0.37);
  float near = (1.0 - smoothstep(0.35, 1.0, max(wu / cellW, wf))) * uDetail;
  float blind = step(0.74, room) * step(0.45 + 0.4 * fract(room * 17.0), fract(fy));
  glass *= mix(1.0, 0.84 + 0.32 * fract(room * 7.0), near);
  glass = mix(glass, vec3(0.34, 0.34, 0.32), (0.3 * blind) * near + 0.03 * (1.0 - near));
  skyPaneTilt = (vec3(fract(room * 31.0), fract(room * 57.0), fract(room * 91.0)) - 0.5) * 0.028 * near * pane;

  // Street wall: shop glass, doors, a sign band and a canopy.
  float street = wall * (1.0 - smoothstep(4.18, 4.55, y)) * step(0.02, y);
  if (street > 0.001) {
    float shop = max(skyStripe(u / 3.35, 0.06, 0.72, wu / 3.35) * skyOnce(y, 0.45, 3.1, wy), skyStripe(u / 3.35, 0.78, 0.97, wu / 3.35) * skyOnce(y, 0.05, 2.5, wy));
    vec3 front = mix(mix(solid, vec3(0.13, 0.135, 0.14), 0.7), vec3(0.06, 0.065, 0.07), skyOnce(y, 3.3, 3.75, wy));
    solid = mix(solid, front, street);
    glass = mix(glass, vec3(0.1, 0.12, 0.13), street);
    pane = mix(pane, shop, street);
  }

  albedo = mix(solid, glass, pane);
  skyRough = mix(solidRough, 0.1, pane);
  skyMetal = glassMetal * pane;

  float occupied = mix(0.24, 0.6, s2);
  float lit = mix(occupied, step(1.0 - occupied, fract(room * 3.7)) * (0.5 + fract(room * 23.0)), near);
  float shopLit = mix(0.7, step(0.3, skyHash(vec2(floor(u / 3.35), style))), 1.0 - smoothstep(0.4, 1.0, wu / 3.35));
  lit = mix(lit, shopLit, street);
  vec3 lamp = mix(vec3(1.0, 0.66, 0.34), vec3(0.95, 0.9, 0.8), step(0.72, fract(room * 11.0)) * near + 0.25 * (1.0 - near));
  if (uKind < 0.5) lamp = mix(lamp, vec3(0.92, 0.95, 1.0), 0.45);
  skyGlow = lamp * pane * wall * lit * uNight * 0.24;

  // Roof membrane with a darker rim of ballast and broad weathering.
  float coat = s3 < 0.4 ? 0.42 : s3 < 0.78 ? 0.27 : 0.15;
  vec2 p = vSkyWorld.xz;
  float patchy = sin(p.x * 0.21 + style) * sin(p.y * 0.17 - style * 0.5);
  float seam = max(skyStripe(p.x / 2.4, 0.0, 0.03, fwidth(p.x) / 2.4), skyStripe(p.y / 2.4, 0.0, 0.03, fwidth(p.y) / 2.4));
  vec3 membrane = vec3(coat, coat * 1.005, coat * 1.01) * (1.0 + 0.08 * patchy) * (1.0 - 0.2 * seam);
  // Air handlers, hatches and vents with a strip of shade beside them. Painted on, so a bare podium costs nothing extra.
  vec2 lot = p / 8.5;
  vec2 lotId = floor(lot);
  float gearHash = skyHash(lotId + style);
  vec2 inLot = fract(lot) - vec2(0.5 + 0.16 * (fract(gearHash * 13.0) - 0.5), 0.5);
  vec2 half2 = vec2(0.13 + 0.15 * fract(gearHash * 29.0), 0.1 + 0.1 * fract(gearHash * 41.0));
  float gearW = max(length(fwidth(lot)), 1e-4);
  vec2 edgeIn = half2 - abs(inLot);
  vec2 edgeShade = half2 - abs(inLot - vec2(0.05, 0.07));
  float gear = clamp(min(edgeIn.x, edgeIn.y) / gearW + 0.5, 0.0, 1.0);
  float shade2 = clamp(min(edgeShade.x, edgeShade.y) / gearW + 0.5, 0.0, 1.0);
  float hasGear = step(0.66, gearHash) * (1.0 - smoothstep(0.25, 0.9, gearW));
  membrane = mix(membrane, membrane * 0.38, shade2 * hasGear);
  membrane = mix(membrane, vec3(0.36, 0.37, 0.38) * (0.7 + 0.5 * fract(gearHash * 7.0)) * (0.8 + 0.2 * skyStripe(p.x / 0.5, 0.0, 0.5, fwidth(p.x) / 0.5)), gear * hasGear);
  albedo = mix(albedo, membrane, roofFace);
  skyRough = mix(skyRough, 0.9, roofFace);
  skyMetal *= 1.0 - roofFace;
  float under = smoothstep(0.42, 0.78, -n.y);
  albedo = mix(albedo, vec3(0.2), under);
  skyMetal *= 1.0 - under;
  skyPaneTilt *= wall;
}
`;

const TILE_CELLS = 8;

function tileHash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Faint stains and panel tone. The shader draws the windows, so this stays close to white. */
function paintFacadeTile(kind: FacadeKind): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const cell = canvas.width / TILE_CELLS;
  const spread = kind === "glass" ? 7 : 18;
  for (let row = 0; row < TILE_CELLS; row++) {
    for (let col = 0; col < TILE_CELLS; col++) {
      const tone = Math.round(254 - tileHash(col + 1.7, row + 3.1) * spread);
      ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
      ctx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
  return canvas;
}

function facadeMap(kind: FacadeKind, tint: GlassTint | "auto"): THREE.CanvasTexture | null {
  const canvas = paintFacadeTile(kind);
  if (!canvas) return null;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  map.repeat.set(1 / (bayWidth(kind) * TILE_CELLS), 1 / (floorHeight(kind) * TILE_CELLS));
  map.name = `skyline-facade-${kind}-${tint}`;
  return map;
}

export function createFacadeMaterial(kind: FacadeKind, quality: SkylineQuality): FacadeMaterial;
export function createFacadeMaterial(kind: FacadeKind, quality: SkylineQuality, tint: GlassTint): FacadeMaterial;
export function createFacadeMaterial(
  kind: FacadeKind,
  quality: SkylineQuality,
  tint?: GlassTint,
): FacadeMaterial {
  const glassTint: GlassTint | "auto" = kind === "glass" ? (isGlassTint(tint) ? tint : "blue") : "auto";
  const look = materialLook(kind, glassTint);
  const map = facadeMap(kind, glassTint);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: look.roughness,
    metalness: look.metalness,
    envMapIntensity: look.envMapIntensity,
  }) as FacadeMaterial;
  material.userData.windows = true;
  material.userData.skylineFacade = true;
  material.userData.floorH = floorHeight(kind);
  material.userData.bayW = bayWidth(kind);
  material.userData.nightBoost = 0;
  material.userData.glassTint = glassTint;
  material.userData.mapped = Boolean(map);
  if (map) {
    material.userData.facadeMap = map;
    material.addEventListener("dispose", () => map.dispose());
  }
  if (kind === "glass" || kind === "condo") {
    ensureSkylineEnvMap();
    applyEnvMap(material);
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorH = { value: material.userData.floorH ?? 3.3 };
    shader.uniforms.uFloorBase = { value: material.userData.floorBase ?? 0 };
    shader.uniforms.uBayW = { value: material.userData.bayW ?? 2.6 };
    shader.uniforms.uKind = { value: KIND_INDEX[kind] };
    shader.uniforms.uNight = { value: material.userData.nightBoost ?? 0 };
    shader.uniforms.uDetail = { value: quality === "low" ? 0.55 : quality === "medium" ? 0.84 : 1 };
    shader.uniforms.uPlain = { value: material.userData.plain ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aTint;\nvarying vec3 vSkyWorld;\nvarying vec3 vSkyNormal;\nvarying vec2 vSkyUv;\nvarying vec4 vSkyTint;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvSkyWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSkyNormal = normalize(mat3(modelMatrix) * objectNormal);\nvSkyUv = uv;\nvSkyTint = aTint;",
      );
    // The facade goes in ahead of the map, so stains, grime, rain and snow from the surface pass land on top of it.
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FACADE_PARS}`)
      .replace("#include <map_fragment>", "skyFacade(diffuseColor.rgb);\n#include <map_fragment>")
      .replace("#include <roughnessmap_fragment>", "#define roughness skyRough\n#include <roughnessmap_fragment>\n#undef roughness")
      .replace("#include <metalnessmap_fragment>", "#define metalness skyMetal\n#include <metalnessmap_fragment>\n#undef metalness")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(skyPaneTilt, 0.0)).xyz);")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance = skyGlow;")
      // Streets, neighbours and haze fill the shade, so it is never as blue as the open sky overhead.
      .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
        #ifdef RE_IndirectDiffuse
          irradiance = mix(irradiance, dot(irradiance, vec3(0.3, 0.5, 0.2)) * vec3(1.06, 1.0, 0.94), 0.72) * 1.55;
        #endif
        #ifdef RE_IndirectSpecular
          radiance = mix(radiance, dot(radiance, vec3(0.3, 0.5, 0.2)) * vec3(1.02, 1.0, 0.98), 0.3);
        #endif`);
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => "skyline-facade-v25";
  return material;
}

/** Flat walls for the facade toggle. */
export function setFacadePlain(material: THREE.Material, plain: boolean): void {
  const facade = material as FacadeMaterial;
  if (!facade.userData?.skylineFacade) return;
  facade.userData.plain = plain;
  const shader = facade.userData.shader as { uniforms?: { uPlain?: { value: number } } } | undefined;
  if (shader?.uniforms?.uPlain) shader.uniforms.uPlain.value = plain ? 1 : 0;
}

export function setFacadeNight(material: THREE.Material, timeOfDay: TimeOfDay): void {
  const facade = material as FacadeMaterial;
  if (!facade.userData?.skylineFacade) return;
  const night = timeOfDay === "night" ? 1.15 : timeOfDay === "dusk" ? 0.45 : 0.04;
  facade.userData.nightBoost = night;
  const shader = facade.userData.shader as { uniforms?: { uNight?: { value: number } } } | undefined;
  if (shader?.uniforms?.uNight) shader.uniforms.uNight.value = night;
}

export { applyEnvMap, ensureSkylineEnvMap };
