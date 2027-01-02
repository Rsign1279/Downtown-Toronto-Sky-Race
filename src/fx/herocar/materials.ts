import * as THREE from "three";
import { blendTransmission } from "../../render/software";

export type HeroMaterialKind = "paint" | "glass" | "headlight" | "taillight" | "rubber" | "metal" | "trim" | "other";

const HEADLIGHT_NAMES = new Set(["light_front", "headlight"]);
const TAILLIGHT_NAMES = new Set(["light_rear", "brakelight", "taillight"]);
const GLASS_NAMES = new Set(["glass", "windshield", "window"]);

const heroMaterialBackup = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();

export function classifyHeroMaterial(name: string, material?: THREE.Material): HeroMaterialKind {
  const key = name.trim().toLowerCase();
  if (key === "paint" || /^paint\.\d+$/.test(key)) return "paint";
  if (HEADLIGHT_NAMES.has(key) || key.includes("headlight") || key.includes("light_front")) return "headlight";
  if (TAILLIGHT_NAMES.has(key) || key.includes("taillight") || key.includes("brakelight") || key.includes("light_rear")) {
    return "taillight";
  }
  if (key.includes("mirror")) return "metal";
  if (GLASS_NAMES.has(key) || key.includes("glass") || key.includes("windshield")) return "glass";
  const physical = material as THREE.MeshPhysicalMaterial | undefined;
  if (physical && "transmission" in physical && physical.transmission > 0) return "glass";
  if (key.includes("rubber") || key.includes("tire") || key.includes("tyre")) return "rubber";
  if (
    key.includes("metal") ||
    key.includes("chrome") ||
    key.includes("rim") ||
    key.includes("brake") ||
    key.includes("caliper") ||
    key.includes("hardware") ||
    key.includes("mechanical")
  ) {
    return "metal";
  }
  if (key.includes("trim") || key.includes("interior") || key.includes("plastic") || key.includes("floormat") || key.includes("dashboard")) {
    return "trim";
  }
  return "other";
}

function copyStdMaps(from: THREE.MeshStandardMaterial, to: THREE.MeshPhysicalMaterial): void {
  to.color.copy(from.color);
  to.map = from.map;
  to.normalMap = from.normalMap;
  to.normalScale.copy(from.normalScale);
  to.roughnessMap = from.roughnessMap;
  to.metalnessMap = from.metalnessMap;
  to.aoMap = from.aoMap;
  to.aoMapIntensity = from.aoMapIntensity;
  to.emissive.copy(from.emissive);
  to.emissiveMap = from.emissiveMap;
  to.emissiveIntensity = from.emissiveIntensity;
  to.roughness = from.roughness;
  to.metalness = from.metalness;
  to.transparent = from.transparent;
  to.opacity = from.opacity;
  to.side = from.side;
  to.alphaTest = from.alphaTest;
  to.envMap = from.envMap;
  to.envMapIntensity = from.envMapIntensity;
}

export function toHeroPhysicalMaterial(source: THREE.Material): THREE.MeshPhysicalMaterial {
  const std = source as THREE.MeshStandardMaterial;
  const kind = classifyHeroMaterial(source.name || "", source);
  const next = new THREE.MeshPhysicalMaterial();
  next.name = source.name;
  if (std && "roughness" in std) copyStdMaps(std, next);
  else next.color.set(0xffffff);

  next.iridescence = 0;
  next.iridescenceIOR = 1.3;
  next.sheen = 0;
  next.clearcoat = 0;
  next.clearcoatRoughness = 0.1;
  next.transmission = 0;
  next.ior = 1.5;
  next.thickness = 0;

  if (kind === "paint") {
    next.metalness = 0.48;
    next.roughness = 0.24;
    next.clearcoat = 1;
    next.clearcoatRoughness = 0.045;
    next.envMapIntensity = 1.85;
    next.sheen = 0.08;
    next.sheenRoughness = 0.35;
    next.sheenColor = next.color.clone();
  } else if (kind === "glass") {
    next.metalness = 0.04;
    next.roughness = Math.min(next.roughness || 0.08, 0.12);
    next.transmission = Math.max((std as THREE.MeshPhysicalMaterial).transmission ?? 0, 0.72);
    next.thickness = Math.max((std as THREE.MeshPhysicalMaterial).thickness ?? 0, 0.08);
    next.ior = (std as THREE.MeshPhysicalMaterial).ior || 1.5;
    next.transparent = true;
    next.opacity = Math.min(next.opacity || 1, 0.92);
    next.depthWrite = false;
  } else if (kind === "headlight") {
    next.color.set(0xf4f1de);
    next.emissive.set(0xf2e6b8);
    next.emissiveIntensity = 0.35;
    next.roughness = 0.18;
    next.metalness = 0.05;
    next.clearcoat = 0.4;
    next.clearcoatRoughness = 0.12;
  } else if (kind === "taillight") {
    next.color.set(0x8d1d24);
    next.emissive.set(0x6a1016);
    next.emissiveIntensity = 0.4;
    next.roughness = 0.22;
    next.metalness = 0.08;
    next.clearcoat = 0.35;
    next.clearcoatRoughness = 0.16;
  } else if (kind === "rubber") {
    next.metalness = 0.02;
    next.roughness = Math.max(next.roughness, 0.86);
    next.sheen = 0.18;
    next.sheenRoughness = 0.7;
    next.sheenColor = new THREE.Color(0x222428);
  } else if (kind === "metal") {
    next.metalness = 0.96;
    next.roughness = 0.16;
    next.envMapIntensity = 1.7;
    next.clearcoat = 0.35;
    next.clearcoatRoughness = 0.12;
  } else if (kind === "trim") {
    next.sheen = 0.22;
    next.sheenRoughness = 0.55;
    next.roughness = Math.max(next.roughness, 0.45);
  }

  next.userData.herocarKind = kind;
  next.needsUpdate = true;
  return next;
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/** Layer seen by the main camera and the near sun cascade only. */
export const HERO_SHADOW_LAYER = 1;

export function upgradeHeroMaterials(root: THREE.Object3D, software: boolean, nearShadow = false): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.userData.herocar = true;
    mesh.userData.herocarNearShadow = nearShadow;
    // LOD0 casts into the near cascade only. Other lods stay off the shadow maps.
    mesh.layers.set(HERO_SHADOW_LAYER);
    mesh.castShadow = nearShadow;
    mesh.receiveShadow = true;
    const upgraded = materialsOf(mesh).map((material) => {
      if ((material as THREE.MeshPhysicalMaterial).userData?.herocarMapped) return material;
      const physical = toHeroPhysicalMaterial(material);
      physical.userData.herocarMapped = true;
      if (software && physical.transmission > 0) blendTransmission(physical);
      return physical;
    });
    mesh.material = Array.isArray(mesh.material) ? upgraded : upgraded[0]!;
    heroMaterialBackup.set(mesh, mesh.material);
  });
}

