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
    nightBoost?: number;
    glassTint?: GlassTint | "auto";
    mapped?: boolean;
    facadeMap?: THREE.Texture;
    facadeGlow?: THREE.Texture;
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

const TINT_INDEX: Record<GlassTint | "auto", number> = {
  auto: -1,
  blue: 0,
  teal: 1,
  dark: 2,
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
  if (kind === "glass") {
    if (tint === "dark") return { roughness: 0.2, metalness: 0.28, envMapIntensity: 0.58 };
    if (tint === "teal") return { roughness: 0.18, metalness: 0.26, envMapIntensity: 0.6 };
    return { roughness: 0.16, metalness: 0.26, envMapIntensity: 0.62 };
  }
  if (kind === "condo") return { roughness: 0.52, metalness: 0.06, envMapIntensity: 0.42 };
  if (kind === "brick") return { roughness: 0.9, metalness: 0.02, envMapIntensity: 0.12 };
  if (kind === "masonry") return { roughness: 0.84, metalness: 0.03, envMapIntensity: 0.16 };
  return { roughness: 0.82, metalness: 0.04, envMapIntensity: 0.18 };
}

const FACADE_PARS = `
varying vec3 vSkyWorld;
varying vec3 vSkyNormal;
uniform float uFloorH;
uniform float uBayW;
uniform float uKind;
uniform float uNight;
uniform float uDetail;
uniform float uTint;
uniform float uMapped;
uniform float uPhoto;
float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float skyAaBox(float f, float a, float b) {
  float w = max(fwidth(f), 1e-4);
  float cover = max(b - a, 0.0);
  float sharp = smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f));
  return mix(cover, sharp, 1.0 - smoothstep(0.55, 1.35, w));
}
float skyMullion(float f, float halfWidth) {
  float w = max(fwidth(f), 1e-4);
  float x = fract(f);
  float distEdge = min(x, 1.0 - x);
  float sharp = 1.0 - smoothstep(halfWidth - w, halfWidth + w, distEdge);
  float avg = clamp(halfWidth * 2.0, 0.0, 1.0);
  float fade = 1.0 - smoothstep(halfWidth * 0.85, halfWidth * 3.2, w);
  return mix(avg, sharp, fade);
}
float skyWallMask(vec3 n) {
  return 1.0 - smoothstep(0.42, 0.78, abs(n.y));
}
float skyRoofMask(vec3 n) {
  return smoothstep(0.42, 0.78, n.y);
}
float skyAlong(vec3 n) {
  vec2 tangent = vec2(-n.z, n.x);
  float len = max(length(tangent), 1e-4);
  return dot(vSkyWorld.xz, tangent / len);
}
float skyFacing() {
  vec3 n = normalize(vSkyNormal);
  vec3 view = normalize(cameraPosition - vSkyWorld);
  return abs(dot(n, view));
}
float skyFineKeep(float floorCoord, float bayCoord) {
  float fw = max(fwidth(floorCoord), fwidth(bayCoord));
  float face = smoothstep(0.12, 0.34, skyFacing());
  float dist = length(vSkyWorld - cameraPosition);
  float range = 1.0 - smoothstep(420.0, 980.0, dist);
  return (1.0 - smoothstep(0.12, 0.34, fw)) * uDetail * face * range;
}
float skyMidKeep(float floorCoord, float bayCoord) {
  float fw = max(fwidth(floorCoord), fwidth(bayCoord));
  float face = mix(0.5, 1.0, smoothstep(0.08, 0.28, skyFacing()));
  float dist = length(vSkyWorld - cameraPosition);
  float range = 1.0 - smoothstep(980.0, 1900.0, dist);
  return (1.0 - smoothstep(0.42, 1.05, fw)) * face * range;
}
float skyFarKeep(float floorCoord, float bayCoord) {
  float fw = max(fwidth(floorCoord), fwidth(bayCoord));
  float dist = length(vSkyWorld - cameraPosition);
  float range = 1.0 - smoothstep(1680.0, 2800.0, dist);
  return (1.0 - smoothstep(0.95, 2.2, fw * 0.5)) * range;
}
vec3 skyGlassColor(float tint, vec3 vertexTint) {
  vec3 blue = vec3(0.07, 0.28, 0.52);
  vec3 teal = vec3(0.05, 0.34, 0.36);
  vec3 dark = vec3(0.04, 0.07, 0.11);
  if (tint > 1.5) return dark;
  if (tint > 0.5) return teal;
  if (tint > -0.5) return blue;
  float pick = skyHash(vec2(vertexTint.r * 17.0 + vertexTint.b * 9.0, vertexTint.g * 23.0));
  if (uMapped > 0.5) pick = skyHash(floor(vSkyWorld.xz * 0.045));
  if (vertexTint.g > vertexTint.b * 1.02 && pick > 0.35) return teal;
  if (pick > 0.86) return vec3(0.46, 0.30, 0.10);
  if (pick > 0.68) return teal;
  if (pick < 0.30) return dark;
  return blue;
}
vec3 skyVertexTint(vec3 diffuseRgb) {
  return uMapped > 0.5 ? vec3(0.46, 0.48, 0.5) : diffuseRgb;
}
`;

