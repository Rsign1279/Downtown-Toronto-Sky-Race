import * as THREE from "three";
import type { CarView } from "../../render/carMesh";
import { ReflectionEnv } from "./env";
import { acquireCar, LODS, releaseCar, type CarGeometry, type Lod, type MeshName } from "./factory";
import { adapter } from "./materialsAdapter";
import { carMaterials, disposeCarMaterials, SharedMaterials, type CarMaterials } from "./materials";
import { styleFor, type Style } from "./styles";
import { contactTexture } from "./textures";
import type { FxContext, FxModule, FxState, Quality } from "./types";

export type FeatureId = "bodies" | "reflections" | "contactShadow";
export type Toggles = Record<FeatureId, boolean>;

export interface CarStats {
  index: number;
  carId: string;
  style: string;
  ghost: boolean;
  lod: Lod;
  distance: number;
  /** Meshes drawn right now, contact shadow and glow included. */
  meshes: number;
  triangles: number;
  parts: string[];
  paint: string;
  interior: boolean;
  braking: boolean;
  headEmissive: number;
  tailEmissive: number;
}

export interface CarsStats {
  enabled: Toggles;
  quality: Quality;
  cars: CarStats[];
  totals: { cars: number; meshes: number; triangles: number };
  env: { active: boolean; key: string; deferred: boolean };
  hiddenBaseMeshes: number;
  /** Where paint, part materials and bevels came from: the PR #4 library or plain three.js. */
  materials: string;
  disposed: boolean;
}

export interface CarsModule extends FxModule {
  attach(views: CarView[], ghost: CarView | null): void;
  stats(): CarsStats;
  toggles(): Toggles;
}

const STORAGE_KEY = "toronto-fx-cars";
const FEATURES: { id: FeatureId; label: string }[] = [
  { id: "bodies", label: "Detailed car bodies" },
  { id: "reflections", label: "Paint reflections" },
  { id: "contactShadow", label: "Contact shadows" },
];
const DEFAULTS: Toggles = { bodies: true, reflections: true, contactShadow: true };

/** Opponent colours in sRGB hex: silver, graphite, white, deep red, racing green, orange, pearl blue. */
const PALETTE = [0xb9bec4, 0x3f454c, 0xe6e8e8, 0x86121a, 0x17452f, 0xc9520f, 0x2c5c9c];
const ACCENTS = [0x1b1d21, 0xd0d4d8, 0x9d1a1f, 0xe4e6e8, 0xd9c37a, 0x14161a, 0xe4e6e8];

/** Upper camera distance for high and medium detail, per preset. */
const REACH: Record<Quality, [number, number]> = { high: [16, 55], medium: [0, 42], low: [0, 0] };
const HYSTERESIS = 0.15;
const SPIN_AXIS = new THREE.Vector3(1, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);

const SURFACE: Record<MeshName, string> = {
  paint: "carpaint", trim: "plastic", glass: "glass", metal: "metal", head: "emissive", tail: "emissive", decal: "plastic",
  cockpit: "plastic", damage: "plastic", tire: "rubber", rim: "metal", brake: "metal",
};

interface LodSet {
  lod: Lod;
  car: CarGeometry;
  group: THREE.Group;
  meshes: Map<MeshName, THREE.Mesh>;
  /** Private geometry shells that share attributes with the cache, so draw ranges can differ per car. */
  shells: THREE.BufferGeometry[];
}

interface Entry {
  index: number;
  view: CarView;
  style: Style;
  ghost: boolean;
  root: THREE.Group;
  sets: LodSet[];
  active: LodSet;
  materials: CarMaterials;
  extra: THREE.Material[];
  shadow: THREE.Mesh;
  glow: THREE.InstancedMesh | null;
  base: { mesh: THREE.Object3D; mask: number }[];
  basePaint: THREE.HSL;
  colour: THREE.Color;
  interior: boolean;
  distance: number;
  headLevel: number;
  tailLevel: number;
}

