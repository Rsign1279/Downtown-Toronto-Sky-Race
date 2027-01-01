import type * as THREE from "three";
import type { Surface } from "./types";
import { TAGGED_SURFACES } from "./types";

const TAGGED = new Set<string>(TAGGED_SURFACES);

export function isTaggedSurface(value: unknown): value is Surface {
  return typeof value === "string" && TAGGED.has(value);
}

function isEmissiveMaterial(material: THREE.MeshStandardMaterial | undefined): boolean {
  if (!material?.emissive) return false;
  const lit = material.emissive.r + material.emissive.g + material.emissive.b > 0.02;
  return lit && material.emissiveIntensity > 0.05;
}

function isWaterMaterial(material: THREE.MeshStandardMaterial | undefined): boolean {
  if (!material?.color) return false;
  return material.color.getHex() === 0x1d4f73 && material.roughness <= 0.35;
}

/**
 * The shadow scan calls every unnamed mesh beside the traffic signals "metal", which once turned City Hall
 * and the Union Station columns to steel. Signal heads are instanced, the landmarks are not.
 */
function mistakenMetal(mesh: THREE.Mesh): boolean {
  if (mesh.userData.surface !== "metal" || mesh.userData.kind !== "prop" || mesh.name) return false;
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) return false;
  const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  return !material || !("metalness" in material) || material.metalness < 0.5;
}

export function inferSurface(mesh: THREE.Mesh): Surface | "skip" | "facade" {
  if (mesh.userData.fxFacade) return "facade";
  const tagged = mesh.userData.surface;
  if (isTaggedSurface(tagged) && !mistakenMetal(mesh)) {
    if (tagged === "water") return "skip";
    return tagged;
  }
  const name = (mesh.name || mesh.parent?.name || "").toLowerCase();
  const material = mesh.material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
  const first = Array.isArray(material) ? material[0] : material;
  if (name.includes("lake") || name.includes("water") || name.includes("slip") || isWaterMaterial(first)) return "skip";
  if (first?.userData.windows || name.startsWith("buildings-")) return "facade";
  if (name === "roads" || name.includes("asphalt") || name.includes("proving")) return "asphalt";
  if (!mesh.name && mesh.parent?.name === "toronto" && mesh.geometry?.type === "PlaneGeometry") return "grass";
  if (name.includes("sidewalk") || name.includes("curb") || name.includes("plaza") || name.includes("gardiner")) return "concrete";
  if (name.includes("lane-mark") || name.includes("mark")) return "paint";
  if (name.includes("rail") || name.includes("track") || name.includes("pole")) return "metal";
  if (name.includes("barrier") || name.includes("cone")) return "plastic";
  if (name.includes("lamp") || name.includes("light")) return "emissive";
  if (name.includes("sign")) return "metal";
  if (name.includes("grass") || name.includes("ground")) return "grass";
  if (name.includes("snow") || name.includes("rink")) return "snow";
  if (first && "metalness" in first) {
    if (first.metalness >= 0.55) return "metal";
    if (first.transparent && first.opacity < 0.9) return "glass";
    if (first.roughness >= 0.88 && first.color.r < 0.15) return "rubber";
    if (isEmissiveMaterial(first)) return "emissive";
  }
  const kind = String(mesh.userData.kind ?? "");
  if (kind === "car") return "carpaint";
  if (kind === "road") return "asphalt";
  if (kind === "building" || kind === "landmark") return "facade";
  if (kind === "vegetation") return "foliage";
  if (kind === "water") return "skip";
  return "concrete";
}

/** What a windowed wall is made of. Curtain walls must not pick up poured concrete stains. */
export function facadeSurface(mesh: THREE.Mesh): Surface {
  const name = mesh.name.toLowerCase();
  if (name.includes("glass") || mesh.userData.surface === "glass") return "glass";
  if (name.includes("brick") || mesh.userData.surface === "brick") return "brick";
  return "concrete";
}

export function inferCarPart(mesh: THREE.Mesh): Surface {
  const material = mesh.material as THREE.MeshStandardMaterial;
  if (material && "transparent" in material && material.transparent) return "glass";
  if (material && "metalness" in material && material.metalness >= 0.7) return "metal";
  if (material && material.color && material.color.r < 0.14 && material.color.g < 0.14 && material.roughness > 0.8) return "rubber";
  if (isEmissiveMaterial(material)) return "emissive";
  if (material && material.color && material.color.r < 0.18 && material.color.g < 0.18 && material.color.b < 0.2) return "trim";
  return "carpaint";
}