const FACADE_SURFACE = `
{
  vec3 n = normalize(vSkyNormal);
  float wall = skyWallMask(n);
  float roofFace = skyRoofMask(n);
  float under = smoothstep(0.42, 0.78, -n.y);
  float along = skyAlong(n);
  float floorH = clamp(uFloorH, 3.0, 3.8);
  float bayW = max(1.6, uBayW);
  float floorCoord = vSkyWorld.y / floorH;
  float bayCoord = along / bayW;
  float fy = fract(floorCoord);
  float fx = fract(bayCoord);
  float fine = skyFineKeep(floorCoord, bayCoord);
  float mid = skyMidKeep(floorCoord, bayCoord);
  float far = skyFarKeep(floorCoord, bayCoord);
  vec3 vertexTint = skyVertexTint(diffuseColor.rgb);
  float street = wall * (1.0 - smoothstep(4.18, 4.55, vSkyWorld.y));
  float shopBay = along / 3.35;
  float shopFx = fract(shopBay);
  float shopFine = (1.0 - smoothstep(0.28, 0.72, max(fwidth(shopBay), fwidth(vSkyWorld.y / 4.5)))) * uDetail;
  float shopPane = skyAaBox(shopFx, 0.08, 0.76) * skyAaBox(vSkyWorld.y, 0.32, 3.18);
  float shopDoor = skyAaBox(shopFx, 0.79, 0.96) * skyAaBox(vSkyWorld.y, 0.04, 2.48);
  float shopHead = skyAaBox(vSkyWorld.y, 3.18, 3.52);
  float canopy = skyAaBox(vSkyWorld.y, 3.52, 3.82);
  float shopFrame = street * (1.0 - max(shopPane, shopDoor));

  vec3 albedo = vertexTint;
  float pane = 0.0;
  float frame = 0.0;

  if (uKind < 0.5) {
    vec3 glass = skyGlassColor(uTint, vertexTint);
    float fineMullion = max(skyMullion(bayCoord, 0.042), skyMullion(floorCoord, 0.05));
    float midMullion = max(skyMullion(bayCoord * 0.5, 0.038), skyMullion(floorCoord * 0.5, 0.046));
    float farBand = skyMullion(floorCoord * 0.25, 0.08);
    float mullion = mix(mix(farBand * far, midMullion, mid), fineMullion, fine);
    float spandrel = skyAaBox(fy, 0.0, 0.16) * wall;
    pane = (1.0 - mullion) * (1.0 - spandrel) * wall;
    frame = max(mullion, spandrel) * wall;
    float paneVar = mix(0.5, skyHash(vec2(floor(bayCoord), floor(floorCoord))), max(fine, mid * 0.6));
    float opaque = step(0.86, skyHash(vec2(floor(bayCoord) + 2.4, floor(floorCoord) + 0.7))) * max(fine, mid * 0.45);
    float warm = skyHash(floor(vSkyWorld.xz / 72.0));
    if (warm > 0.88) glass = vec3(0.48, 0.32, 0.11);
    else if (warm < 0.12) glass = mix(glass, vec3(0.62, 0.66, 0.68), 0.35);
    vec3 paneGlass = glass * (0.92 + 0.14 * paneVar);
    vec3 mullionCol = mix(vec3(0.16, 0.17, 0.18), glass * 0.42, 0.18);
    vec3 spandrelCol = mix(vec3(0.22, 0.24, 0.26), glass * 0.7, 0.25);
    vec3 avgGlass = mix(paneGlass, mullionCol, 0.18);
    vec3 farGlass = mix(avgGlass, mullionCol, 0.1 + 0.14 * farBand);
    albedo = mix(farGlass, paneGlass, pane);
    albedo = mix(albedo, mix(mullionCol, spandrelCol, spandrel), frame * mix(0.55, 1.0, max(fine, mid * 0.8)));
    albedo = mix(albedo, vec3(0.62, 0.64, 0.66), opaque * pane * 0.82);
  } else if (uKind < 1.5) {
    float slabFine = max(skyMullion(floorCoord, 0.085), 1.0 - skyAaBox(fy, 0.16, 0.9));
    float slabMid = skyMullion(floorCoord * 0.5, 0.075);
    float slabFar = skyMullion(floorCoord * 0.25, 0.09);
    float slab = wall * mix(mix(slabFar * far, slabMid, mid), slabFine, max(fine, mid * 0.55));
    float rail = wall * skyAaBox(fy, 0.16, 0.34) * max(fine, mid * 0.75);
    float glassPane = skyAaBox(fx, 0.07, 0.93) * skyAaBox(fy, 0.34, 0.86);
    float midPane = skyAaBox(fract(bayCoord * 0.5), 0.07, 0.93) * skyAaBox(fract(floorCoord * 0.5), 0.22, 0.84);
    pane = wall * mix(mix(0.42, midPane, mid), glassPane, fine);
    float pier = wall * skyMullion(bayCoord, 0.04) * skyAaBox(fy, 0.32, 0.88) * fine;
    vec3 slabCol = vec3(0.78, 0.79, 0.8);
    vec3 railCol = vec3(0.18, 0.28, 0.32);
    vec3 glass = vec3(0.055, 0.13, 0.17);
    vec3 body = vec3(0.42, 0.45, 0.48);
    albedo = mix(body, glass, pane * 0.96);
    albedo = mix(albedo, slabCol, slab);
    albedo = mix(albedo, railCol, rail);
    albedo = mix(albedo, vec3(0.34, 0.36, 0.38), pier * 0.85);
  } else if (uKind < 2.5) {
    float jointH = 1.0 - skyAaBox(fy, 0.045, 0.955);
    float jointV = 1.0 - skyAaBox(fx, 0.03, 0.97);
    float grid = wall * max(jointH, jointV) * max(fine, mid * 0.7);
    float punched = skyAaBox(fx, 0.2, 0.8) * skyAaBox(fy, 0.28, 0.74);
    float midWin = skyAaBox(fract(bayCoord * 0.5), 0.18, 0.82) * skyAaBox(fract(floorCoord * 0.5), 0.26, 0.74);
    float farWin = skyAaBox(fract(floorCoord * 0.25), 0.3, 0.74);
    pane = wall * mix(mix(farWin * 0.55, midWin, mid), punched, fine);
    vec3 concrete = mix(vec3(0.46, 0.45, 0.42), vertexTint, 0.22);
    vec3 recess = vec3(0.07, 0.09, 0.11);
    albedo = mix(concrete, concrete * 0.7, grid);
    albedo = mix(albedo, recess, pane * 0.96);
    float sill = wall * fine * skyAaBox(fy, 0.24, 0.3) * skyAaBox(fx, 0.18, 0.82);
    albedo = mix(albedo, vec3(0.58, 0.57, 0.54), sill * 0.72);
  } else if (uKind < 3.5) {
    float stoneH = 0.34;
    float stoneW = 0.64;
    float stoneCoordY = vSkyWorld.y / stoneH;
    float stoneCoordX = along / stoneW + mod(floor(stoneCoordY), 2.0) * 0.5;
    float sy = fract(stoneCoordY);
    float sx = fract(stoneCoordX);
    float stoneKeep = (1.0 - smoothstep(0.36, 0.95, max(fwidth(stoneCoordY), fwidth(stoneCoordX)))) * max(fine, mid * 0.4);
    float mortar = wall * stoneKeep * max(1.0 - skyAaBox(sx, 0.05, 0.95), 1.0 - skyAaBox(sy, 0.07, 0.93));
    float punched = skyAaBox(fx, 0.18, 0.82) * skyAaBox(fy, 0.26, 0.74);
    float midWin = skyAaBox(fract(bayCoord * 0.5), 0.16, 0.84) * skyAaBox(fract(floorCoord * 0.5), 0.24, 0.74);
    pane = wall * mix(mix(0.28, midWin, mid), punched, fine);
    float block = skyHash(vec2(floor(stoneCoordX), floor(stoneCoordY)));
    vec3 stone = mix(vec3(0.62, 0.58, 0.5), vertexTint, 0.18);
    stone *= 0.92 + 0.12 * mix(0.5, block, stoneKeep);
    albedo = mix(stone, vec3(0.46, 0.43, 0.38), mortar);
    albedo = mix(albedo, vec3(0.08, 0.1, 0.12), pane * 0.95);
    float lintel = wall * fine * skyAaBox(fy, 0.74, 0.82) * skyAaBox(fx, 0.16, 0.84);
    albedo = mix(albedo, vec3(0.7, 0.66, 0.58), lintel * 0.75);
  } else {
    float brickH = 0.078;
    float brickW = 0.215;
    float brickCoordY = vSkyWorld.y / brickH;
    float brickCoordX = along / brickW + mod(floor(brickCoordY), 2.0) * 0.5;
    float by = fract(brickCoordY);
    float bx = fract(brickCoordX);
    float brickKeep = (1.0 - smoothstep(0.28, 0.82, max(fwidth(brickCoordY), fwidth(brickCoordX)))) * max(fine, 0.12);
    float mortar = wall * brickKeep * max(1.0 - skyAaBox(bx, 0.07, 0.93), 1.0 - skyAaBox(by, 0.11, 0.89));
    float punched = skyAaBox(fx, 0.2, 0.8) * skyAaBox(fy, 0.28, 0.74);
    float midWin = skyAaBox(fract(bayCoord * 0.5), 0.18, 0.82) * skyAaBox(fract(floorCoord * 0.5), 0.26, 0.74);
    float farWin = skyAaBox(fract(floorCoord * 0.25), 0.32, 0.72);
    pane = wall * mix(mix(farWin * 0.5, midWin, mid), punched, fine);
    float brickVar = skyHash(vec2(floor(brickCoordX), floor(brickCoordY)));
    vec3 brick = mix(vec3(0.42, 0.2, 0.14), vertexTint, 0.2);
    brick *= 0.84 + 0.22 * mix(0.5, brickVar, brickKeep);
    albedo = mix(brick, vec3(0.58, 0.52, 0.44), mortar);
    albedo = mix(albedo, vec3(0.06, 0.07, 0.08), pane * 0.96);
    float lintel = wall * max(fine, mid * 0.5) * skyAaBox(fy, 0.74, 0.82) * skyAaBox(fx, 0.18, 0.82);
    albedo = mix(albedo, vec3(0.66, 0.62, 0.54), lintel * 0.72);
  }

  vec3 shopGlass = vec3(0.05, 0.07, 0.09);
  vec3 shopMetal = vec3(0.14, 0.15, 0.16);
  vec3 doorCol = vec3(0.1, 0.08, 0.07);
  float shopMask = mix(0.62, 1.0, shopFine);
  albedo = mix(albedo, shopGlass, street * shopPane * shopMask);
  albedo = mix(albedo, doorCol, street * shopDoor * shopMask);
  albedo = mix(albedo, shopMetal, shopFrame * 0.92);
  albedo = mix(albedo, vec3(0.18, 0.18, 0.19), street * shopHead);
  albedo = mix(albedo, vec3(0.1, 0.1, 0.11), street * canopy);
  pane = mix(pane, max(shopPane, shopDoor * 0.35) * street, street);

  float gravel = skyHash(floor(vSkyWorld.xz * 1.7));
  float seam = max(skyMullion(vSkyWorld.x / 2.4, 0.03), skyMullion(vSkyWorld.z / 2.4, 0.03));
  float mech = step(0.78, skyHash(floor(vSkyWorld.xz / 6.5)));
  vec3 membrane = mix(vec3(0.28, 0.29, 0.3), vec3(0.36, 0.35, 0.33), gravel);
  membrane = mix(membrane, vec3(0.22, 0.23, 0.24), seam * 0.55);
  membrane = mix(membrane, vec3(0.4, 0.41, 0.42), mech * 0.35);
  vec3 soffit = vec3(0.12, 0.12, 0.13);
  albedo = mix(albedo, membrane, roofFace);
  albedo = mix(albedo, soffit, under);

  if (uPhoto > 0.5 && uKind > 0.5) albedo = mix(albedo, diffuseColor.rgb, 0.28);
  diffuseColor.rgb = albedo;
}
`;

