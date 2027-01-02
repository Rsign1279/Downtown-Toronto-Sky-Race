import * as THREE from "three";
import type { CarView } from "../../render/carMesh";
import { lightingFor } from "../../sim/conditions";
import { createPlayerCar, createTrafficCar, onPlayerCarFactory, setPlayerCarFactory, type CarFrame, type CarModel, type CarOptions, type WheelPose } from "./carFactory";
import { ReflectionEnv, tameFill } from "./env";
import { acquireCar, LODS, releaseCar, type CarGeometry, type Lod, type MeshName } from "./factory";
import { evenOpacity, FINISHES, finishFor, PaintLayers, SCRATCH, startWear, stepWear, type LayerPart, type LayerUniforms, type Wear } from "./layers";
import { adapter } from "./materialsAdapter";
import { carMaterials, disposeCarMaterials, SharedMaterials, type CarMaterials } from "./materials";
import { createLayeredPaint, keepLayeredPaint, lacquer, PAINT_MIRROR } from "./paint";
import { mountPanel } from "./panel";
import { styleFor, type Style } from "./styles";
import { contactTexture } from "./textures";
import type { FxContext, FxModule, FxState, Quality } from "./types";

export { createPlayerCar, createTrafficCar, setPlayerCarFactory } from "./carFactory";
export type { CarFactory, CarFrame, CarModel, CarOptions, Reflection, WheelPose } from "./carFactory";
export { createLayeredPaint } from "./paint";
export type { LayeredPaint, LayeredPaintOptions, PaintControls } from "./paint";

export type FeatureId = "bodies" | "reflections" | "contactShadow" | "layeredPaint";
export type Toggles = Record<FeatureId, boolean>;

export interface CarStats {
  index: number;
  carId: string;
  style: string;
  ghost: boolean;
  /** False when an override drew this car. */
  procedural: boolean;
  lod: Lod;
  distance: number;
  /** Meshes drawn right now, contact shadow and glow included. */
  meshes: number;
  triangles: number;
  parts: string[];
  paint: string;
  interior: boolean;
  braking: boolean;
  /** Lamp levels before post-processing scales them. */
  headEmissive: number;
  tailEmissive: number;
  /** Dirt, water and snow on the body, 0 to 1 each. */
  wear: Wear;
}

export interface CarsStats {
  enabled: Toggles;
  quality: Quality;
  cars: CarStats[];
  totals: { cars: number; meshes: number; triangles: number };
  /** `meshes` counts what carries the street reflection right now. Everything else mirrors `scene.environment`. */
  env: { active: boolean; key: string; meshes: number };
  /** Who darkens the road under the cars: the lighting stream, this module, or nobody. */
  contact: "lighting" | "cars" | "off";
  hiddenBaseMeshes: number;
  /** `meshes` counts what carries the paint layers right now. Scratches drop when the surfaces stream draws its own. */
  layers: { active: boolean; meshes: number; scratches: number };
  /** Where paint, part materials and bevels came from: the PR #4 library or plain three.js. */
  materials: string;
  disposed: boolean;
}

export interface CarsModule extends FxModule {
  attach(views: CarView[], ghost: CarView | null): void;
  stats(): CarsStats;
  toggles(): Toggles;
  /** Sets dirt, water or snow on one car, or on all of them. For tests and photos. */
  setWear(wear: Partial<Wear>, index?: number): void;
  /** Washes every car for a race that starts over on the same scene. */
  restart(): void;
}

const STORAGE_KEY = "toronto-fx-cars";
const FEATURES: { id: FeatureId; label: string }[] = [
  { id: "bodies", label: "Detailed car bodies" },
  { id: "reflections", label: "Paint reflections" },
  { id: "contactShadow", label: "Contact shadows" },
  { id: "layeredPaint", label: "Layered paint" },
];
const DEFAULTS: Toggles = { bodies: true, reflections: true, contactShadow: true, layeredPaint: true };

