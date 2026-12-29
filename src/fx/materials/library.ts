import * as THREE from "three";
import { luminance } from "./noise";
import { patchMaterialShader, createUniforms } from "./shader";
import { getSurfaceMaps, tileMeters } from "./textures";
import type { MaterialOpts, PbrRange, Quality, Surface } from "./types";

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

export const PBR_RANGES: Record<string, PbrRange> = {
  asphalt: { albedoMin: 0.1, albedoMax: 0.28, metalnessMin: 0, metalnessMax: 0.08, roughnessMin: 0.7, roughnessMax: 0.96 },
  concrete: { albedoMin: 0.4, albedoMax: 0.78, metalnessMin: 0, metalnessMax: 0.06, roughnessMin: 0.55, roughnessMax: 0.94 },
  brick: { albedoMin: 0.18, albedoMax: 0.52, metalnessMin: 0, metalnessMax: 0.06, roughnessMin: 0.55, roughnessMax: 0.92 },
  stone: { albedoMin: 0.5, albedoMax: 0.88, metalnessMin: 0, metalnessMax: 0.08, roughnessMin: 0.5, roughnessMax: 0.9 },
  metal: { albedoMin: 0.55, albedoMax: 0.95, metalnessMin: 0.7, metalnessMax: 1, roughnessMin: 0.12, roughnessMax: 0.55 },
  bronze: { albedoMin: 0.35, albedoMax: 0.72, metalnessMin: 0.65, metalnessMax: 1, roughnessMin: 0.18, roughnessMax: 0.55 },
  rubber: { albedoMin: 0.06, albedoMax: 0.22, metalnessMin: 0, metalnessMax: 0.05, roughnessMin: 0.82, roughnessMax: 0.99 },
  paint: { albedoMin: 0.7, albedoMax: 0.96, metalnessMin: 0, metalnessMax: 0.08, roughnessMin: 0.35, roughnessMax: 0.75 },
  grass: { albedoMin: 0.18, albedoMax: 0.5, metalnessMin: 0, metalnessMax: 0.04, roughnessMin: 0.7, roughnessMax: 0.95 },
  snow: { albedoMin: 0.8, albedoMax: 0.99, metalnessMin: 0, metalnessMax: 0.04, roughnessMin: 0.28, roughnessMax: 0.7 },
  carpaint: { albedoMin: 0.08, albedoMax: 0.9, metalnessMin: 0.04, metalnessMax: 0.72, roughnessMin: 0.12, roughnessMax: 0.45 },
  carbon: { albedoMin: 0.06, albedoMax: 0.28, metalnessMin: 0.25, metalnessMax: 0.6, roughnessMin: 0.18, roughnessMax: 0.5 },
  glass: { albedoMin: 0.35, albedoMax: 0.82, metalnessMin: 0, metalnessMax: 0.18, roughnessMin: 0.02, roughnessMax: 0.22 },
  trim: { albedoMin: 0.06, albedoMax: 0.28, metalnessMin: 0, metalnessMax: 0.12, roughnessMin: 0.35, roughnessMax: 0.7 },
  gravel: { albedoMin: 0.28, albedoMax: 0.62, metalnessMin: 0, metalnessMax: 0.06, roughnessMin: 0.7, roughnessMax: 0.96 },
  foliage: { albedoMin: 0.16, albedoMax: 0.48, metalnessMin: 0, metalnessMax: 0.04, roughnessMin: 0.55, roughnessMax: 0.9 },
  fabric: { albedoMin: 0.16, albedoMax: 0.55, metalnessMin: 0, metalnessMax: 0.05, roughnessMin: 0.6, roughnessMax: 0.92 },
  plastic: { albedoMin: 0.28, albedoMax: 0.82, metalnessMin: 0, metalnessMax: 0.12, roughnessMin: 0.25, roughnessMax: 0.65 },
  skin: { albedoMin: 0.4, albedoMax: 0.82, metalnessMin: 0, metalnessMax: 0.04, roughnessMin: 0.4, roughnessMax: 0.7 },
  water: { albedoMin: 0.08, albedoMax: 0.4, metalnessMin: 0.02, metalnessMax: 0.25, roughnessMin: 0.04, roughnessMax: 0.35 },
  emissive: { albedoMin: 0.4, albedoMax: 1, metalnessMin: 0, metalnessMax: 0.2, roughnessMin: 0.15, roughnessMax: 0.6 },
};

