import * as THREE from "three";
import { blendTransmission } from "../../render/software";
import {
  bevelBox,
  bevelRadiusFor,
  bevelSegments,
  boxSizeOf,
  canBevelDimensions,
  disposeOwnedBevelGeometries,
  isRibbonMesh,
  meshDistanceToCamera,
  ownBevelGeometry,
  rebuildNearbyRibbon,
  shouldBevelMesh,
} from "./bevel";
import { facadeSurface, inferCarPart, inferSurface } from "./infer";
import { getMaterial } from "./library";
import { getSurfaceMaps, tileMeters } from "./textures";
import { createUniforms, patchMaterialShader, uniformsOf } from "./shader";
import { wearMaps } from "./wearMaps";
import type { RoadTier } from "./roadShader";
import { enableSss } from "./sss";
import type { Quality, ShaderUniforms } from "./types";

export interface ApplyStats {
  upgraded: number;
  facades: number;
  skippedWater: number;
  beveled: number;
  sss: number;
}

interface MeshBackup {
  material: THREE.Material | THREE.Material[];
  geometry: THREE.BufferGeometry;
}

const PAINTED_ROAD = new Set(["crosswalks", "bike-lanes", "red-transit-lanes"]);

/** Matches uRoadKind in the road shader. */
function roadKind(mesh: THREE.Mesh): number {
  if (PAINTED_ROAD.has(mesh.name)) return 1;
  return mesh.userData.kind === "ground" ? 2 : 0;
}

function roadTier(quality: Quality): RoadTier {
  return quality === "high" ? 2 : quality === "medium" ? 1 : 0;
}

/** Street trees stand on their own origin, so the middle of the crown follows from their height. */
export function crownCentre(mesh: THREE.Mesh): number {
  if (!(mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.name.startsWith("dressing-tree")) return 0;
  const size = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox);
  return size ? size.max.y * 0.66 : 0;
}

/** Kerb noses are rubbed smooth and pale by tyres and shoes, which is what makes the line catch the sun. */
function setEdgeWear(material: THREE.Material, ribbon: "curb" | "barrier"): void {
  const uniforms = uniformsOf(material);
  if (uniforms) uniforms.uEdgeWear.value = ribbon === "curb" ? 1 : 0.5;
}

const backups = new WeakMap<THREE.Mesh, MeshBackup>();

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function looksLikeCar(mesh: THREE.Mesh): boolean {
  let node: THREE.Object3D | null = mesh;
  while (node) {
    if (node.userData.kind === "car") return true;
    node = node.parent;
  }
  if (mesh.userData.kind || mesh.userData.surface) return false;
  const material = mesh.material as THREE.MeshStandardMaterial;
  if (!material || !("roughness" in material)) return false;
  if (mesh.geometry?.type === "CylinderGeometry" && material.roughness > 0.85) return true;
  if (mesh.geometry?.type === "BoxGeometry" && material.metalness > 0.5) return true;
  if (mesh.geometry?.type === "BoxGeometry" && material.transparent && material.opacity < 0.9) return true;
  return false;
}

/** From outside, car glass is a dark opening with the sky on it, not a pale blue panel. */
export const CAR_GLASS = { color: 0x10161a, opacity: 0.9, roughness: 0.05 };

function tintedGlass(mesh: THREE.Mesh, std: THREE.MeshStandardMaterial, uniforms: ShaderUniforms): THREE.Material {
  const glass = std.clone();
  glass.color.setHex(CAR_GLASS.color);
  glass.opacity = Math.max(std.opacity, CAR_GLASS.opacity);
  glass.roughness = CAR_GLASS.roughness;
  glass.metalness = 0;
  glass.onBeforeCompile = THREE.Material.prototype.onBeforeCompile;
  patchMaterialShader(glass, uniforms, "glass");
  mesh.userData.fxOriginalMaterial = undefined;
  return glass;
}

