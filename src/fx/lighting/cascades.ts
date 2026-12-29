import * as THREE from "three";
import { CSM } from "three/examples/jsm/csm/CSM.js";
import type { LightingQuality } from "./types";

export const PLAYER_SPAWN = { x: -1230, y: 1.2, z: -340 };

const CASCADE_FLAG = "torontoCsmCascade";

interface CascadeMaterialState {
  previousCompile: THREE.Material["onBeforeCompile"];
  previousKey: () => string;
  wrappedCompile: THREE.Material["onBeforeCompile"];
  wrappedKey: () => string;
  latestCsmCompile: THREE.Material["onBeforeCompile"];
}

const materialState = new WeakMap<THREE.Material, CascadeMaterialState>();

let injectedLightsFragment = "";
let injectedLightsPars = "";

export function captureCsmChunks(): void {
  injectedLightsFragment = THREE.ShaderChunk.lights_fragment_begin;
  injectedLightsPars = THREE.ShaderChunk.lights_pars_begin;
}

export function maxFarFor(quality: LightingQuality): number {
  if (quality === "high") return 780;
  if (quality === "medium") return 520;
  return 280;
}

export function lightTravelDirection(sunDirection: THREE.Vector3, target = new THREE.Vector3()): THREE.Vector3 {
  target.copy(sunDirection);
  if (target.lengthSq() < 1e-10) target.set(0, 1, 0);
  return target.normalize().negate();
}

export function injectCsmChunks(): void {
  if (!injectedLightsFragment || !injectedLightsPars) return;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks.lights_fragment_begin = injectedLightsFragment;
  chunks.lights_pars_begin = injectedLightsPars;
}

export function restoreLightingChunks(lightsFragmentBegin: string, lightsParsBegin: string): void {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks.lights_fragment_begin = lightsFragmentBegin;
  chunks.lights_pars_begin = lightsParsBegin;
}

export function isLitMaterial(material: THREE.Material): boolean {
  const lit = material as THREE.MeshStandardMaterial &
    THREE.MeshLambertMaterial &
    THREE.MeshPhongMaterial &
    THREE.MeshPhysicalMaterial;
  return Boolean(
    lit.isMeshStandardMaterial ||
      lit.isMeshPhysicalMaterial ||
      lit.isMeshLambertMaterial ||
      lit.isMeshPhongMaterial,
  );
}

function applyCsmDefines(csm: CSM, material: THREE.Material): void {
  material.defines = material.defines ?? {};
  material.defines.USE_CSM = 1;
  material.defines.CSM_CASCADES = csm.cascades;
  if (csm.fade) material.defines.CSM_FADE = "";
  else delete material.defines.CSM_FADE;
}

function definesMatch(csm: CSM, material: THREE.Material): boolean {
  const defines = material.defines;
  if (!defines || defines.USE_CSM !== 1 || defines.CSM_CASCADES !== csm.cascades) return false;
  return csm.fade ? "CSM_FADE" in defines : !("CSM_FADE" in defines);
}

export function setupCascadeMaterial(csm: CSM, material: THREE.Material): void {
  if (!isLitMaterial(material)) return;
  const existing = materialState.get(material);
  const currentCompile = material.onBeforeCompile;
  const alreadyReady = Boolean(existing) && definesMatch(csm, material) && currentCompile === existing?.wrappedCompile;
  csm.setupMaterial(material);
  const latestCsmCompile = material.onBeforeCompile;
  applyCsmDefines(csm, material);

  if (existing) {
    existing.latestCsmCompile = latestCsmCompile;
    if (currentCompile !== latestCsmCompile) material.onBeforeCompile = currentCompile;
    else material.onBeforeCompile = existing.wrappedCompile;
    material.userData[CASCADE_FLAG] = csm.cascades;
    if (!alreadyReady) material.needsUpdate = true;
    return;
  }

  const previousCompile = currentCompile;
  const previousKey = material.customProgramCacheKey.bind(material);
  const state: CascadeMaterialState = {
    previousCompile,
    previousKey,
    latestCsmCompile,
    wrappedCompile: (shader, renderer) => {
      previousCompile?.call(material, shader, renderer);
      state.latestCsmCompile.call(material, shader, renderer);
    },
    wrappedKey: () => `${previousKey()}|toronto-csm-${csm.cascades}|fade`,
  };
  material.onBeforeCompile = state.wrappedCompile;
  material.customProgramCacheKey = state.wrappedKey;
  material.userData[CASCADE_FLAG] = csm.cascades;
  materialState.set(material, state);
  material.needsUpdate = true;
}

