import * as THREE from "three";
import type { CarDefinition, VehicleTelemetry } from "../../sim/types";
import type { CarView } from "../../render/carMesh";
import { softwareRenderer, softwareWebgl } from "../../render/software";
import { pickHeroLod, type HeroLod } from "./lod";
import { loadHeroKit, setHeroCarRenderer, triangleCount, type HeroKit } from "./loader";
import {
  applyGhostOpacity,
  applyHeroEnvironment,
  applyHeroLights,
  applyHeroPaint,
  HERO_SHADOW_LAYER,
  restoreHeroMaterials,
  setHeroCabinVisible,
  upgradeHeroMaterials,
} from "./materials";
import { loadHeroCarEnabled, saveHeroCarEnabled } from "./persist";
import { advanceWheelSpin, applyHeroWheelPose, bindHeroWheels, type HeroWheelBinding } from "./wheels";
import { onPlayerCarFactory, setPlayerCarFactory, type CarFactory, type CarFrame, type CarModel, type CarOptions, type WheelPose } from "../cars/carFactory";
import { createLayeredPaint, keepLayeredPaint, type LayeredPaint } from "../cars/paint";

export { HEROCAR_STORAGE_KEY, loadHeroCarEnabled, saveHeroCarEnabled } from "./persist";
export { classifyHeroMaterial, toHeroPhysicalMaterial, upgradeHeroMaterials } from "./materials";
export { bindHeroWheels, syncHeroWheels, applyHeroWheelPose } from "./wheels";
export { pickHeroLod } from "./lod";
export { loadHeroKit, setHeroCarGltfLoader, triangleCount } from "./loader";

export interface HeroCarStats {
  ready: boolean;
  lod: number;
  triangles: number;
  usingFallback: boolean;
}

interface HeroBinding {
  def: CarDefinition;
  view: CarView;
  lodRoots: THREE.Group[];
  wheels: HeroWheelBinding[][];
  spin: number[];
  lod: HeroLod;
  attached: boolean;
  ghostOpacity: number | null;
  lastTelemetry: VehicleTelemetry | null;
  lastHeadlight: number;
}

interface HeroRuntime {
  renderer: THREE.WebGLRenderer | null;
  camera: THREE.Camera | null;
}

interface HeroFactoryInstance {
  root: THREE.Group;
  lodRoots: THREE.Group[];
  lod: HeroLod;
}

const bindings = new Set<HeroBinding>();
const factoryInstances = new Set<HeroFactoryInstance>();
const runtime: HeroRuntime = { renderer: null, camera: null };

let enabled = true;
let kit: HeroKit | null = null;
let kitPromise: Promise<HeroKit | null> | null = null;
let loadFailed = false;
let started = false;
let factoryMode = false;
let activeFactory: CarFactory | null = null;
let ownFactoryActive = false;
let settingOwnFactory = false;
let stopFactoryWatch: (() => void) | null = null;

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function softwarePath(): boolean {
  if (runtime.renderer) return softwareRenderer(runtime.renderer);
  if (typeof document === "undefined") return false;
  try {
    return softwareWebgl();
  } catch {
    return false;
  }
}

const HERO_LENGTH = 4.6;

function cloneLod(source: THREE.Object3D, lod: HeroLod, nearShadow: boolean): THREE.Group {
  const root = new THREE.Group();
  root.name = `herocar-lod${lod}`;
  root.userData.herocarRoot = true;
  root.userData.herocar = true;
  const cloned = source.clone(true);
  cloned.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((material) => material.clone());
    else if (mesh.material) mesh.material = mesh.material.clone();
  });
  root.add(cloned);
  upgradeHeroMaterials(root, softwarePath(), nearShadow);
  return root;
}

function fallbackLooksGhost(group: THREE.Group): number | null {
  let opacity: number | null = null;
  group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.herocar) return;
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (material?.transparent && material.opacity < 0.5) opacity = material.opacity;
  });
  return opacity;
}

function setFallbackVisible(group: THREE.Group, visible: boolean): void {
  for (const child of group.children) {
    if (child.userData.herocarRoot) continue;
    if ((child as THREE.Light).isLight) continue;
    if (child.type === "Object3D" && child.children.length === 0) continue;
    child.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.visible = visible;
    });
    if ((child as THREE.Mesh).isMesh) child.visible = visible;
  }
}

function showLod(binding: HeroBinding, lod: HeroLod): void {
  binding.lod = lod;
  binding.lodRoots.forEach((root, index) => {
    root.visible = index === lod;
  });
}

function syncHeroShadowFlags(binding: HeroBinding): void {
  const player = Boolean(binding.view.group.userData.player);
  binding.lodRoots.forEach((root, lod) => {
    const near = player && lod === 0;
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.userData.herocar) return;
      mesh.layers.set(HERO_SHADOW_LAYER);
      mesh.castShadow = near;
    });
  });
}