function upgradeMaterial(
  mesh: THREE.Mesh,
  material: THREE.Material,
  surface: string,
  quality: Quality,
  facade: boolean,
): THREE.Material {
  const std = material as THREE.MeshStandardMaterial;
  if (!std || !("roughness" in std)) return material;
  if (facade) {
    const uniforms = uniformsOf(std) ?? createUniforms();
    uniforms.uFacadeGrime.value = 1;
    uniforms.uImperfection.value = 0.35;
    if (!uniformsOf(std)) patchMaterialShader(std, uniforms, facadeSurface(mesh));
    std.userData.windows = true;
    mesh.userData.kind = mesh.userData.kind ?? "building";
    if (mesh.name.includes("glass")) {
      std.roughness = Math.min(std.roughness, 0.16);
      std.metalness = Math.max(std.metalness, 0.28);
    } else if (mesh.name.includes("brick")) {
      std.roughness = Math.max(std.roughness, 0.78);
      std.metalness = 0.02;
    }
    return std;
  }

  if (mesh.userData.fxCar && surface === "carpaint") {
    const paint = getMaterial("carpaint", {
      color: std.color?.getHex(),
      quality,
      skipMaps: quality === "low",
    }).clone();
    const uniforms = createUniforms();
    const maps = getSurfaceMaps("metal", quality === "high" ? 8 : 4, quality);
    if (maps.normalMap) {
      paint.normalMap = maps.normalMap;
      paint.normalScale = new THREE.Vector2(0.08, 0.08);
    }
    patchMaterialShader(paint, uniforms, "carpaint");
    if (std.color) paint.color.copy(std.color);
    mesh.userData.fxOriginalMaterial = std;
    return paint;
  }

  if (mesh.userData.fxCar) {
    const uniforms = uniformsOf(std) ?? createUniforms();
    uniforms.uImperfection.value = 1;
    if (!uniformsOf(std)) patchMaterialShader(std, uniforms, surface);
    if (surface === "glass") return tintedGlass(mesh, std, uniforms);
    return std;
  }

  // Merged landmark parts can carry zero-filled UVs. Use world-space detail there.
  const hasUv = mesh.geometry.hasAttribute("uv") && mesh.userData.kind !== "landmark";
  const next = getMaterial(surface, {
    color: std.color?.getHex(),
    quality,
    vertexColors: std.vertexColors,
    map: std.map,
    emissiveMap: std.emissiveMap,
    emissive: std.emissive?.getHex(),
    emissiveIntensity: std.emissiveIntensity,
    transparent: std.transparent,
    opacity: std.opacity,
    side: std.side,
    skipMaps: !hasUv || Boolean(std.map),
  }).clone();
  const uniforms = createUniforms();
  // The road shader brings its own grain, slope and roughness, which also saves three texture units.
  const road = surface === "asphalt" || surface === "paint";
  if (road) {
    next.normalMap = null;
    next.roughnessMap = null;
  }
  // The library's metalness map is one flat value. The number on the material says the same without a texture unit.
  next.metalnessMap = null;
  if (!road && !std.map && quality !== "low") {
    const maps = getSurfaceMaps(surface, quality === "high" ? 8 : 4, quality);
    if (maps.map) {
      uniforms.uHasDetail.value = 1;
      uniforms.uDetailMap.value = maps.map;
      uniforms.uTileMeters.value = tileMeters(surface);
    }
    if (hasUv && maps.normalMap && !next.normalMap) {
      next.normalMap = maps.normalMap;
      next.normalScale = new THREE.Vector2(0.7, 0.7);
    }
    if (hasUv && maps.roughnessMap && !next.roughnessMap) next.roughnessMap = maps.roughnessMap;
  }
  patchMaterialShader(next, uniforms, surface, roadTier(quality));
  next.userData.windows = std.userData.windows;
  next.userData.shared = false;
  if (std.map) {
    next.map = std.map;
    next.map.anisotropy = Math.max(next.map.anisotropy, quality === "high" ? 8 : 4);
  }
  if (std.emissiveMap) next.emissiveMap = std.emissiveMap;
  // Snow switches vertex colours off on the plain road material. The road shader lays its own snow.
  if (std.vertexColors || mesh.geometry.hasAttribute("aRoad")) next.vertexColors = true;
  if (std.emissive) next.emissive.copy(std.emissive);
  next.emissiveIntensity = std.emissiveIntensity;
  next.alphaTest = std.alphaTest;
  next.side = std.side;
  // Surfaces laid over others rely on these to win the depth test at a distance.
  next.polygonOffset = std.polygonOffset;
  next.polygonOffsetFactor = std.polygonOffsetFactor;
  next.polygonOffsetUnits = std.polygonOffsetUnits;
  next.depthWrite = std.depthWrite;
  mesh.userData.fxOriginalMaterial = std;
  return next;
}