export function releaseCascadeMaterial(material: THREE.Material): void {
  const state = materialState.get(material);
  if (material.defines) {
    delete material.defines.USE_CSM;
    delete material.defines.CSM_CASCADES;
    delete material.defines.CSM_FADE;
  }
  if (state && material.onBeforeCompile === state.wrappedCompile) {
    material.onBeforeCompile = state.previousCompile;
    material.customProgramCacheKey = state.previousKey;
  }
  materialState.delete(material);
  delete material.userData[CASCADE_FLAG];
  material.needsUpdate = true;
}

export function setupSceneCascadeMaterials(csm: CSM, root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    const list = Array.isArray(material) ? material : material ? [material] : [];
    for (const item of list) setupCascadeMaterial(csm, item);
  });
}

export function releaseSceneCascadeMaterials(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    const list = Array.isArray(material) ? material : material ? [material] : [];
    for (const item of list) releaseCascadeMaterial(item);
  });
}

export function shadowCameraContainsPoint(
  light: THREE.DirectionalLight,
  point: THREE.Vector3,
  pad = 0.03,
): boolean {
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  light.shadow.updateMatrices(light);
  const camera = light.shadow.camera;
  const clip = point.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  return (
    clip.x >= -1 - pad &&
    clip.x <= 1 + pad &&
    clip.y >= -1 - pad &&
    clip.y <= 1 + pad &&
    clip.z >= -1 - pad &&
    clip.z <= 1 + pad
  );
}

export function coverCascadeCamera(light: THREE.DirectionalLight, point: THREE.Vector3): void {
  if (shadowCameraContainsPoint(light, point)) return;
  const camera = light.shadow.camera;
  let radius = Math.max(Math.abs(camera.right), Math.abs(camera.top), 8);
  for (let step = 0; step < 8; step++) {
    radius *= 1.2;
    camera.left = -radius;
    camera.right = radius;
    camera.top = radius;
    camera.bottom = -radius;
    camera.far = Math.max(camera.far, radius * 2 + 240);
    camera.updateProjectionMatrix();
    if (shadowCameraContainsPoint(light, point)) return;
  }
}

export function createSunCascades(
  camera: THREE.Camera,
  parent: THREE.Object3D,
  quality: LightingQuality,
  cascades: number,
  shadowMapSize: number,
  sunDirection: THREE.Vector3,
  intensity: number,
): CSM {
  const csm = new CSM({
    camera,
    parent,
    cascades,
    maxFar: maxFarFor(quality),
    mode: "practical",
    shadowMapSize,
    shadowBias: -0.00025,
    lightDirection: lightTravelDirection(sunDirection),
    lightIntensity: intensity,
    lightNear: 1,
    lightFar: 1800,
    lightMargin: 280,
  });
  csm.fade = true;
  captureCsmChunks();
  csm.updateFrustums();
  for (const light of csm.lights) {
    light.shadow.normalBias = 0.03;
    light.shadow.bias = -0.00025;
    light.castShadow = true;
  }
  return csm;
}

export function chaseCameraNearPlayer(
  camera: THREE.PerspectiveCamera,
  player = PLAYER_SPAWN,
): void {
  camera.near = 0.1;
  camera.far = Math.max(camera.far, 4200);
  camera.fov = 62;
  camera.aspect = 16 / 9;
  camera.position.set(player.x - 8, 3.8, player.z - 7);
  camera.lookAt(player.x, 1.1, player.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