const FACADE_RESPONSE = `
{
  vec3 n = normalize(vSkyNormal);
  float wall = skyWallMask(n);
  float roofFace = skyRoofMask(n);
  float along = skyAlong(n);
  float floorH = clamp(uFloorH, 3.0, 3.8);
  float bayW = max(1.6, uBayW);
  float floorCoord = vSkyWorld.y / floorH;
  float bayCoord = along / bayW;
  float fy = fract(floorCoord);
  float fx = fract(bayCoord);
  float fine = skyFineKeep(floorCoord, bayCoord);
  float street = wall * (1.0 - smoothstep(4.18, 4.55, vSkyWorld.y));
  if (uKind < 0.5) {
    float pane = (1.0 - max(skyMullion(bayCoord, 0.042), skyMullion(floorCoord, 0.05))) * wall;
    roughnessFactor = mix(roughnessFactor, mix(0.38, 0.14, pane), wall);
    metalnessFactor = mix(metalnessFactor, mix(0.22, 0.18, pane), wall);
    roughnessFactor = mix(roughnessFactor, 0.12, street);
    metalnessFactor = mix(metalnessFactor, 0.34, street);
  } else if (uKind < 1.5) {
    float pane = skyAaBox(fx, 0.07, 0.93) * skyAaBox(fy, 0.34, 0.86) * wall;
    float slab = wall * (1.0 - skyAaBox(fy, 0.16, 0.9));
    float rail = wall * skyAaBox(fy, 0.16, 0.34);
    roughnessFactor = mix(roughnessFactor, mix(0.62, 0.14, pane), wall);
    metalnessFactor = mix(metalnessFactor, mix(0.05, 0.22, pane), wall);
    roughnessFactor = mix(roughnessFactor, 0.74, slab);
    metalnessFactor = mix(metalnessFactor, 0.04, slab);
    roughnessFactor = mix(roughnessFactor, 0.16, rail * max(fine, 0.35));
    metalnessFactor = mix(metalnessFactor, 0.28, rail);
    roughnessFactor = mix(roughnessFactor, 0.14, street);
    metalnessFactor = mix(metalnessFactor, 0.32, street);
  } else {
    float pane = skyAaBox(fx, 0.2, 0.8) * skyAaBox(fy, 0.28, 0.74) * wall;
    roughnessFactor = mix(roughnessFactor, 0.2, pane);
    metalnessFactor = mix(metalnessFactor, 0.12, pane);
    roughnessFactor = mix(roughnessFactor, 0.14, street);
    metalnessFactor = mix(metalnessFactor, 0.3, street);
  }
  roughnessFactor = mix(roughnessFactor, 0.86, roofFace);
  metalnessFactor = mix(metalnessFactor, 0.08, roofFace);
}
`;