export function restoreHeroMaterials(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.userData.herocar) return;
    const backup = heroMaterialBackup.get(mesh);
    if (!backup) return;
    if (mesh.material !== backup) mesh.material = backup;
  });
}

export function applyHeroEnvironment(root: THREE.Object3D): void {
  let node: THREE.Object3D | null = root;
  let env: THREE.Texture | null = null;
  while (node) {
    const scene = node as THREE.Scene;
    if (scene.isScene) {
      env = scene.environment;
      break;
    }
    node = node.parent;
  }
  if (!env) return;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.userData.herocar) return;
    for (const material of materialsOf(mesh)) {
      if ("coat" in material) continue;
      const physical = material as THREE.MeshPhysicalMaterial;
      if (!physical.isMeshPhysicalMaterial) continue;
      if (physical.envMap !== env) {
        physical.envMap = env;
        physical.needsUpdate = true;
      }
      const kind = (physical.userData.herocarKind as HeroMaterialKind | undefined) ?? classifyHeroMaterial(physical.name);
      physical.envMapIntensity = kind === "paint" ? 1.85 : kind === "metal" ? 1.7 : 1.15;
    }
  });
}

export function applyHeroPaint(root: THREE.Object3D, paintHex: number, damage: number): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of materialsOf(mesh)) {
      const physical = material as THREE.MeshPhysicalMaterial;
      const kind = (physical.userData.herocarKind as HeroMaterialKind | undefined) ?? classifyHeroMaterial(physical.name);
      if (kind !== "paint" || !physical.color) continue;
      physical.color.setHex(paintHex);
      if (damage > 0) physical.color.offsetHSL(0, -0.08 * damage, -0.12 * damage);
      if (physical.sheenColor) physical.sheenColor.copy(physical.color);
    }
  });
}

export function applyHeroLights(root: THREE.Object3D, headlight: number, brakeLights: boolean): void {
  const lamp = 0.25 + headlight * 1.4;
  const tail = brakeLights ? 1.6 : 0.35;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of materialsOf(mesh)) {
      const physical = material as THREE.MeshPhysicalMaterial;
      const kind = (physical.userData.herocarKind as HeroMaterialKind | undefined) ?? classifyHeroMaterial(physical.name);
      if (kind === "headlight") physical.emissiveIntensity = lamp;
      if (kind === "taillight") physical.emissiveIntensity = tail;
    }
  });
}

export function setHeroCabinVisible(root: THREE.Object3D, visible: boolean): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const glass = materialsOf(mesh).some((material) => {
      const kind = (material.userData.herocarKind as HeroMaterialKind | undefined) ?? classifyHeroMaterial(material.name, material);
      return kind === "glass";
    });
    if (glass) mesh.visible = visible;
  });
}

export function applyGhostOpacity(root: THREE.Object3D, opacity: number): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const material of materialsOf(mesh)) {
      material.transparent = true;
      material.opacity = opacity;
      material.needsUpdate = true;
    }
  });
}