const BASE_COLOR: Record<string, number> = {
  asphalt: 0x2c3036,
  concrete: 0xa8a399,
  brick: 0x7a4034,
  stone: 0xcfc6b6,
  metal: 0xc5ccd3,
  bronze: 0xb08a4a,
  rubber: 0x1a1c1f,
  paint: 0xe7e2d4,
  grass: 0x3f6b3a,
  snow: 0xe7eef4,
  carpaint: 0x1c4f8a,
  carbon: 0x1b1e22,
  glass: 0x8fb4c8,
  trim: 0x1b1e24,
  gravel: 0x8a7355,
  foliage: 0x3d6a34,
  fabric: 0x4a4038,
  plastic: 0xd4782a,
  skin: 0xc49678,
  water: 0x1d4f73,
  emissive: 0xf4f1de,
};

const BASE_ROUGHNESS: Record<string, number> = {
  asphalt: 0.9,
  concrete: 0.82,
  brick: 0.78,
  stone: 0.7,
  metal: 0.32,
  bronze: 0.36,
  rubber: 0.92,
  paint: 0.55,
  grass: 0.86,
  snow: 0.48,
  carpaint: 0.24,
  carbon: 0.34,
  glass: 0.08,
  trim: 0.52,
  gravel: 0.86,
  foliage: 0.72,
  fabric: 0.8,
  plastic: 0.42,
  skin: 0.55,
  water: 0.18,
  emissive: 0.35,
};

const BASE_METALNESS: Record<string, number> = {
  metal: 0.86,
  bronze: 0.8,
  carbon: 0.42,
  carpaint: 0.22,
  glass: 0.08,
  water: 0.12,
};

function colorOf(opts: MaterialOpts | undefined, surface: string): THREE.Color {
  if (opts?.color instanceof THREE.Color) return opts.color.clone();
  if (typeof opts?.color === "number") return new THREE.Color(opts.color);
  return new THREE.Color(BASE_COLOR[surface] ?? 0x888888);
}

function cacheKey(surface: string, opts: MaterialOpts | undefined): string {
  const color = opts?.color instanceof THREE.Color ? opts.color.getHex() : opts?.color ?? "base";
  return [
    surface,
    color,
    opts?.quality ?? "high",
    opts?.vertexColors ? 1 : 0,
    opts?.facade ? 1 : 0,
    opts?.skipMaps ? 1 : 0,
    opts?.map ? opts.map.uuid : "nomap",
    opts?.transparent ? 1 : 0,
    opts?.opacity ?? 1,
  ].join("|");
}

export function materialAlbedoLuma(material: THREE.MeshStandardMaterial): number {
  const srgb = material.color.clone().convertLinearToSRGB();
  return luminance(srgb.r, srgb.g, srgb.b);
}

