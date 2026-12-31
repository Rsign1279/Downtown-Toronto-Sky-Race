import * as THREE from "three";
import { CSM } from "three/examples/jsm/csm/CSM.js";
import type { LightingQuality } from "./types";

export const PLAYER_SPAWN = { x: -1230, y: 1.2, z: -340 };

const CASCADE_FLAG = "torontoCsmCascade";

interface CascadeMaterialState {
  csmCompile: THREE.Material["onBeforeCompile"] | null;
}

const materialState = new WeakMap<THREE.Material, CascadeMaterialState>();

// Three reuses a cached program without compiling again, so every material reads these shared
// objects instead of values captured by whichever cascade set compiled it last.
const cascadeUniforms = {
  CSM_cascades: { value: [] as THREE.Vector2[] },
  cameraNear: { value: 0.1 },
  shadowFar: { value: 1 },
};

export function syncCascadeUniforms(csm: CSM): void {
  const breaks = cascadeUniforms.CSM_cascades.value;
  while (breaks.length < csm.breaks.length) breaks.push(new THREE.Vector2());
  breaks.length = csm.breaks.length;
  breaks.forEach((entry, i) => entry.set(csm.breaks[i - 1] ?? 0, csm.breaks[i]!));
  const camera = csm.camera as THREE.PerspectiveCamera;
  cascadeUniforms.cameraNear.value = camera.near;
  cascadeUniforms.shadowFar.value = Math.min(camera.far, csm.maxFar);
}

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
  let state = materialState.get(material);
  if (state?.csmCompile && csm.shaders.has(material) && definesMatch(csm, material)) return;
  const previousCompile = material.onBeforeCompile;
  csm.setupMaterial(material);
  const csmCompile = material.onBeforeCompile;
  material.onBeforeCompile = previousCompile;
  applyCsmDefines(csm, material);
  if (state) state.csmCompile = csmCompile;
  else {
    const previousKey = material.customProgramCacheKey.bind(material);
    const created: CascadeMaterialState = { csmCompile };
    state = created;
    // Other passes may wrap this hook later, so it stays in place and goes quiet instead of being unwound.
    material.onBeforeCompile = (shader, renderer) => {
      previousCompile?.call(material, shader, renderer);
      created.csmCompile?.call(material, shader, renderer);
      Object.assign(shader.uniforms, cascadeUniforms);
    };
    material.customProgramCacheKey = () => (created.csmCompile ? `${previousKey()}|toronto-csm|fade` : previousKey());
    materialState.set(material, created);
  }
  material.userData[CASCADE_FLAG] = csm.cascades;
  material.needsUpdate = true;
}

export function releaseCascadeMaterial(material: THREE.Material): void {
  const state = materialState.get(material);
  if (!state?.csmCompile) return;
  state.csmCompile = null;
  if (material.defines) {
    delete material.defines.USE_CSM;
    delete material.defines.CSM_CASCADES;
    delete material.defines.CSM_FADE;
  }
  delete material.userData[CASCADE_FLAG];
  material.needsUpdate = true;
}

export function setupSceneCascadeMaterials(csm: CSM, root: THREE.Object3D): void {
  syncCascadeUniforms(csm);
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