/** Opponent colours in sRGB hex: silver, graphite, white, deep red, racing green, orange, pearl blue. */
const PALETTE = [0xb9bec4, 0x3f454c, 0xe6e8e8, 0x86121a, 0x17452f, 0xc9520f, 0x2c5c9c];
const ACCENTS = [0x1b1d21, 0xd0d4d8, 0x9d1a1f, 0xe4e6e8, 0xd9c37a, 0x14161a, 0xe4e6e8];

/**
 * How strongly each part mirrors the street map. Diffuse light from the map scales with it too, so matte
 * parts are left to `scene.environment` and match the rest of the city.
 */
const MIRROR: Partial<Record<MeshName, number>> = { paint: PAINT_MIRROR, glass: 1, metal: 0.9, rim: 0.85, head: 0.6, tail: 0.35, decal: 0.6 };
const FILL: Record<FxState["timeOfDay"], number> = { day: 0.08, dusk: 0.2, night: 0.4 };
/** The lighting stream makes everything tagged "car" cast a shadow. Only these parts should. */
const CASTERS = new Set<MeshName>(["paint", "tire"]);
const LAYERED: Partial<Record<MeshName, LayerPart>> = { paint: "paint", glass: "glass", trim: "trim", tire: "tire", rim: "rim", decal: "decal" };
/** A longer step between two frames is a reset or a new grid slot. A race skipped ahead in one go still counts up to here. */
const MAX_LEG = 400;
const LIGHTING_CONTACT = "car-contact-shadows";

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

/** Where `placeCamera` in main.ts puts the cockpit camera, metres ahead of the centre of gravity. */
const SEAT_Z = 0.15;

interface Entry {
  index: number;
  view: CarView;
  style: Style;
  ghost: boolean;
  root: THREE.Group;
  model: CarModel;
  /** True while `model` is, or wraps, the procedural car. The three fields below are only filled in then. */
  procedural: boolean;
  sets: LodSet[];
  active: LodSet;
  body: THREE.Group;
  materials: CarMaterials;
  extra: THREE.Material[];
  shadow: THREE.Mesh;
  glow: THREE.InstancedMesh | null;
  base: { mesh: THREE.Object3D; mask: number }[];
  basePaint: THREE.HSL;
  colour: THREE.Color;
  interior: boolean;
  distance: number;
  braking: boolean;
  glowing: boolean;
  lit: number;
  wheels: WheelPose[];
  headLevel: number;
  tailLevel: number;
  wear: Wear | null;
  layers: LayerUniforms;
  /** Where the car stood last frame, null before the first one. */
  last: { x: number; z: number; yaw: number } | null;
  /** Wheel angle and steer rebuilt from the path, because replays only store the pose. */
  roll: number;
  turn: number;
  /** Replay only: speed at the start of the current sample in metres per second, its length so far, and the last deceleration. */
  pace: number | null;
  span: number;
  slowing: number;
  replaying: boolean;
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

/**
 * The lighting stream's shadow scan switches casting on for every mesh of kind "car", and off for anything
 * marked distant. That mark keeps glass, halos, decals and the contact quad from throwing solid shadows.
 */
function noCast(mesh: THREE.Mesh): void {
  mesh.userData.distant = true;
}

/** Stands in for the detail levels of a car this module did not build. */
function noSet(style: Style, lod: Lod): LodSet {
  const lamps = { head: new THREE.Vector3(), tail: new THREE.Vector3() };
  return { lod, car: { style: style.id, lod, meshes: new Map(), open: new Map(), parts: [], triangles: 0, lamps }, group: new THREE.Group(), meshes: new Map(), shells: [] };
}

export function createModule(ctx: FxContext): CarsModule {
  const toggles = readToggles();
  let quality = ctx.quality;
  let shared = new SharedMaterials(quality);
  let layers = new PaintLayers(quality);
  const env = new ReflectionEnv(ctx.renderer ?? null);
  const shadowMap = contactTexture();
  const shadowPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const glowPlane = new THREE.PlaneGeometry(1, 1);
  let entries: Entry[] = [];
  let attached: { views: CarView[]; ghost: CarView | null } = { views: [], ghost: null };
  let disposed = false;
  let envTexture: THREE.Texture | null = null;
  /** Kept at full strength while the scene's own dim map is in use. Glass, rims and lamps have no clear coat to do the mirroring. */
  const fill = { value: 1 };
  const lacquered = { fill, base: { value: 1 } };
  const bare = { fill, base: { value: 1 } };
  let sceneContact: THREE.Object3D | null = null;
  let contact: CarsStats["contact"] = "off";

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
  const reflection = { map: null as THREE.Texture | null, fill: 1, base: 1 };

  function materialFor(entry: Pick<Entry, "materials">, name: MeshName): THREE.Material {
    switch (name) {
      case "paint": return entry.materials.paint;
      case "decal": return entry.materials.decal;
      case "head": return entry.materials.head;
      case "tail": return entry.materials.tail;
      default: return shared[name];
    }
  }

  function buildSet(entry: Entry, lod: Lod): LodSet {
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
        if (name === "tire" || name === "trim") evenOpacity(material);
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
      mesh.castShadow = !entry.ghost && (CASTERS.has(name) || (name === "trim" && lod === "high"));
      if (!mesh.castShadow) noCast(mesh);
      mesh.receiveShadow = name === "paint" || name === "trim" || name === "cockpit" || name === "decal";
      mesh.renderOrder = name === "glass" ? 3 : name === "decal" || name === "damage" ? 2 : 0;
      mesh.visible = name !== "cockpit" && name !== "damage";
      meshes.set(name, mesh);
      group.add(mesh);
    }
    group.visible = false;
    entry.body.add(group);
    return { lod, car, group, meshes, shells };
  }