const FACADE_NIGHT = `
{
  vec3 n = normalize(vSkyNormal);
  float wall = skyWallMask(n);
  float along = skyAlong(n);
  float floorH = clamp(uFloorH, 3.0, 3.8);
  float bayW = max(1.6, uBayW);
  float floorCoord = vSkyWorld.y / floorH;
  float bayCoord = along / bayW;
  float fy = fract(floorCoord);
  float fx = fract(bayCoord);
  float fine = skyFineKeep(floorCoord, bayCoord);
  float mid = skyMidKeep(floorCoord, bayCoord);
  float street = wall * (1.0 - smoothstep(4.18, 4.55, vSkyWorld.y));
  float pane;
  if (uKind < 0.5) {
    float finePane = (1.0 - max(skyMullion(bayCoord, 0.042), skyMullion(floorCoord, 0.05))) * (1.0 - skyAaBox(fy, 0.0, 0.16));
    float midPane = skyAaBox(fract(bayCoord * 0.5), 0.05, 0.95) * skyAaBox(fract(floorCoord * 0.5), 0.08, 0.92);
    pane = mix(midPane, finePane, fine);
  } else if (uKind < 1.5) {
    float finePane = skyAaBox(fx, 0.07, 0.93) * skyAaBox(fy, 0.34, 0.86);
    float midPane = skyAaBox(fract(bayCoord * 0.5), 0.07, 0.93) * skyAaBox(fract(floorCoord * 0.5), 0.22, 0.84);
    pane = mix(midPane, finePane, fine);
  } else {
    float finePane = skyAaBox(fx, 0.2, 0.8) * skyAaBox(fy, 0.28, 0.74);
    float midPane = skyAaBox(fract(bayCoord * 0.5), 0.18, 0.82) * skyAaBox(fract(floorCoord * 0.5), 0.26, 0.74);
    pane = mix(midPane, finePane, max(fine, mid * 0.35));
  }
  float shopPane = skyAaBox(fract(along / 3.35), 0.08, 0.76) * skyAaBox(vSkyWorld.y, 0.32, 3.18);
  pane = mix(pane, shopPane, street);
  float occ = skyHash(vec2(floor(bayCoord), floor(floorCoord)));
  float lit = step(0.54, occ);
  float shopLit = step(0.28, skyHash(vec2(floor(along / 3.35), 0.0)));
  lit = mix(lit, shopLit, street);
  vec3 glow = uKind < 1.5 ? vec3(1.0, 0.72, 0.4) : vec3(1.0, 0.7, 0.38);
  totalEmissiveRadiance += glow * pane * wall * lit * uNight * 0.2;
}
`;