function readToggles(): Toggles {
  const out = { ...DEFAULTS };
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (saved && typeof saved === "object") {
      for (const { id } of FEATURES) {
        const value = (saved as Record<string, unknown>)[id];
        if (typeof value === "boolean") out[id] = value;
      }
    }
  } catch {
    // Blocked storage or bad JSON: keep the defaults.
  }
  return out;
}

function writeToggles(toggles: Toggles): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    // Private mode or blocked storage: the toggle still applies for this session.
  }
}

export function createModule(ctx: FxContext): CarsModule {
  const toggles = readToggles();
  let quality = ctx.quality;
  let shared = new SharedMaterials(quality);
  const env = new ReflectionEnv(ctx.renderer ?? null);
  const shadowMap = contactTexture();
  const shadowPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const glowPlane = new THREE.PlaneGeometry(1, 1);
  let entries: Entry[] = [];
  let attached: { views: CarView[]; ghost: CarView | null } = { views: [], ghost: null };
  let disposed = false;
  let envTexture: THREE.Texture | null = null;

  const point = new THREE.Vector3();
  const place = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const matrix = new THREE.Matrix4();
  const steer = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const inverse = new THREE.Quaternion();
  const heading = new THREE.Vector3();
  const hsl: THREE.HSL = { h: 0, s: 0, l: 0 };
  const tint = new THREE.Color();

  function materialFor(entry: Pick<Entry, "materials">, name: MeshName): THREE.Material {
    switch (name) {
      case "paint": return entry.materials.paint;
      case "decal": return entry.materials.decal;
      case "head": return entry.materials.head;
      case "tail": return entry.materials.tail;
      default: return shared[name];
    }
  }

  function buildSet(entry: Omit<Entry, "active">, lod: Lod): LodSet {
    const { def } = entry.view.rig;
    const car = acquireCar(def.id, lod, { radius: def.wheelRadius, width: def.wheelWidth });
    const group = new THREE.Group();
    group.name = `fx-car-${lod}`;
    const meshes = new Map<MeshName, THREE.Mesh>();
    const shells: THREE.BufferGeometry[] = [];
    for (const [name, source] of car.meshes) {
      if (name === "cockpit" && (entry.index !== 0 || entry.ghost)) continue;
      if (name === "damage" && entry.ghost) continue;
      let geometry = source;
      if (car.open.has(name) && entry.index === 0 && !entry.ghost) {
        geometry = new THREE.BufferGeometry();
        for (const [key, attribute] of Object.entries(source.attributes)) geometry.setAttribute(key, attribute);
        geometry.setIndex(source.index);
        geometry.boundingSphere = source.boundingSphere;
        geometry.boundingBox = source.boundingBox;
        shells.push(geometry);
      }
      let material = materialFor(entry, name);
      if (entry.ghost) {
        material = adapter.duplicate(material as THREE.MeshStandardMaterial);
        material.transparent = true;
        material.opacity *= 0.38;
        material.depthWrite = name === "paint";
        entry.extra.push(material);
      }
      const wheel = name === "tire" || name === "rim" || name === "brake";
      let mesh: THREE.Mesh;
      if (wheel) {
        const instanced = new THREE.InstancedMesh(geometry, material, 4);
        instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        instanced.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.6);
        mesh = instanced;
      } else mesh = new THREE.Mesh(geometry, material);
      mesh.name = `fx-car-${name}`;
      mesh.userData.kind = "car";
      mesh.userData.surface = SURFACE[name];
      mesh.userData.part = name;
      mesh.castShadow = !entry.ghost && (name === "paint" || name === "tire" || (name === "trim" && lod === "high"));
      mesh.receiveShadow = name === "paint" || name === "trim" || name === "cockpit" || name === "decal";
      mesh.renderOrder = name === "glass" ? 3 : name === "decal" || name === "damage" ? 2 : 0;
      mesh.visible = name !== "cockpit" && name !== "damage";
      meshes.set(name, mesh);
      group.add(mesh);
    }
    group.visible = false;
    entry.root.add(group);
    return { lod, car, group, meshes, shells };
  }

  function buildEntry(view: CarView, index: number, ghost: boolean): Entry {
    const { def } = view.rig;
    const style = styleFor(def.id);
    const base: Entry["base"] = [];
    view.group.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) base.push({ mesh: node, mask: node.layers.mask });
    });
    const root = new THREE.Group();
    root.name = "fx-car";
    root.userData.kind = "car";
    view.group.add(root);
    const pick = (index * 5 + 1) % PALETTE.length;
    const own = index === 0 || ghost;
    const colour = new THREE.Color(own ? def.paint : PALETTE[pick]!);
    const materials = carMaterials(shared, quality, index, colour, own ? def.accent : ACCENTS[pick]!);
    const shadow = new THREE.Mesh(
      shadowPlane,
      new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    );
    shadow.name = "fx-car-contact";
    shadow.userData.kind = "car";
    shadow.userData.surface = "plastic";
    shadow.userData.part = "contactShadow";
    shadow.scale.set(def.width * 1.3, 1, def.length * 1.16);
    shadow.renderOrder = 1;
    root.add(shadow);

    const partial: Omit<Entry, "active"> = {
      index, view, style, ghost, root, sets: [], materials, extra: [shadow.material as THREE.Material], shadow, glow: null, base,
      basePaint: new THREE.Color(def.paint).getHSL({ h: 0, s: 0, l: 0 }), colour, interior: false, distance: 0, headLevel: -1, tailLevel: -1,
    };
    const cap = ghost ? Math.min(1, LODS.indexOf(quality)) : LODS.indexOf(quality);
    const floor = ghost ? cap : 0;
    for (let i = cap; i >= floor; i--) partial.sets.push(buildSet(partial, LODS[i]!));
    const entry = partial as Entry;
    entry.active = entry.sets[0]!;
    entry.active.group.visible = true;
    if (!ghost && quality !== "low") addGlow(entry);
    placeWheels(entry);
    return entry;
  }

  function addGlow(entry: Entry): void {
    const { lamps } = entry.active.car;
    const material = new THREE.MeshBasicMaterial({
      map: shared.glowMap, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const glow = new THREE.InstancedMesh(glowPlane, material, 4);
    [lamps.head, lamps.tail].forEach((lamp, k) => {
      for (const s of [0, 1]) {
        const x = s ? -lamp.x : lamp.x;
        const size = k ? 0.62 : 0.72;
        // Face outward a little so the halo hugs the corner of the car instead of floating beside it.
        const yaw = (s ? -1 : 1) * (k ? Math.PI - 0.2 : 0.2);
        turn.setFromAxisAngle(UP, yaw);
        matrix.compose(place.set(x + Math.sin(yaw) * 0.07, lamp.y, lamp.z + Math.cos(yaw) * 0.07), turn, point.set(size, size * 0.62, 1));
        glow.setMatrixAt(k * 2 + s, matrix);
        glow.setColorAt(k * 2 + s, tint.setRGB(0, 0, 0));
      }
    });
    glow.name = "fx-car-glow";
    glow.userData.kind = "car";
    glow.userData.surface = "emissive";
    glow.userData.part = "glow";
    glow.renderOrder = 4;
    glow.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    glow.visible = false;
    entry.glow = glow;
    entry.extra.push(material);
    entry.root.add(glow);
  }

  function dropEntries(): void {
    for (const entry of entries) {
      for (const { mesh, mask } of entry.base) mesh.layers.mask = mask;
      entry.root.removeFromParent();
      for (const set of entry.sets) {
        for (const mesh of set.meshes.values()) if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
        for (const shell of set.shells) shell.dispose();
        releaseCar(set.car);
      }
      entry.glow?.dispose();
      for (const material of entry.extra) material.dispose();
      disposeCarMaterials(entry.materials);
    }
    entries = [];
  }

  function rebuild(): void {
    dropEntries();
    attached.views.forEach((view, index) => entries.push(buildEntry(view, index, false)));
    if (attached.ghost) entries.push(buildEntry(attached.ghost, 0, true));
    showBodies();
  }

  function showBodies(): void {
    for (const entry of entries) {
      entry.root.visible = toggles.bodies;
      entry.shadow.visible = toggles.contactShadow && !entry.ghost;
      for (const { mesh, mask } of entry.base) mesh.layers.mask = toggles.bodies ? 0 : mask;
    }
  }

  /**
   * The materials module swaps paint for its own copy and rewrites surface tags whenever it reapplies,
   * so reflections and tags are checked against whatever each mesh carries right now.
   */
  function syncMeshes(entry: Entry): void {
    for (const set of entry.sets) {
      for (const [name, mesh] of set.meshes) {
        if (mesh.userData.surface !== SURFACE[name]) mesh.userData.surface = SURFACE[name];
        if (set !== entry.active || name === "cockpit") continue;
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (material.envMap === envTexture) continue;
        material.envMap = envTexture;
        material.envMapIntensity = name === "trim" || name === "tire" ? 0.7 : 1;
      }
    }
  }

  function syncEnv(state: FxState): void {
    const wanted = toggles.bodies && toggles.reflections && !ctx.scene.environment;
    if (wanted) env.sync(state.timeOfDay, state.weather);
    envTexture = wanted ? env.texture : null;
  }

  function placeWheels(entry: Entry): void {
    const { wheels, def } = entry.view.rig;
    const { wheelInset, ground } = entry.style;
    for (let i = 0; i < 4; i++) {
      const wheel = wheels[i];
      if (!wheel) continue;
      place.copy(wheel.position);
      if (place.lengthSq() < 1e-6) {
        const front = i < 2;
        const track = front ? def.trackFront : def.trackRear;
        place.set(((i % 2 ? 1 : -1) * track) / 2, def.wheelRadius + 0.006 - ground, front ? def.cgToFront : def.cgToFront - def.wheelbase);
      }
      const left = place.x >= 0;
      place.x -= (left ? 1 : -1) * wheelInset;
      steer.setFromAxisAngle(UP, wheel.rotation.y);
      const brakes = entry.active.meshes.get("brake") as THREE.InstancedMesh | undefined;
      if (brakes) {
        // Right hand calipers turn half a revolution about both axes, which keeps them on the leading side.
        turn.copy(steer);
        if (!left) turn.multiply(spin.setFromAxisAngle(UP, Math.PI)).multiply(spin.setFromAxisAngle(SPIN_AXIS, Math.PI));
        brakes.setMatrixAt(i, matrix.compose(place, turn, one));
        brakes.instanceMatrix.needsUpdate = true;
      }
      turn.copy(steer).multiply(spin.setFromAxisAngle(SPIN_AXIS, wheel.rotation.x));
      if (!left) turn.multiply(spin.setFromAxisAngle(UP, Math.PI));
      matrix.compose(place, turn, one);
      for (const name of WHEEL_PARTS) {
        const mesh = entry.active.meshes.get(name) as THREE.InstancedMesh | undefined;
        if (!mesh) continue;
        mesh.setMatrixAt(i, matrix);
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  function chooseLod(entry: Entry): void {
    if (entry.sets.length < 2) return;
    const scale = entry.index === 0 ? 1.7 : 1;
    const [high, medium] = REACH[quality];
    const now = LODS.indexOf(entry.active.lod);
    const at = (limit: number, level: number): number => limit * scale * (now >= level ? 1 + HYSTERESIS : 1);
    const d = entry.distance;
    const level = Math.min(LODS.indexOf(quality), d < at(high, 2) ? 2 : d < at(medium, 1) ? 1 : 0);
    if (level === now) return;
    for (const set of entry.sets) {
      const on = LODS.indexOf(set.lod) === level;
      set.group.visible = on;
      if (on) entry.active = set;
    }
  }

  function chooseInterior(entry: Entry, state: FxState): void {
    if (entry.index !== 0 || entry.ghost) return;
    point.copy(ctx.camera.position);
    entry.view.group.worldToLocal(point);
    const riding = (state.cameraMode === "cockpit" || state.cameraMode === "hood") && !state.inMenu && entry.distance < 3.2;
    const inside = riding || (Math.abs(point.x) < 0.6 && Math.abs(point.z) < 1.1 && point.y > 0 && point.y < 1);
    entry.interior = inside;
    const { meshes, car } = entry.active;
    for (const [name, count] of car.open) {
      const mesh = meshes.get(name);
      if (mesh) mesh.geometry.drawRange.count = inside ? count : Infinity;
    }
    const glass = meshes.get("glass");
    if (glass) glass.visible = !inside;
    const cockpit = meshes.get("cockpit");
    const onHood = inside && state.cameraMode === "hood";
    if (cockpit) cockpit.visible = inside && !onHood;
    // The hood camera is fixed a few centimetres above the cowl. Sinking the shell gives it a proper view along the hood.
    entry.active.group.position.y = onHood ? -entry.style.hoodDrop : 0;
  }

  function syncLook(entry: Entry): void {
    const { rig } = entry.view;
    const { materials } = entry;
    if (entry.index === 0 && !entry.ghost) materials.paint.color.copy(rig.paint.color);
    else if (!entry.ghost) {
      rig.paint.color.getHSL(hsl);
      const damage = Math.max(0, entry.basePaint.l - hsl.l) / 0.12;
      materials.paint.color.copy(entry.colour);
      if (damage > 0.001) materials.paint.color.offsetHSL(0, -0.08 * damage, -0.12 * damage);
    }
    const lit = THREE.MathUtils.clamp((rig.lamp.emissiveIntensity - 0.25) / 1.4, 0, 1);
    const braking = rig.tail.emissiveIntensity > 1;
    const head = 0.55 + lit * 1.9;
    const tail = braking ? 2.6 : 0.2 + Math.min(1, lit * 1.4) * 0.65;
    if (head !== entry.headLevel || tail !== entry.tailLevel) {
      entry.headLevel = head;
      entry.tailLevel = tail;
      materials.head.emissiveIntensity = head;
      materials.tail.emissiveIntensity = tail;
      const { glow } = entry;
      if (glow) {
        const dark = THREE.MathUtils.smoothstep(lit, 0.3, 0.9);
        const front = dark * 0.75;
        const rear = braking ? 0.3 + 0.6 * dark : dark * 0.32;
        for (let i = 0; i < 4; i++) glow.setColorAt(i, i < 2 ? tint.setRGB(front, front * 0.97, front * 0.9) : tint.setRGB(rear, rear * 0.05, rear * 0.03));
        if (glow.instanceColor) glow.instanceColor.needsUpdate = true;
        glow.visible = front > 0.02 || rear > 0.02;
      }
    }
    const scuff = entry.active.meshes.get("damage");
    if (scuff) scuff.visible = rig.damagePanel.visible;
  }

  /** Keeps the contact shadow flat on the road while the body pitches and rolls. */
  function levelShadow(entry: Entry): void {
    if (!entry.shadow.visible) return;
    const { group } = entry.view;
    inverse.copy(group.quaternion).invert();
    heading.set(0, 0, 1).applyQuaternion(group.quaternion);
    turn.setFromAxisAngle(UP, Math.atan2(heading.x, heading.z));
    entry.shadow.quaternion.copy(inverse).multiply(turn);
    const lift = Math.max(0, group.position.y - entry.style.ground);
    entry.shadow.position.set(0, 0.022 - group.position.y, 0).applyQuaternion(inverse);
    (entry.shadow.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.clamp(1 - lift * 1.6, 0, 1);
  }

  const module: CarsModule = {
    id: "cars",
    features: FEATURES,
    attach(views, ghost) {
      if (disposed) return;
      attached = { views: [...views], ghost };
      rebuild();
    },
    setEnabled(featureId, on) {
      if (!(featureId in toggles) || disposed) return;
      toggles[featureId as FeatureId] = on;
      writeToggles(toggles);
      showBodies();
    },
    setQuality(q) {
      if (disposed || q === quality) return;
      quality = q;
      dropEntries();
      shared.dispose();
      shared = new SharedMaterials(quality);
      rebuild();
    },
    update(_dt, state) {
      if (disposed) return;
      syncEnv(state);
      if (!toggles.bodies) return;
      for (const entry of entries) {
        if (!entry.view.group.visible) continue;
        entry.distance = ctx.camera.position.distanceTo(entry.view.group.position);
        chooseLod(entry);
        syncMeshes(entry);
        chooseInterior(entry, state);
        placeWheels(entry);
        syncLook(entry);
        levelShadow(entry);
      }
    },
    resize() {},
    toggles: () => ({ ...toggles }),
    stats() {
      const cars = entries.map((entry): CarStats => {
        let meshes = 0;
        let triangles = 0;
        const count = (mesh: THREE.Mesh | null): void => {
          if (!mesh?.visible || !toggles.bodies) return;
          meshes += 1;
          const all = mesh.geometry.index?.count ?? 0;
          triangles += (Math.min(all, mesh.geometry.drawRange.count) / 3) * ((mesh as THREE.InstancedMesh).isInstancedMesh ? 4 : 1);
        };
        for (const mesh of entry.active.meshes.values()) count(mesh);
        count(entry.shadow);
        count(entry.glow);
        return {
          index: entry.index, carId: entry.view.rig.def.id, style: entry.style.label, ghost: entry.ghost, lod: entry.active.lod,
          distance: entry.distance, meshes, triangles, parts: entry.active.car.parts,
          paint: `#${entry.materials.paint.color.getHexString()}`, interior: entry.interior,
          braking: entry.view.rig.tail.emissiveIntensity > 1,
          headEmissive: entry.materials.head.emissiveIntensity, tailEmissive: entry.materials.tail.emissiveIntensity,
        };
      });
      return {
        enabled: { ...toggles }, quality, cars,
        totals: { cars: cars.length, meshes: cars.reduce((n, c) => n + c.meshes, 0), triangles: cars.reduce((n, c) => n + c.triangles, 0) },
        env: { active: envTexture !== null, key: env.key, deferred: Boolean(ctx.scene.environment) },
        hiddenBaseMeshes: toggles.bodies ? entries.reduce((n, e) => n + e.base.length, 0) : 0,
        materials: adapter.source,
        disposed,
      };
    },
    dispose() {
      if (disposed) return;
      dropEntries();
      disposed = true;
      attached = { views: [], ghost: null };
      env.dispose();
      envTexture = null;
      shared.dispose();
      shadowMap.dispose();
      shadowPlane.dispose();
      glowPlane.dispose();
      const host = apiHost();
      if (host?.cars?.module === module) delete host.cars;
    },
  };

  const host = apiHost();
  if (host) {
    host.cars = {
      module,
      features: FEATURES,
      setEnabled: module.setEnabled,
      setQuality: module.setQuality,
      toggles: module.toggles,
      stats: module.stats,
    };
  }
  return module;
}

function apiHost(): { cars?: CarsApi } | null {
  if (typeof window === "undefined") return null;
  const root = window as unknown as { __fx?: { cars?: CarsApi } };
  return (root.__fx ??= {});
}

const WHEEL_PARTS = ["tire", "rim"] as const;

export interface CarsApi {
  module: CarsModule;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: Quality): void;
  toggles(): Toggles;
  stats(): CarsStats;
}