  /** Walks the palette in a fixed order and steps over anything close to the player's own colour. */
  function opponentPaint(index: number): number {
    const player = new THREE.Color(attached.views[0]?.rig.def.paint ?? 0);
    const free = PALETTE.map((_, i) => (i * 5 + 6) % PALETTE.length).filter((i) => {
      const c = new THREE.Color(PALETTE[i]!);
      return Math.hypot(c.r - player.r, c.g - player.g, c.b - player.b) > 0.225;
    });
    return free[Math.max(0, index - 1) % free.length]!;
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
    const pick = opponentPaint(index);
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
    noCast(shadow);
    shadow.scale.set(def.width * 1.3, 1, def.length * 1.16);
    shadow.renderOrder = 1;
    root.add(shadow);

    const frame = { ground: style.ground, front: def.cgToFront, rear: def.cgToFront - def.wheelbase };
    const body = new THREE.Group();
    body.name = "fx-car-body";
    const entry = {
      wear: null, last: null, roll: 0, turn: 0, pace: null, span: 0, slowing: 0, replaying: false, layers: layers.uniforms(FINISHES[finishFor(def.id)], frame),
      index, view, style, ghost, root, body, procedural: false, sets: [], active: noSet(style, quality), materials, extra: [shadow.material as THREE.Material], shadow, glow: null, base,
      basePaint: new THREE.Color(def.paint).getHSL({ h: 0, s: 0, l: 0 }), colour, interior: false, distance: 0, braking: false, glowing: false, lit: 0, headLevel: -1, tailLevel: -1,
      wheels: range4(() => ({ position: new THREE.Vector3(), steer: 0, spin: 0 })),
    } as Omit<Entry, "model"> as Entry;
    poseWheels(entry);
    const opts: CarOptions = { view, index, quality, ghost, frame, standard: () => procedural(entry) };
    entry.model = index === 0 && !ghost ? createPlayerCar(ctx, opts) : createTrafficCar(ctx, opts);
    root.add(entry.model.root);
    return entry;
  }