export function getMaterial(surface: string, opts: MaterialOpts = {}): THREE.MeshStandardMaterial {
  const key = cacheKey(surface, opts);
  const cached = materialCache.get(key);
  if (cached) return cached;

  const quality: Quality = opts.quality ?? "high";
  const anisotropy = opts.anisotropy ?? (quality === "high" ? 8 : quality === "medium" ? 4 : 1);
  const usePhysical = surface === "carpaint" || surface === "glass" || surface === "carbon";
  const material = usePhysical
    ? new THREE.MeshPhysicalMaterial()
    : new THREE.MeshStandardMaterial();

  material.color.copy(colorOf(opts, surface));
  material.roughness = BASE_ROUGHNESS[surface] ?? 0.7;
  material.metalness = BASE_METALNESS[surface] ?? 0.03;
  material.vertexColors = Boolean(opts.vertexColors);
  if (opts.side !== undefined) material.side = opts.side;
  if (opts.transparent) {
    material.transparent = true;
    material.opacity = opts.opacity ?? 0.78;
  }
  if (opts.emissive !== undefined) material.emissive = new THREE.Color(opts.emissive);
  if (opts.emissiveIntensity !== undefined) material.emissiveIntensity = opts.emissiveIntensity;
  if (opts.emissiveMap) material.emissiveMap = opts.emissiveMap;

  const skipMaps = opts.skipMaps || opts.facade || Boolean(opts.map) || quality === "low";
  let detailMap: THREE.Texture | null = null;
  if (opts.map) {
    material.map = opts.map;
    material.map.anisotropy = Math.max(material.map.anisotropy, anisotropy);
  } else if (!skipMaps) {
    const mapKind = surface === "carpaint" || surface === "glass" ? "" : surface;
    if (mapKind) {
      const maps = getSurfaceMaps(mapKind, anisotropy, quality);
      detailMap = maps.map;
      if (maps.map && !opts.vertexColors) material.map = maps.map;
      if (maps.normalMap) {
        material.normalMap = maps.normalMap;
        const n = surface === "asphalt" ? 0.55 : 0.7;
        material.normalScale = new THREE.Vector2(n, n);
      }
      if (maps.roughnessMap) material.roughnessMap = maps.roughnessMap;
      if (maps.metalnessMap && (surface === "metal" || surface === "bronze" || surface === "carbon")) {
        material.metalnessMap = maps.metalnessMap;
      }
    } else if (surface === "carpaint") {
      const maps = getSurfaceMaps("metal", anisotropy, quality);
      if (maps.normalMap) {
        material.normalMap = maps.normalMap;
        material.normalScale = new THREE.Vector2(0.08, 0.08);
      }
    }
  }

  if (surface === "carpaint" && material instanceof THREE.MeshPhysicalMaterial) {
    material.clearcoat = quality === "low" ? 0.35 : 1;
    material.clearcoatRoughness = quality === "high" ? 0.08 : 0.16;
    material.metalness = 0.18;
    material.roughness = 0.3;
    material.clearcoatRoughness = quality === "high" ? 0.06 : 0.14;
  }
  if (surface === "glass") {
    material.roughness = 0.07;
    material.metalness = 0.06;
    material.transparent = true;
    material.opacity = opts.opacity ?? 0.72;
    if (material instanceof THREE.MeshPhysicalMaterial && quality === "high") {
      material.transmission = 0.35;
      material.thickness = 0.08;
      material.ior = 1.45;
    }
  }
  if (surface === "carbon" && material instanceof THREE.MeshPhysicalMaterial) {
    material.clearcoat = 0.45;
    material.clearcoatRoughness = 0.22;
  }
  if (surface === "snow") {
    material.roughness = 0.46;
    material.metalness = 0.0;
  }
  if (surface === "emissive") {
    material.emissive = new THREE.Color(opts.emissive ?? 0xf2e6b8);
    material.emissiveIntensity = opts.emissiveIntensity ?? 0.4;
  }

  const uniforms = createUniforms();
  uniforms.uWetness.value = opts.wetness ?? 0;
  uniforms.uSnow.value = opts.snow ?? 0;
  uniforms.uDirt.value = opts.dirt ?? 0;
  uniforms.uThickness.value = opts.thickness ?? 0.35;
  uniforms.uFacadeGrime.value = opts.facade ? 1 : 0;
  uniforms.uTileMeters.value = tileMeters(surface === "carpaint" ? "metal" : surface);
  if (detailMap) {
    uniforms.uHasDetail.value = 1;
    uniforms.uDetailMap.value = detailMap;
  }
  patchMaterialShader(material, uniforms, surface as Surface);
  material.userData.surface = surface;
  material.userData.shared = true;
  materialCache.set(key, material);
  return material;
}

export function ensureMaps(anisotropy: number, quality: Quality): void {
  if (quality === "low") return;
  for (const surface of ["asphalt", "concrete", "brick", "stone", "metal", "rubber", "paint", "grass", "snow", "gravel", "bronze"]) {
    getSurfaceMaps(surface, anisotropy, quality);
  }
}

export function forEachLibraryMaterial(fn: (material: THREE.MeshStandardMaterial) => void): void {
  for (const material of materialCache.values()) fn(material);
}

export function disposeLibrary(): void {
  for (const material of materialCache.values()) material.dispose();
  materialCache.clear();
}

export function librarySize(): number {
  return materialCache.size;
}