const TILE_CELLS = 8;

function tileHash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function fillRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function paintFacadeTile(kind: FacadeKind, tint: GlassTint | "auto", emissive: boolean): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const cell = canvas.width / TILE_CELLS;
  if (emissive) fillRect(ctx, 0, 0, canvas.width, canvas.height, "#000000");
  for (let row = 0; row < TILE_CELLS; row++) {
    for (let col = 0; col < TILE_CELLS; col++) {
      const x = col * cell;
      const y = row * cell;
      const lit = tileHash(col + 1.7, row + 3.1) > 0.58;
      if (kind === "glass") {
        const pane = tint === "teal" ? "#08383c" : tint === "dark" ? "#0b1014" : "#08243c";
        const mullion = tint === "dark" ? "#4a5258" : "#6d787e";
        if (!emissive) {
          fillRect(ctx, x, y, cell, cell, pane);
          fillRect(ctx, x, y, cell, 5, mullion);
          fillRect(ctx, x, y, 5, cell, mullion);
          fillRect(ctx, x, y, cell, 10, "#2a3034");
        } else if (lit) {
          fillRect(ctx, x + 8, y + 12, cell - 16, cell - 20, "#f0c27a");
        }
      } else if (kind === "condo") {
        if (!emissive) {
          fillRect(ctx, x, y, cell, cell, "#5c686e");
          fillRect(ctx, x + 4, y + 16, cell - 8, cell - 32, "#0e2832");
          fillRect(ctx, x, y + cell - 12, cell, 12, "#d5d9dc");
          fillRect(ctx, x + 4, y + cell - 22, cell - 8, 3, "#6d8088");
        } else if (lit) {
          fillRect(ctx, x + 8, y + 20, cell - 16, cell - 38, "#f0c27a");
        }
      } else if (kind === "brick") {
        if (!emissive) {
          fillRect(ctx, x, y, cell, cell, "#7a3c2e");
          ctx.strokeStyle = "#b9a48e";
          ctx.lineWidth = 2;
          for (let by = 0; by < cell; by += 8) {
            ctx.beginPath();
            ctx.moveTo(x, y + by);
            ctx.lineTo(x + cell, y + by);
            ctx.stroke();
            const shift = ((by / 8) % 2) * 8;
            for (let bx = -8; bx < cell; bx += 16) {
              ctx.beginPath();
              ctx.moveTo(x + bx + shift, y + by);
              ctx.lineTo(x + bx + shift, y + by + 8);
              ctx.stroke();
            }
          }
          fillRect(ctx, x + 12, y + 16, cell - 24, cell - 30, "#141a1e");
          fillRect(ctx, x + 10, y + cell - 16, cell - 20, 4, "#c4b6a4");
        } else if (lit) {
          fillRect(ctx, x + 14, y + 18, cell - 28, cell - 34, "#efc07a");
        }
      } else if (kind === "masonry") {
        if (!emissive) {
          fillRect(ctx, x, y, cell, cell, "#b4a68c");
          fillRect(ctx, x, y, cell, 3, "#8c806c");
          fillRect(ctx, x, y, 3, cell, "#8c806c");
          fillRect(ctx, x + 12, y + 16, cell - 24, cell - 30, "#1c262c");
          fillRect(ctx, x + 10, y + cell - 16, cell - 20, 4, "#d0c4ae");
        } else if (lit) {
          fillRect(ctx, x + 14, y + 18, cell - 28, cell - 34, "#efc07a");
        }
      } else if (!emissive) {
        fillRect(ctx, x, y, cell, cell, "#8a8882");
        fillRect(ctx, x, y, cell, 4, "#6e6c68");
        fillRect(ctx, x, y, 4, cell, "#6e6c68");
        fillRect(ctx, x + 12, y + 16, cell - 24, cell - 30, "#161e24");
        fillRect(ctx, x + 10, y + cell - 16, cell - 20, 4, "#b8b6b0");
      } else if (lit) {
        fillRect(ctx, x + 14, y + 18, cell - 28, cell - 34, "#efc07a");
      }
    }
  }
  return canvas;
}

