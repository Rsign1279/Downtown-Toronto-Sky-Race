import * as THREE from "three";
import { lightingFor, type TimeOfDay, type TrackState, type Weather } from "../sim/conditions";
import type { GraphicsQuality } from "../game/storage";
import { qualityBudget } from "./quality";
import type { SceneView } from "./scene";

export interface AtmosphereStats {
  timeOfDay: TimeOfDay;
  weather: Weather;
  windowGlow: number;
  streetGlow: number;
  headlight: number;
  streetLights: number;
  roadRoughness: number;
  shadows: boolean;
}

export function applyAtmosphere(
  view: SceneView,
  city: THREE.Object3D | null,
  timeOfDay: TimeOfDay,
  track: TrackState,
  quality: GraphicsQuality,
  player: { x: number; z: number },
): AtmosphereStats {
  const light = lightingFor(timeOfDay, track.weather);
  const budget = qualityBudget(quality);
  view.scene.background = new THREE.Color(light.sky);
  if (view.scene.fog && "color" in view.scene.fog) view.scene.fog.color.setHex(light.fog);
  view.sun.color.setHex(light.sunColor);
  view.sun.intensity = light.sunIntensity;
  view.sun.position.set(player.x + 40, light.sunHeight, player.z + 24);
  view.sun.target.position.set(player.x, 0, player.z);
  view.sun.target.updateMatrixWorld();
  view.hemi.intensity = light.hemiIntensity;
  view.renderer.shadowMap.enabled = budget.shadows;
  view.sun.castShadow = budget.shadows;

  let roadRoughness = 0.88;
  const root = city ?? view.scene;
  const cache = atmosphereCache(root);
  for (const material of cache.windows) material.emissiveIntensity = light.windowGlow;
  for (const material of cache.lamps) material.emissiveIntensity = light.streetGlow;
  if (cache.roads) {
    const wet = track.wetness;
    const snow = track.snowCover;
    roadRoughness = budget.reflections ? 0.88 - wet * 0.46 - snow * 0.12 : 0.9;
    cache.roads.roughness = roadRoughness;
    cache.roads.metalness = budget.reflections ? wet * 0.28 : 0.02;
    cache.roads.vertexColors = snow <= 0.2;
    cache.roads.color.setHex(snow > 0.2 ? 0xe7eef4 : wet > 0.2 ? 0x24303a : 0xffffff);
    cache.roads.needsUpdate = true;
  }

  syncStreetLights(view, root, player, budget.streetLights, light.streetGlow);
  return {
    timeOfDay,
    weather: track.weather,
    windowGlow: light.windowGlow,
    streetGlow: light.streetGlow,
    headlight: light.headlight,
    streetLights: budget.streetLights,
    roadRoughness,
    shadows: budget.shadows,
  };
}

const caches = new WeakMap<THREE.Object3D, {
  windows: THREE.MeshStandardMaterial[];
  lamps: THREE.MeshStandardMaterial[];
  roads: THREE.MeshStandardMaterial | null;
}>();

function atmosphereCache(root: THREE.Object3D) {
  const cached = caches.get(root);
  if (cached) return cached;
  const windows: THREE.MeshStandardMaterial[] = [];
  const lamps: THREE.MeshStandardMaterial[] = [];
  let roads: THREE.MeshStandardMaterial | null = null;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (!material || !("roughness" in material)) return;
    if (material.userData.windows) windows.push(material);
    if (mesh.name === "street-lamps" || mesh.name === "traffic-lamps") lamps.push(material);
    if (mesh.name === "roads") roads = material;
  });
  const next = { windows, lamps, roads };
  caches.set(root, next);
  return next;
}

function syncStreetLights(
  view: SceneView,
  root: THREE.Object3D,
  player: { x: number; z: number },
  count: number,
  glow: number,
): void {
  const existing = view.scene.getObjectByName("local-streetlights") as THREE.Group | undefined;
  const group = existing ?? new THREE.Group();
  group.name = "local-streetlights";
  if (!existing) view.scene.add(group);
  while (group.children.length < count) {
    const light = new THREE.PointLight(0xffe0a8, 0, 36, 1.35);
    group.add(light);
  }
  while (group.children.length > count) {
    const child = group.children.pop();
    if (!child) continue;
    group.remove(child);
    (child as THREE.PointLight).dispose();
  }
  const lamps = nearestLamps(root, player, count).filter((lamp) => lamp.d < 36);
  group.children.forEach((child, index) => {
    const light = child as THREE.PointLight;
    const lamp = lamps[index];
    if (lamp) light.position.set(lamp.x, 5.3, lamp.z);
    else {
      const angle = (index / Math.max(1, count)) * Math.PI * 2;
      light.position.set(player.x + Math.cos(angle) * 14, 5.2, player.z + Math.sin(angle) * 14);
    }
    light.intensity = glow * 55;
    if (glow <= 0.2) light.intensity = 0;
    light.visible = true;
  });
}

function nearestLamps(root: THREE.Object3D, player: { x: number; z: number }, count: number): Array<{ x: number; z: number; d: number }> {
  const lamps = root.getObjectByName("street-lamps") as THREE.InstancedMesh | undefined;
  if (!lamps || count <= 0) return [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const ranked: Array<{ x: number; z: number; d: number }> = [];
  for (let i = 0; i < lamps.count; i++) {
    lamps.getMatrixAt(i, matrix);
    position.setFromMatrixPosition(matrix);
    ranked.push({ x: position.x, z: position.z, d: Math.hypot(position.x - player.x, position.z - player.z) });
  }
  ranked.sort((a, b) => a.d - b.d);
  return ranked.slice(0, count);
}