  /** Our own car for a slot, in the same shape an override has to return. */
  function procedural(entry: Entry): CarModel {
    const { ghost, body } = entry;
    const own: CarModel = {
      root: body,
      update(_dt, frame) {
        chooseLod(entry);
        syncMeshes(entry);
        showInterior(entry, frame.state);
        placeWheels(entry);
        syncLook(entry, frame);
      },
      dispose() {
        for (const set of entry.sets) {
          for (const mesh of set.meshes.values()) if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
          for (const shell of set.shells) shell.dispose();
          releaseCar(set.car);
        }
        entry.sets = [];
        entry.glow?.dispose();
        entry.glow = null;
      },
    };
    if (entry.procedural) return own;
    entry.procedural = true;
    const cap = ghost ? Math.min(1, LODS.indexOf(quality)) : LODS.indexOf(quality);
    const floor = ghost ? cap : 0;
    for (let i = cap; i >= floor; i--) entry.sets.push(buildSet(entry, LODS[i]!));
    entry.active = entry.sets[0]!;
    entry.active.group.visible = true;
    if (!ghost && quality !== "low") addGlow(entry);
    placeWheels(entry);
    return own;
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
    noCast(glow);
    glow.renderOrder = 4;
    glow.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    glow.visible = false;
    entry.glow = glow;
    entry.extra.push(material);
    entry.body.add(glow);
  }

  function dropEntry(entry: Entry): void {
    for (const { mesh, mask } of entry.base) mesh.layers.mask = mask;
    entry.root.removeFromParent();
    entry.model.root.removeFromParent();
    entry.model.dispose();
    for (const material of entry.extra) material.dispose();
    disposeCarMaterials(entry.materials);
  }

  function dropEntries(): void {
    entries.forEach(dropEntry);
    entries = [];
  }

  /** A new factory for the player's car swaps that one car in place. It keeps its dirt and its place on the road. */
  const stopWatching = onPlayerCarFactory(() => {
    const old = entries[0];
    if (disposed || !old || old.ghost) return;
    dropEntry(old);
    const next = buildEntry(old.view, 0, false);
    const { wear, last, roll, turn: steered, replaying } = old;
    Object.assign(next, { wear, last, roll, turn: steered, replaying });
    entries[0] = next;
    showBodies();
  });

  function rebuild(): void {
    dropEntries();
    attached.views.forEach((view, index) => entries.push(buildEntry(view, index, false)));
    if (attached.ghost) entries.push(buildEntry(attached.ghost, 0, true));
    showBodies();
  }

  /**
   * One shadow under each car. The lighting stream draws its own while a race runs, so ours only shows when
   * that one is hidden. Our toggle covers both, through the layer mask because lighting owns `visible`.
   */
  function syncContact(): void {
    if (!sceneContact?.parent) sceneContact = ctx.scene.getObjectByName(LIGHTING_CONTACT) ?? null;
    if (sceneContact) sceneContact.layers.mask = toggles.contactShadow || !toggles.bodies ? 1 : 0;
    const theirs = Boolean(sceneContact?.visible);
    contact = !toggles.contactShadow || !toggles.bodies ? "off" : theirs ? "lighting" : "cars";
    for (const entry of entries) entry.shadow.visible = contact === "cars" && !entry.ghost;
  }

  function showBodies(): void {
    syncContact();
    for (const entry of entries) {
      entry.root.visible = toggles.bodies;
      for (const { mesh, mask } of entry.base) mesh.layers.mask = toggles.bodies ? 0 : mask;
      // Tag layered paint immediately so surfaces.update() does not clone freshly swapped car meshes before cars.update() runs.
      if (entry.procedural) syncMeshes(entry);
    }
  }