function attachKit(binding: HeroBinding): void {
  if (!kit || binding.attached) return;
  const group = binding.view.group;
  const def = binding.def;
  const player = Boolean(group.userData.player);
  const fit = def.length / HERO_LENGTH;
  binding.lodRoots = kit.lods.map((source, lod) => {
    const root = cloneLod(source, lod as HeroLod, player && lod === 0);
    root.position.set(0, -def.cgHeight, 0);
    root.scale.setScalar(fit);
    group.add(root);
    return root;
  });
  runtime.camera?.layers.enable(HERO_SHADOW_LAYER);
  binding.wheels = binding.lodRoots.map((root) => bindHeroWheels(root));
  applyHeroPaint(group, def.paint, 0);
  binding.attached = true;
  syncGhostLook(binding);
  applyVisibility(binding);
  syncHeroShadowFlags(binding);
  if (binding.lastTelemetry) applyHeroFrame(binding, binding.lastTelemetry, 0, binding.lastHeadlight);
}

function applyHeroFrame(binding: HeroBinding, telemetry: VehicleTelemetry, dt: number, headlight: number): void {
  if (!binding.attached) return;
  restoreHeroMaterials(binding.view.group);
  syncGhostLook(binding);
  applyHeroPaint(binding.view.group, binding.def.paint, telemetry.damage);
  applyHeroEnvironment(binding.view.group);
  applyHeroLights(binding.view.group, headlight, telemetry.brakeLights);
  if (dt > 0) advanceWheelSpin(telemetry, dt, binding.spin);
  for (const wheels of binding.wheels) applyHeroWheelPose(binding.view.group, wheels, telemetry, binding.spin);
  refreshBinding(binding);
}

function syncGhostLook(binding: HeroBinding): void {
  if (!binding.attached) return;
  const opacity = fallbackLooksGhost(binding.view.group);
  if (opacity === null || binding.ghostOpacity === opacity) return;
  binding.ghostOpacity = opacity;
  for (const root of binding.lodRoots) applyGhostOpacity(root, opacity);
}

function applyVisibility(binding: HeroBinding): void {
  const useHero = enabled && binding.attached && kit !== null;
  setFallbackVisible(binding.view.group, !useHero);
  for (const root of binding.lodRoots) root.visible = useHero && root.visible;
  if (useHero) showLod(binding, binding.lod);
  else for (const root of binding.lodRoots) root.visible = false;
}

function ensureKit(): void {
  if (kit || kitPromise || loadFailed) return;
  kitPromise = loadHeroKit().then((loaded) => {
    kitPromise = null;
    if (!loaded) {
      loadFailed = true;
      kit = null;
      for (const binding of bindings) applyVisibility(binding);
      return null;
    }
    kit = loaded;
    for (const binding of bindings) attachKit(binding);
    if (factoryMode && enabled && ownFactoryActive) registerHeroFactory();
    return loaded;
  });
}

function currentDistance(group: THREE.Group): number {
  if (!runtime.camera) return 0;
  const cameraPos = new THREE.Vector3();
  runtime.camera.getWorldPosition(cameraPos);
  const carPos = new THREE.Vector3();
  group.getWorldPosition(carPos);
  return cameraPos.distanceTo(carPos);
}

function refreshBinding(binding: HeroBinding): void {
  if (!binding.attached) return;
  restoreHeroMaterials(binding.view.group);
  const isPlayer = Boolean(binding.view.group.userData.player);
  const lod = pickHeroLod(isPlayer, currentDistance(binding.view.group));
  if (enabled && binding.attached) showLod(binding, lod);
  applyVisibility(binding);
  syncHeroShadowFlags(binding);
}

function publishApi(): void {
  const api = {
    setEnabled(on: boolean) {
      enabled = Boolean(on);
      saveHeroCarEnabled(storage(), enabled);
      if (enabled) {
        if (factoryMode) registerHeroFactory();
        ensureKit();
      } else if (factoryMode) {
        unregisterHeroFactory();
      }
      for (const binding of bindings) applyVisibility(binding);
    },
    toggles(): { enabled: boolean } {
      return { enabled };
    },
    stats(): HeroCarStats {
      return heroCarStats();
    },
  };
  const host = (typeof window === "undefined" ? globalThis : window) as unknown as { __fx?: Record<string, unknown> };
  host.__fx = host.__fx ?? {};
  host.__fx.herocar = api;
}