export function applyMaterials(
  root: THREE.Object3D,
  quality: Quality,
  camera: THREE.Camera,
  features: { software?: boolean; pbr: boolean; imperfections: boolean; sss: boolean; bevels: boolean },
): ApplyStats {
  const stats: ApplyStats = { upgraded: 0, facades: 0, skippedWater: 0, beveled: 0, sss: 0 };
  const cameraPos = new THREE.Vector3();
  camera.getWorldPosition(cameraPos);

  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    const backup = backups.get(mesh);
    if (!backup) return;
    mesh.material = backup.material;
    mesh.geometry = backup.geometry;
  });
  disposeOwnedBevelGeometries();

  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    if (!mesh.geometry) return;
    if (mesh.userData.surface === "water") {
      stats.skippedWater += 1;
      return;
    }
    if (!backups.has(mesh)) backups.set(mesh, { material: mesh.material, geometry: mesh.geometry });
    const backup = backups.get(mesh);
    if (backup) {
      mesh.material = backup.material;
      mesh.geometry = backup.geometry;
    }

    if (features.software) for (const material of materialsOf(mesh)) blendTransmission(material);

    const car = looksLikeCar(mesh);
    if (car) mesh.userData.fxCar = true;
    const inferred = car ? inferCarPart(mesh) : inferSurface(mesh);
    if (inferred === "skip") {
      stats.skippedWater += 1;
      mesh.userData.surface = mesh.userData.surface ?? "water";
      mesh.userData.kind = mesh.userData.kind ?? "water";
      return;
    }

    if (!features.pbr) {
      const backup = backups.get(mesh);
      if (backup) {
        mesh.material = backup.material;
        mesh.geometry = backup.geometry;
      }
      return;
    }

    const facade = inferred === "facade" || materialsOf(mesh).some((item) => item.userData.skylineFacade);
    const surface = facade ? "concrete" : inferred;
    if (mesh.userData.fxCar) mesh.userData.surface = inferred;
    if (facade) {
      mesh.userData.fxFacade = true;
      mesh.userData.kind = mesh.userData.kind ?? "building";
    } else {
      if (!mesh.userData.surface || mesh.userData.surface === "metal") mesh.userData.surface = surface;
    }

    const current = materialsOf(mesh);
    const mapQuality = features.software ? "low" : quality;
    const upgraded = current.map((material) => upgradeMaterial(mesh, material, surface, mapQuality, facade));
    mesh.material = Array.isArray(mesh.material) ? upgraded : upgraded[0]!;
    stats.upgraded += 1;
    if (facade) stats.facades += 1;

    for (const material of materialsOf(mesh)) {
      const uniforms = uniformsOf(material);
      if (!uniforms) continue;
      uniforms.uImperfection.value = features.imperfections ? (quality === "low" ? 0.45 : 1) : 0;
      uniforms.uFacadeGrime.value = facade && features.imperfections ? 1 : 0;
      uniforms.uDetailFade.value = quality === "low" ? 0.35 : quality === "medium" ? 0.7 : 1;
      const wear = wearMaps();
      uniforms.uRoadGrain.value = wear.grain;
      uniforms.uRoadWear.value = wear.wear;
      uniforms.uRoadIron.value = wear.iron;
      if (surface === "asphalt") uniforms.uRoadKind.value = roadKind(mesh);
      const crown = crownCentre(mesh);
      uniforms.uCrown.value.set(crown, crown > 0 ? 1 : 0);
      enableSss(material, surface, features.sss);
      if (features.sss && uniforms.uSss.value > 0) {
        stats.sss += 1;
        mesh.receiveShadow = true;
        if ("shadowSide" in material) {
          (material as THREE.MeshStandardMaterial).shadowSide = THREE.DoubleSide;
        }
      }
    }

    const ribbon = isRibbonMesh(mesh);
    if (features.bevels && ribbon && quality !== "low") {
      const source = backups.get(mesh)?.geometry ?? mesh.geometry;
      mesh.updateWorldMatrix(true, false);
      for (const material of materialsOf(mesh)) setEdgeWear(material, ribbon);
      const cameraLocal = cameraPos.clone();
      mesh.worldToLocal(cameraLocal);
      const rebuilt = rebuildNearbyRibbon(source, cameraLocal, quality, ribbon);
      if (rebuilt) {
        mesh.geometry = ownBevelGeometry(rebuilt.geometry);
        stats.beveled += rebuilt.rebuilt;
      }
    } else if (features.bevels && shouldBevelMesh(mesh, cameraPos, quality)) {
      const size = boxSizeOf(mesh.geometry);
      if (size && canBevelDimensions(size.w, size.h, size.d)) {
        const minDim = Math.min(size.w, size.h, size.d);
        const radius = bevelRadiusFor(minDim, Boolean(mesh.userData.fxCar));
        const segments = bevelSegments(quality, meshDistanceToCamera(mesh, cameraPos));
        mesh.geometry = ownBevelGeometry(bevelBox(size.w, size.h, size.d, radius, segments));
        stats.beveled += 1;
      }
    }
  });

  return stats;
}

