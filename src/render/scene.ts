import * as THREE from "three";
import type { World } from "../sim/world";
import { buildCityGroup } from "./cityScene";
import { qualityBudget } from "./quality";

const PATCH_COLORS: Record<string, number> = {
  wet: 0x2c4d66,
  gravel: 0x8a7355,
  ice: 0xc5e4f2,
  grass: 0x3f6b3a,
  paint: 0xd9d3c5,
};

export interface SceneView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
}

function createProvingGroundScene(scene: THREE.Scene, world: World): void {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(world.halfExtent * 2, world.halfExtent * 2),
    new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.92 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  for (const patch of world.patches) {
    const width = patch.maxX - patch.minX;
    const depth = patch.maxZ - patch.minZ;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshStandardMaterial({ color: PATCH_COLORS[patch.id] ?? 0xffffff, roughness: 0.85 }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((patch.minX + patch.maxX) / 2, 0.02, (patch.minZ + patch.maxZ) / 2);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xc4b49a, roughness: 0.7 });
  for (const wall of world.walls) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(wall.box.maxX - wall.box.minX, wall.box.maxY - wall.box.minY, wall.box.maxZ - wall.box.minZ),
      wallMat,
    );
    mesh.position.set(
      (wall.box.minX + wall.box.maxX) / 2,
      (wall.box.minY + wall.box.maxY) / 2,
      (wall.box.minZ + wall.box.maxZ) / 2,
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const lineMat = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.6 });
  for (let z = -160; z <= 160; z += 16) {
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 6), lineMat);
    mark.position.set(0, 0.03, z);
    scene.add(mark);
  }
}

export type GraphicsQuality = "low" | "medium" | "high";

export function pixelRatioFor(quality: GraphicsQuality): number {
  return Math.min(window.devicePixelRatio, qualityBudget(quality).pixelRatioCap);
}

export function applyGraphicsQuality(view: SceneView, quality: GraphicsQuality, city: boolean): void {
  const budget = qualityBudget(quality);
  view.renderer.setPixelRatio(pixelRatioFor(quality));
  view.renderer.setSize(window.innerWidth, window.innerHeight);
  view.renderer.shadowMap.enabled = budget.shadows || (!city && quality !== "low");
  view.sun.castShadow = view.renderer.shadowMap.enabled;
  const fog = view.scene.fog;
  if (fog && "near" in fog) {
    if (quality === "low") {
      fog.near = city ? 180 : 90;
      fog.far = city ? 900 : 380;
    } else if (quality === "medium") {
      fog.near = city ? 280 : 140;
      fog.far = city ? 1600 : 540;
    } else {
      fog.near = city ? 380 : 180;
      fog.far = city ? 2600 : 720;
    }
  }
}

function antialiasOf(renderer: THREE.WebGLRenderer): boolean | undefined {
  return renderer.getContext().getContextAttributes()?.antialias;
}

export function createScene(world: World, quality: GraphicsQuality = "high", existing?: THREE.WebGLRenderer): SceneView {
  const canvas = document.querySelector<HTMLCanvasElement>("#view");
  if (!canvas) throw new Error("Missing canvas");
  const wantAntialias = qualityBudget(quality).antialias;
  let renderer = existing;
  if (renderer && antialiasOf(renderer) !== wantAntialias) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer = undefined;
    const next = document.createElement("canvas");
    next.id = "view";
    canvas.replaceWith(next);
  }
  const target = document.querySelector<HTMLCanvasElement>("#view");
  if (!target) throw new Error("Missing canvas");
  if (!renderer) renderer = new THREE.WebGLRenderer({ canvas: target, antialias: wantAntialias });
  renderer.setPixelRatio(pixelRatioFor(quality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = quality === "high" || world.kind !== "toronto";
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const city = world.kind === "toronto";
  scene.background = new THREE.Color(city ? 0x9ec4de : 0x8fb7d4);
  scene.fog = new THREE.Fog(city ? 0x9ec4de : 0x8fb7d4, city ? 380 : 180, city ? 2600 : 720);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, city ? 4200 : 2000);

  const hemi = new THREE.HemisphereLight(0xe7f2ff, 0x3d4a3a, 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.35);
  sun.position.set(80, 120, 40);
  sun.castShadow = !city;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -80;
  sun.shadow.camera.right = 80;
  sun.shadow.camera.top = 80;
  sun.shadow.camera.bottom = -80;
  scene.add(sun);
  scene.add(sun.target);

  const cityGroup = city ? buildCityGroup(world) : null;
  if (cityGroup) scene.add(cityGroup);
  else createProvingGroundScene(scene, world);

  const view = { scene, camera, renderer, sun, hemi, city: cityGroup };
  applyGraphicsQuality(view, quality, city);
  return view;
}

export function resizeScene(view: SceneView): void {
  view.camera.aspect = window.innerWidth / window.innerHeight;
  view.camera.updateProjectionMatrix();
  view.renderer.setSize(window.innerWidth, window.innerHeight);
}

export function disposeObject(root: THREE.Object3D): void {
  const disposed = new Set<THREE.Material | THREE.BufferGeometry | THREE.Texture>();
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry && !disposed.has(mesh.geometry)) {
      mesh.geometry.dispose();
      disposed.add(mesh.geometry);
    }
    const material = mesh.material;
    const materials = Array.isArray(material) ? material : material ? [material] : [];
    for (const item of materials) {
      disposeMaterial(item, disposed);
    }
    const light = node as THREE.Light;
    if (light.isLight) light.dispose();
  });
}

function disposeMaterial(
  material: THREE.Material,
  disposed: Set<THREE.Material | THREE.BufferGeometry | THREE.Texture>,
): void {
  if (disposed.has(material)) return;
  disposed.add(material);
  const mapped = material as THREE.MeshStandardMaterial;
  for (const texture of [mapped.map, mapped.emissiveMap, mapped.normalMap, mapped.roughnessMap, mapped.metalnessMap, mapped.alphaMap]) {
    if (!texture || texture.userData.shared || disposed.has(texture)) continue;
    texture.dispose();
    disposed.add(texture);
  }
  material.dispose();
}

export function disposeScene(view: SceneView, releaseRenderer = false): void {
  disposeObject(view.scene);
  if (!releaseRenderer) return;
  view.renderer.dispose();
  view.renderer.forceContextLoss();
}