function facadeMaps(kind: FacadeKind, tint: GlassTint | "auto"): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } | null {
  const albedo = paintFacadeTile(kind, tint, false);
  const glow = paintFacadeTile(kind, tint, true);
  if (!albedo || !glow) return null;
  const map = new THREE.CanvasTexture(albedo);
  const emissiveMap = new THREE.CanvasTexture(glow);
  for (const texture of [map, emissiveMap]) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.repeat.set(1 / (bayWidth(kind) * TILE_CELLS), 1 / (floorHeight(kind) * TILE_CELLS));
    texture.needsUpdate = true;
  }
  map.name = `skyline-facade-${kind}-${tint}`;
  emissiveMap.name = `skyline-facade-night-${kind}-${tint}`;
  return { map, emissiveMap };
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
  const maps = facadeMaps(kind, glassTint);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: maps?.map ?? null,
    emissiveMap: maps?.emissiveMap ?? null,
    vertexColors: !maps,
    roughness: look.roughness,
    metalness: look.metalness,
    emissive: 0xffd7a0,
    emissiveIntensity: 0.02,
    envMapIntensity: look.envMapIntensity,
  }) as FacadeMaterial;
  material.userData.windows = true;
  material.userData.skylineFacade = true;
  material.userData.floorH = floorHeight(kind);
  material.userData.bayW = bayWidth(kind);
  material.userData.nightBoost = 0;
  material.userData.glassTint = glassTint;
  material.userData.mapped = Boolean(maps);
  if (maps) {
    material.userData.facadeMap = maps.map;
    material.userData.facadeGlow = maps.emissiveMap;
  }
  if (kind === "glass" || kind === "condo") {
    ensureSkylineEnvMap();
    applyEnvMap(material);
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorH = { value: material.userData.floorH ?? 3.3 };
    shader.uniforms.uBayW = { value: material.userData.bayW ?? 2.6 };
    shader.uniforms.uKind = { value: KIND_INDEX[kind] };
    shader.uniforms.uNight = { value: material.userData.nightBoost ?? 0 };
    shader.uniforms.uDetail = { value: quality === "low" ? 0.55 : quality === "medium" ? 0.84 : 1 };
    shader.uniforms.uTint = { value: TINT_INDEX[glassTint] };
    shader.uniforms.uMapped = { value: maps ? 1 : 0 };
    shader.uniforms.uPhoto = { value: 0 };
    loadFacadePhoto(material, kind, shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSkyWorld;\nvarying vec3 vSkyNormal;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvSkyWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSkyNormal = normalize(mat3(modelMatrix) * objectNormal);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FACADE_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${FACADE_SURFACE}`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>\n${FACADE_RESPONSE}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - uMapped;\n${FACADE_NIGHT}`);
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => `skyline-facade-v12-${kind}-${quality}-${glassTint}-${maps ? "map" : "proc"}`;
  return material;
}