export function heroCarStats(): HeroCarStats {
  const liveFactory = [...factoryInstances].filter((inst) => inst.root.parent);
  if (liveFactory.length > 0 && enabled && kit) {
    let triangles = 0;
    for (const inst of liveFactory) {
      const lodRoot = inst.lodRoots[inst.lod];
      if (lodRoot?.visible) triangles += triangleCount(lodRoot);
    }
    return {
      ready: true,
      lod: liveFactory[0]!.lod,
      triangles,
      usingFallback: false,
    };
  }
  const live = [...bindings].filter((binding) => binding.view.group.parent);
  const player = live.find((binding) => binding.view.group.userData.player) ?? live[0];
  const usingFallback = !enabled || !kit || !player?.attached;
  let triangles = 0;
  if (!usingFallback) {
    for (const binding of live) {
      if (!binding.attached) continue;
      const root = binding.lodRoots[binding.lod];
      if (root?.visible) triangles += triangleCount(root);
    }
  }
  return {
    ready: kit !== null,
    lod: usingFallback ? -1 : (player?.lod ?? -1),
    triangles,
    usingFallback,
  };
}

export function bindHeroCarRuntime(next: { renderer?: THREE.WebGLRenderer | null; camera?: THREE.Camera | null }): void {
  if (next.renderer !== undefined) {
    runtime.renderer = next.renderer;
    setHeroCarRenderer(next.renderer);
  }
  if (next.camera !== undefined) {
    runtime.camera = next.camera;
    runtime.camera?.layers.enable(HERO_SHADOW_LAYER);
  }
}

export function updateHeroCars(): void {
  for (const binding of [...bindings]) {
    if (!binding.view.group.parent) {
      bindings.delete(binding);
      continue;
    }
    refreshBinding(binding);
  }
}

export async function flushHeroCarLoad(): Promise<void> {
  if (kitPromise) await kitPromise;
}

export function resetHeroCarRuntime(): void {
  bindings.clear();
  factoryInstances.clear();
  if (activeFactory) unregisterHeroFactory();
  factoryMode = false;
  kit = null;
  kitPromise = null;
  loadFailed = false;
  started = false;
  enabled = loadHeroCarEnabled(storage());
  runtime.renderer = null;
  runtime.camera = null;
  setHeroCarRenderer(null);
}

function startRuntime(): void {
  if (started) return;
  started = true;
  enabled = loadHeroCarEnabled(storage());
  publishApi();
}

export function wrapCreateCarView(
  createCarView: (def: CarDefinition, withBeam?: boolean) => CarView,
): (def: CarDefinition, withBeam?: boolean) => CarView {
  startRuntime();
  return (def: CarDefinition, withBeam = false): CarView => {
    const view = createCarView(def, withBeam);
    const binding: HeroBinding = {
      def,
      view,
      lodRoots: [],
      wheels: [],
      spin: [0, 0, 0, 0],
      lod: 0,
      attached: false,
      ghostOpacity: null,
      lastTelemetry: null,
      lastHeadlight: 0,
    };
    bindings.add(binding);
    if (kit) attachKit(binding);
    else if (enabled) ensureKit();

    const innerSync = view.sync.bind(view);
    const innerCabin = view.setCabinVisible.bind(view);

    view.sync = (telemetry: VehicleTelemetry, dt: number, headlight: number) => {
      innerSync(telemetry, dt, headlight);
      binding.lastTelemetry = telemetry;
      binding.lastHeadlight = headlight;
      if (!binding.attached) {
        if (kit) attachKit(binding);
        applyVisibility(binding);
        if (binding.attached) applyHeroFrame(binding, telemetry, dt, headlight);
        return;
      }
      applyHeroFrame(binding, telemetry, dt, headlight);
    };

    view.setCabinVisible = (visible: boolean) => {
      innerCabin(visible);
      if (!binding.attached) return;
      for (const root of binding.lodRoots) setHeroCabinVisible(root, visible);
    };

    applyVisibility(binding);
    return view;
  };
}

function applyWheelPoses(root: THREE.Group, wheelBindings: HeroWheelBinding[], poses: readonly WheelPose[]): void {
  root.updateMatrixWorld(true);
  const carPos = new THREE.Vector3();
  poses.forEach((pose, index) => {
    const binding = wheelBindings[index];
    if (!binding) return;
    const pivot = binding.steer ?? binding.wheel;
    if (!pivot) return;
    carPos.copy(pose.position);
    root.localToWorld(carPos);
    if (pivot.parent) pivot.parent.worldToLocal(carPos);
    pivot.position.set(carPos.x, carPos.y, carPos.z);
    const steerAngle = index < 2 ? pose.steer : 0;
    if (binding.steer) {
      binding.steer.rotation.order = "YXZ";
      binding.steer.rotation.y = steerAngle;
      binding.steer.rotation.x = 0;
      binding.steer.rotation.z = 0;
      if (binding.wheel) {
        binding.wheel.rotation.order = "YXZ";
        binding.wheel.rotation.y = 0;
        binding.wheel.rotation.x = pose.spin;
        binding.wheel.rotation.z = 0;
      }
      return;
    }
    if (!binding.wheel) return;
    binding.wheel.rotation.order = "YXZ";
    binding.wheel.rotation.y = steerAngle;
    binding.wheel.rotation.x = pose.spin;
    binding.wheel.rotation.z = 0;
  });
}