  /**
   * The materials module swaps paint for its own copy and rewrites surface tags whenever it reapplies,
   * so reflections and tags are checked against whatever each mesh carries right now. A material's own
   * map wins over `scene.environment`; clearing it hands the part back to the scene.
   */
  function syncMeshes(entry: Entry): void {
    for (const set of entry.sets) {
      for (const [name, mesh] of set.meshes) {
        if (mesh.userData.surface !== SURFACE[name]) mesh.userData.surface = SURFACE[name];
        const strength = MIRROR[name];
        if (set === entry.active) layer(mesh, name, entry);
        if (set !== entry.active || strength === undefined) continue;
        const material = mesh.material as THREE.MeshStandardMaterial;
        tameFill(material, name === "paint" ? lacquered : bare);
        if (name === "paint" && (material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) lacquer(material as THREE.MeshPhysicalMaterial);
        if (material.envMap === envTexture) continue;
        material.envMap = envTexture;
        material.envMapIntensity = strength;
      }
    }
  }

  /** Trim, glass, tires and rims are shared by every car, so they wear what the player's car wears. */
  function layer(mesh: THREE.Mesh, name: MeshName, entry: Entry): void {
    const part = LAYERED[name];
    if (!part || entry.ghost) return;
    layers.apply(mesh.material as THREE.MeshStandardMaterial, part, name === "paint" || name === "decal" ? entry.layers : layers.share(entries[0]!.layers));
  }

  function syncWear(entry: Entry, dt: number, state: FxState): void {
    const { position, quaternion } = entry.view.group;
    heading.set(0, 0, 1).applyQuaternion(quaternion);
    const now = { x: position.x, z: position.z, yaw: Math.atan2(heading.x, heading.z) };
    if (!Number.isFinite(now.x + now.z + now.yaw)) return;
    // Going in and out of a replay moves the car without driving it.
    const before = entry.replaying === state.inReplay ? (entry.last ?? now) : now;
    if (entry.replaying !== state.inReplay) entry.pace = null;
    entry.replaying = state.inReplay;
    entry.last = now;
    const dx = now.x - before.x;
    const dz = now.z - before.z;
    const gone = Math.hypot(dx, dz);
    const leg = gone > MAX_LEG ? 0 : gone;
    if (state.inReplay) {
      // A jump back to the start of the clip is not wheel travel.
      if (leg < 8) {
        const ahead = dx * heading.x + dz * heading.z;
        entry.roll = (entry.roll + ahead / entry.view.rig.def.wheelRadius) % (Math.PI * 2);
        const swing = Math.atan2(Math.sin(now.yaw - before.yaw), Math.cos(now.yaw - before.yaw));
        const wanted = Math.abs(ahead) > 0.02 ? THREE.MathUtils.clamp(Math.atan((swing / ahead) * entry.view.rig.def.wheelbase), -0.5, 0.5) : entry.turn;
        entry.turn += (wanted - entry.turn) * Math.min(1, dt * 9);
        measureBraking(entry, dt);
      } else entry.pace = null;
    } else {
      entry.wear ??= startWear(state.weather);
      if (!state.inMenu) stepWear(entry.wear, leg, dt, state.speedKmh, state.weather);
    }
    if (dt > 0) entry.layers.uCarFlow.value = (entry.layers.uCarFlow.value + Math.min(1, state.speedKmh / 200) * dt * 0.8) % 1;
    const { dirt, rain, snow } = (entry.wear ??= startWear(state.weather));
    entry.layers.uCarWear.value.set(dirt, rain, snow, Math.min(1, state.speedKmh / 200));
    entry.layers.uCarFinish.value.w = surfacesDrawScratches() ? SCRATCH.shared : SCRATCH.full;
  }

  /**
   * Replay poses arrive on their own timer, so the distance between two frames jumps about even at a steady speed.
   * The recorded speed does not. It is compared over fifth of a second samples to ride out the same jitter.
   */
  function measureBraking(entry: Entry, dt: number): void {
    const speed = Math.abs(entry.view.rig.replaySpeed);
    entry.pace ??= ((entry.span = 0), (entry.slowing = 0), speed);
    entry.span += Math.max(0, dt);
    if (entry.span < 0.2) return;
    entry.slowing = (entry.pace - speed) / entry.span;
    entry.pace = speed;
    entry.span = 0;
  }

  /** Every mesh of the car in use, whoever built it. */
  function bodyMeshes(entry: Entry): THREE.Mesh[] {
    if (entry.procedural) return [...entry.active.meshes.values()];
    const out: THREE.Mesh[] = [];
    entry.model.root.traverseVisible((node) => void ((node as THREE.Mesh).isMesh && out.push(node as THREE.Mesh)));
    return out;
  }

  const counting = (test: (material: THREE.MeshStandardMaterial) => boolean): number =>
    entries.reduce((n, entry) => n + bodyMeshes(entry).filter((mesh) => test(mesh.material as THREE.MeshStandardMaterial)).length, 0);

  function layered(): number {
    return toggles.bodies && toggles.layeredPaint ? counting((material) => Boolean(material.userData?.fxCarLayers)) : 0;
  }

  function syncEnv(state: FxState): void {
    const wanted = toggles.bodies && toggles.reflections;
    if (wanted) env.sync(state.timeOfDay, state.weather);
    envTexture = wanted ? env.texture : null;
    fill.value = envTexture ? FILL[state.timeOfDay] : 1;
    lacquered.base.value = envTexture ? 0.4 : 1;
    Object.assign(reflection, { map: envTexture, fill: fill.value, base: lacquered.base.value });
  }

  function mirrored(): number {
    return envTexture ? counting((material) => material.envMap === envTexture) : 0;
  }

  function poseWheels(entry: Entry, replay = false): void {
    const { wheels, def } = entry.view.rig;
    const { ground } = entry.style;
    entry.wheels.forEach((pose, i) => {
      const wheel = wheels[i];
      if (!wheel) return;
      const place = pose.position.copy(wheel.position);
      if (place.lengthSq() < 1e-6) {
        const front = i < 2;
        const track = front ? def.trackFront : def.trackRear;
        place.set(((i % 2 ? 1 : -1) * track) / 2, def.wheelRadius + 0.006 - ground, front ? def.cgToFront : def.cgToFront - def.wheelbase);
      }
      pose.steer = replay ? (i < 2 ? entry.turn : 0) : wheel.rotation.y;
      pose.spin = replay ? entry.roll : wheel.rotation.x;
    });
  }

  function placeWheels(entry: Entry): void {
    const { wheelInset } = entry.style;
    for (let i = 0; i < 4; i++) {
      const pose = entry.wheels[i]!;
      place.copy(pose.position);
      const left = place.x >= 0;
      place.x -= (left ? 1 : -1) * wheelInset;
      steer.setFromAxisAngle(UP, pose.steer);
      const brakes = entry.active.meshes.get("brake") as THREE.InstancedMesh | undefined;
      if (brakes) {
        // Right hand calipers turn half a revolution about both axes, which keeps them on the leading side.
        turn.copy(steer);
        if (!left) turn.multiply(spin.setFromAxisAngle(UP, Math.PI)).multiply(spin.setFromAxisAngle(SPIN_AXIS, Math.PI));
        brakes.setMatrixAt(i, matrix.compose(place, turn, one));
        brakes.instanceMatrix.needsUpdate = true;
      }
      turn.copy(steer).multiply(spin.setFromAxisAngle(SPIN_AXIS, pose.spin));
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

  /** Seated in the car on one of the inside cameras. Leaves the camera's place in the car in `point`. */
  function riding(entry: Entry, state: FxState): boolean {
    point.copy(ctx.camera.position);
    entry.view.group.worldToLocal(point);
    return (state.cameraMode === "cockpit" || state.cameraMode === "hood") && !state.inMenu && entry.distance < 3.2;
  }

  function findInterior(entry: Entry, state: FxState): void {
    if (entry.index !== 0 || entry.ghost) return;
    entry.interior = riding(entry, state) || (Math.abs(point.x) < 0.6 && Math.abs(point.z) < 1.1 && point.y > 0 && point.y < 1);
  }

  function showInterior(entry: Entry, state: FxState): void {
    if (entry.index !== 0 || entry.ghost) return;
    const seated = riding(entry, state);
    const inside = entry.interior;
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
    const seat = entry.active.group.position.set(0, onHood ? -entry.style.hoodDrop : 0, 0);
    if (!seated) return;
    // The camera trails its seat by up to a metre at top speed. The shell goes along with it, or the
    // pillars and the dash would drift up the road and into the view.
    const anchor = onHood ? entry.view.rig.def.cgToFront * 0.35 : SEAT_Z;
    seat.x = THREE.MathUtils.clamp(point.x, -0.8, 0.8);
    seat.z = THREE.MathUtils.clamp(point.z - anchor, -1.6, 0.8);
  }

  function lampState(entry: Entry, state: FxState): { lit: number; braking: boolean } {
    const { rig } = entry.view;
    // Nothing syncs the base cars in the menu or a replay, so the last values there would be stale.
    if (state.inMenu || state.inReplay) {
      // Lifting off slows a car by about 1 m/s2. Anything well past that is the brakes.
      return { lit: lightingFor(state.timeOfDay, state.weather).headlight, braking: state.inReplay && entry.slowing > 3 };
    }
    if (rig.lights) return { lit: THREE.MathUtils.clamp(rig.lights.headlight, 0, 1), braking: rig.lights.braking };
    return { lit: THREE.MathUtils.clamp((rig.lamp.emissiveIntensity - 0.25) / 1.4, 0, 1), braking: rig.tail.emissiveIntensity > 1 };
  }

  function syncColour(entry: Entry): void {
    const { rig } = entry.view;
    const { materials } = entry;
    if (entry.index === 0 && !entry.ghost) materials.paint.color.copy(rig.paint.color);
    else if (!entry.ghost) {
      rig.paint.color.getHSL(hsl);
      const damage = Math.max(0, entry.basePaint.l - hsl.l) / 0.12;
      materials.paint.color.copy(entry.colour);
      if (damage > 0.001) materials.paint.color.offsetHSL(0, -0.08 * damage, -0.12 * damage);
    }
  }

  function syncLook(entry: Entry, { headlights: lit, braking }: CarFrame): void {
    const { rig } = entry.view;
    const { materials } = entry;
    // Post-processing multiplies these by up to 5.6 (head) and 6.2 (tail) at night, so they start low.
    const head = 0.6 + lit * 0.45;
    const tail = braking ? 2.2 - lit * 0.9 : 0.2 + lit * 0.16;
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
        entry.glowing = front > 0.02 || rear > 0.02;
      }
    }
    // From the driver's seat the halos would sit on the hood like searchlights.
    if (entry.glow) entry.glow.visible = entry.glowing && !entry.interior;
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

  function frameFor(entry: Entry, state: FxState): CarFrame {
    return {
      state, color: entry.materials.paint.color, wear: (entry.wear ??= startWear(state.weather)), layeredPaint: toggles.layeredPaint, scratches: entry.layers.uCarFinish.value.w,
      wheels: entry.wheels, headlights: entry.lit, braking: entry.braking, damaged: entry.view.rig.damagePanel.visible,
      interior: entry.interior, distance: entry.distance, reflection,
    };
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
      layers.enable(toggles.layeredPaint);
      panel.sync();
      showBodies();
    },
    setQuality(q) {
      if (disposed || q === quality) return;
      quality = q;
      dropEntries();
      shared.dispose();
      shared = new SharedMaterials(quality);
      layers.dispose();
      layers = new PaintLayers(quality);
      layers.enable(toggles.layeredPaint);
      rebuild();
    },
    update(dt, frame) {
      if (disposed) return;
      // Another stream adds a morning. Hours this module has no look for count as day.
      const state = frame.timeOfDay in FILL ? frame : { ...frame, timeOfDay: "day" as const };
      layers.tick(dt);
      syncEnv(state);
      syncContact();
      if (!toggles.bodies) return;
      for (const entry of entries) {
        if (!entry.view.group.visible) continue;
        entry.distance = ctx.camera.position.distanceTo(entry.view.group.position);
        findInterior(entry, state);
        syncWear(entry, dt, state);
        poseWheels(entry, state.inReplay);
        syncColour(entry);
        Object.assign(entry, lampState(entry, state));
        entry.model.update(dt, frameFor(entry, state));
        if (entry.model.root !== entry.body) keepLayeredPaint(entry.model.root);
        levelShadow(entry);
      }
    },
    resize() {},
    toggles: () => ({ ...toggles }),
    setWear(wear, index) {
      for (const entry of entries) {
        if (index !== undefined && entry.index !== index) continue;
        const next = (entry.wear = { ...(entry.wear ?? startWear("dry")) });
        for (const key of ["dirt", "rain", "snow"] as const) {
          const value = wear[key];
          if (typeof value === "number" && Number.isFinite(value)) next[key] = THREE.MathUtils.clamp(value, 0, 1);
        }
      }
    },
    restart() {
      for (const entry of entries) {
        entry.wear = null;
        entry.last = null;
      }
    },
    stats() {
      const cars = entries.map((entry): CarStats => {
        let meshes = 0;
        let triangles = 0;
        const count = (mesh: THREE.Mesh | null): void => {
          if (!mesh?.visible || !toggles.bodies) return;
          meshes += 1;
          const all = mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position")?.count ?? 0;
          triangles += (Math.min(all, mesh.geometry.drawRange.count) / 3) * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
        };
        bodyMeshes(entry).forEach(count);
        count(entry.shadow);
        count(entry.glow);
        return {
          index: entry.index, carId: entry.view.rig.def.id, style: entry.style.label, ghost: entry.ghost, procedural: entry.procedural, lod: entry.active.lod,
          distance: entry.distance, meshes, triangles, parts: entry.active.car.parts,
          paint: `#${entry.materials.paint.color.getHexString()}`, interior: entry.interior,
          braking: entry.braking,
          wear: { ...(entry.wear ?? startWear("dry")) },
          headEmissive: Math.max(0, entry.headLevel), tailEmissive: Math.max(0, entry.tailLevel),
        };
      });
      return {
        enabled: { ...toggles }, quality, cars,
        totals: { cars: cars.length, meshes: cars.reduce((n, c) => n + c.meshes, 0), triangles: cars.reduce((n, c) => n + c.triangles, 0) },
        env: { active: envTexture !== null, key: envTexture ? env.key : "", meshes: mirrored() },
        contact,
        layers: { active: toggles.bodies && toggles.layeredPaint, meshes: layered(), scratches: entries[0]?.layers.uCarFinish.value.w ?? 0 },
        hiddenBaseMeshes: toggles.bodies ? entries.reduce((n, e) => n + e.base.length, 0) : 0,
        materials: adapter.source,
        disposed,
      };
    },
    dispose() {
      if (disposed) return;
      stopWatching();
      dropEntries();
      if (sceneContact) sceneContact.layers.mask = 1;
      sceneContact = null;
      disposed = true;
      attached = { views: [], ghost: null };
      env.dispose();
      envTexture = null;
      shared.dispose();
      layers.dispose();
      panel.dispose();
      shadowMap.dispose();
      shadowPlane.dispose();
      glowPlane.dispose();
      const host = apiHost();
      if (host?.cars?.module === module) delete host.cars;
    },
  };

  layers.enable(toggles.layeredPaint);
  const panel = mountPanel("fx-cars-panel", "Cars", "right:16px;top:330px", FEATURES, module.toggles, module.setEnabled);
  const host = apiHost();
  if (host) {
    host.cars = {
      module,
      features: FEATURES,
      setEnabled: module.setEnabled,
      setQuality: module.setQuality,
      toggles: module.toggles,
      setWear: module.setWear,
      stats: module.stats,
      setPlayerCarFactory,
      createLayeredPaint,
    };
  }
  return module;
}

/** The surfaces stream brings its own paint scratches. Ours step back while those are on. */
function surfacesDrawScratches(): boolean {
  if (typeof window === "undefined") return false;
  const surfaces = (window as unknown as { __fx?: { surfaces?: { toggles?(): Record<string, unknown> } } }).__fx?.surfaces;
  try {
    return Object.entries(surfaces?.toggles?.() ?? {}).some(([id, on]) => on === true && /scratch|paint|car/i.test(id));
  } catch {
    return false;
  }
}

function apiHost(): { cars?: CarsApi } | null {
  if (typeof window === "undefined") return null;
  const root = window as unknown as { __fx?: { cars?: CarsApi } };
  return (root.__fx ??= {});
}

const range4 = <T>(make: () => T): T[] => Array.from({ length: 4 }, make);

const WHEEL_PARTS = ["tire", "rim"] as const;

export interface CarsApi {
  module: CarsModule;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: Quality): void;
  toggles(): Toggles;
  setWear: CarsModule["setWear"];
  stats(): CarsStats;
  /** For scripts and the console. Code imports both from this file. */
  setPlayerCarFactory: typeof setPlayerCarFactory;
  createLayeredPaint: typeof createLayeredPaint;
}