const PHOTO_URL: Record<FacadeKind, string> = {
  glass: "/skyline/facade-glass.jpg",
  condo: "/skyline/facade-condo.jpg",
  brick: "/skyline/facade-brick.jpg",
  masonry: "/skyline/facade-condo.jpg",
  concrete: "/skyline/facade-concrete.jpg",
};

const photoCache = new Map<string, THREE.Texture>();

function loadFacadePhoto(
  material: FacadeMaterial,
  kind: FacadeKind,
  shader: { uniforms: { uPhoto?: { value: number } } },
): void {
  if (typeof document === "undefined" || typeof document.createElementNS !== "function") return;
  const url = PHOTO_URL[kind];
  const apply = (texture: THREE.Texture) => {
    material.map = texture;
    material.userData.facadeMap = texture;
    material.needsUpdate = true;
    if (shader.uniforms.uPhoto) shader.uniforms.uPhoto.value = 1;
  };
  const cached = photoCache.get(url);
  if (cached) {
    apply(cached);
    return;
  }
  new THREE.TextureLoader().load(url, (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    const tileW = kind === "glass" ? 28 : kind === "condo" ? 24 : 18;
    const tileH = kind === "glass" ? 30 : kind === "condo" ? 24 : 16;
    texture.repeat.set(1 / tileW, 1 / tileH);
    texture.needsUpdate = true;
    photoCache.set(url, texture);
    apply(texture);
  });
}

export function setFacadeNight(material: THREE.Material, timeOfDay: TimeOfDay): void {
  const facade = material as FacadeMaterial;
  if (!facade.userData?.skylineFacade) return;
  const night = timeOfDay === "night" ? 1.15 : timeOfDay === "dusk" ? 0.45 : 0.04;
  facade.userData.nightBoost = night;
  facade.emissiveIntensity = timeOfDay === "night" ? 0.05 : timeOfDay === "dusk" ? 0.03 : 0.015;
  const shader = facade.userData.shader as { uniforms?: { uNight?: { value: number } } } | undefined;
  if (shader?.uniforms?.uNight) shader.uniforms.uNight.value = night;
}

export { applyEnvMap, ensureSkylineEnvMap };