export function refreshBevels(
  root: THREE.Object3D,
  quality: Quality,
  camera: THREE.Camera,
  bevels: boolean,
): number {
  const cameraPos = new THREE.Vector3();
  camera.getWorldPosition(cameraPos);
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    const backup = backups.get(mesh);
    if (!backup) return;
    mesh.geometry = backup.geometry;
  });
  disposeOwnedBevelGeometries();
  if (!bevels || quality === "low") return 0;

  let beveled = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    if (!mesh.geometry) return;
    const ribbon = isRibbonMesh(mesh);
    if (ribbon) {
      const source = backups.get(mesh)?.geometry ?? mesh.geometry;
      mesh.updateWorldMatrix(true, false);
      for (const material of materialsOf(mesh)) setEdgeWear(material, ribbon);
      const cameraLocal = cameraPos.clone();
      mesh.worldToLocal(cameraLocal);
      const rebuilt = rebuildNearbyRibbon(source, cameraLocal, quality, ribbon);
      if (rebuilt) {
        mesh.geometry = ownBevelGeometry(rebuilt.geometry);
        beveled += rebuilt.rebuilt;
      }
      return;
    }
    if (!shouldBevelMesh(mesh, cameraPos, quality)) return;
    const size = boxSizeOf(mesh.geometry);
    if (!size || !canBevelDimensions(size.w, size.h, size.d)) return;
    const minDim = Math.min(size.w, size.h, size.d);
    const radius = bevelRadiusFor(minDim, Boolean(mesh.userData.fxCar));
    const segments = bevelSegments(quality, meshDistanceToCamera(mesh, cameraPos));
    mesh.geometry = ownBevelGeometry(bevelBox(size.w, size.h, size.d, radius, segments));
    beveled += 1;
  });
  return beveled;
}

export function syncLiveMaterials(root: THREE.Object3D, wetness: number, snow: number, dirt: number, time: number, sssGate = 1, sssEnabled = true, crownReach = 0.0025): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const original = mesh.userData.fxOriginalMaterial as THREE.MeshStandardMaterial | undefined;
    for (const material of materialsOf(mesh)) {
      const std = material as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;
      if (mesh.userData.surface === "asphalt" || mesh.name === "roads") {
        // Weather tints on the plain material would count twice here. Open ground keeps its darker tone.
        if (mesh.userData.kind === "ground") std.color.setRGB(0.62, 0.64, 0.66);
        else std.color.setRGB(1, 1, 1);
      } else if (original && std.color && original.color) {
        std.color.copy(original.color);
      }
      if (original && "emissiveIntensity" in std && "emissiveIntensity" in original) {
        std.emissiveIntensity = original.emissiveIntensity;
      }
      const uniforms = uniformsOf(material);
      if (!uniforms) continue;
      uniforms.uWetness.value = wetness;
      uniforms.uSnow.value = snow;
      uniforms.uTime.value = time;
      uniforms.uSssGate.value = sssGate;
      uniforms.uSssReach.value = crownReach;
      if (mesh.userData.surface === "carpaint" || mesh.userData.kind === "car" || mesh.userData.fxCar) uniforms.uDirt.value = dirt;
      if (!sssEnabled) {
        uniforms.uSss.value = 0;
      } else if (snow > 0.2 && mesh.userData.surface === "snow") {
        uniforms.uSss.value = Math.max(uniforms.uSss.value, 0.55);
        uniforms.uThickness.value = 0.42;
      }
    }
  });
}

export function restoreScene(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const backup = backups.get(mesh);
    if (!backup) return;
    mesh.material = backup.material;
    mesh.geometry = backup.geometry;
  });
  disposeOwnedBevelGeometries();
}