function createHeroPlayerModel(ctx: { camera: THREE.Camera }, opts: CarOptions): CarModel | null {
  if (!enabled || !kit) return null;
  const def = opts.view.rig.def;
  const fit = def.length / HERO_LENGTH;
  const root = new THREE.Group();
  root.name = "herocar-player";
  root.userData.herocarRoot = true;
  root.userData.herocar = true;

  const paints: LayeredPaint[] = [];
  const disposableMaterials = new Set<THREE.Material>();
  const lodRoots = kit.lods.map((source, lod) => {
    const lodRoot = cloneLod(source, lod as HeroLod, lod === 0);
    lodRoot.position.set(0, -def.cgHeight, 0);
    lodRoot.scale.setScalar(fit);
    lodRoot.visible = lod === 0;
    root.add(lodRoot);
    return lodRoot;
  });

  // Compute each paint mesh's local-to-car-space transform and swap onto PR #14's layered paint builder.
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  for (const lodRoot of lodRoots) {
    lodRoot.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      let replaced = false;
      const next = mats.map((material) => {
        const kind = (material.userData?.herocarKind as string | undefined) ?? "";
        if (kind !== "paint") {
          disposableMaterials.add(material);
          return material;
        }
        replaced = true;
        const space = invRoot.clone().multiply(mesh.matrixWorld);
        const layered = createLayeredPaint(def.paint, {
          quality: opts.quality,
          frame: opts.frame,
          space,
        });
        layered.userData.herocarKind = "paint";
        layered.userData.herocarMapped = true;
        paints.push(layered);
        material.dispose();
        return layered;
      });
      if (replaced) {
        mesh.material = Array.isArray(mesh.material) ? next : next[0]!;
        mesh.userData.fxOriginalMaterial = mesh.material;
      }
    });
  }

  ctx.camera.layers.enable(HERO_SHADOW_LAYER);
  runtime.camera?.layers.enable(HERO_SHADOW_LAYER);

  const wheelsByLod = lodRoots.map((lodRoot) => bindHeroWheels(lodRoot));
  const instance: HeroFactoryInstance = { root, lodRoots, lod: 0 };
  factoryInstances.add(instance);

  return {
    root,
    update(dt: number, frame: CarFrame) {
      const lod = pickHeroLod(true, frame.distance);
      instance.lod = lod;
      lodRoots.forEach((lodRoot, i) => {
        lodRoot.visible = i === lod;
        setHeroCabinVisible(lodRoot, !frame.interior);
      });
      keepLayeredPaint(root);
      for (const paint of paints) paint.coat.follow(dt, frame);
      applyHeroEnvironment(root);
      applyHeroLights(root, frame.headlights, frame.braking);
      const activeWheels = wheelsByLod[lod];
      if (activeWheels) applyWheelPoses(root, activeWheels, frame.wheels);
    },
    dispose() {
      factoryInstances.delete(instance);
      for (const paint of paints) paint.dispose();
      for (const material of disposableMaterials) material.dispose();
      paints.length = 0;
      disposableMaterials.clear();
    },
  };
}

function registerHeroFactory(): void {
  if (!activeFactory) {
    activeFactory = (ctx, opts) => createHeroPlayerModel(ctx, opts);
  }
  ownFactoryActive = true;
  settingOwnFactory = true;
  try {
    setPlayerCarFactory(activeFactory);
  } finally {
    settingOwnFactory = false;
  }
}

function unregisterHeroFactory(): void {
  if (!ownFactoryActive) return;
  ownFactoryActive = false;
  activeFactory = null;
  settingOwnFactory = true;
  try {
    setPlayerCarFactory(null);
  } finally {
    settingOwnFactory = false;
  }
}

/** Installs the Blender hero car through PR #14's setPlayerCarFactory hook and layered paint builder. */
export function installHeroCarFactory(): void {
  startRuntime();
  factoryMode = true;
  if (!stopFactoryWatch) {
    stopFactoryWatch = onPlayerCarFactory(() => {
      if (!settingOwnFactory) {
        ownFactoryActive = false;
        activeFactory = null;
      }
    });
  }
  if (enabled) {
    registerHeroFactory();
    ensureKit();
  }
}
