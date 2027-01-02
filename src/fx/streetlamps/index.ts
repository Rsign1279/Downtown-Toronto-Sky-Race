import * as THREE from "three";
import { buildFixture, triangleCount, type Lod } from "./fixtures";
import { haloGeometry, haloMaterial, poolGeometry, poolMaterial } from "./glow";
import { LAMP_TYPES, lampPlan, type LampSpot, type LampType, type PointObstacle } from "./placement";
import { mountPanel } from "../cars/panel";
import { pinMaterial, Veils } from "./handover";
import type { FxContext, FxModule, FxState, Quality } from "./types";

export type { FxContext, FxModule, FxState, Quality } from "./types";

export type FeatureId = "fixtures" | "glow";
export type StreetlampToggles = Record<FeatureId, boolean>;

export const STORAGE_KEY = "toronto-fx-streetlamps";

export interface Preset {
  /** Fixtures closer than this use the detailed model. */
  high: number;
  medium: number;
  far: number;
  pools: number;
  halos: number;
  /** Makes up for the point lights the smaller presets do not have. */
  poolGain: number;
  shadows: boolean;
}

export const PRESETS: Record<Quality, Preset> = {
  low: { high: 0, medium: 40, far: 260, pools: 130, halos: 420, poolGain: 1.5, shadows: false },
  medium: { high: 24, medium: 110, far: 460, pools: 260, halos: 800, poolGain: 1.25, shadows: false },
  high: { high: 42, medium: 170, far: 720, pools: 420, halos: 1300, poolGain: 1, shadows: true },
};

export interface StreetlampStats {
  enabled: boolean;
  glowEnabled: boolean;
  quality: Quality;
  /** Fixtures in the whole city by type. */
  total: number;
  counts: Record<LampType, number>;
  chunks: number;
  visibleChunks: number;
  /** Fixtures drawn now, by level of detail. */
  instances: { high: number; medium: number; low: number };
  pools: number;
  halos: number;
  anchors: number;
  drawCalls: number;
  shadowDrawCalls: number;
  triangles: number;
  /** Street glow from the base scene, 0 to 1. */
  glow: number;
  refills: number;
  geometries: number;
  materials: number;
}

export interface FixtureInfo {
  x: number;
  z: number;
  headX: number;
  headY: number;
  headZ: number;
  yaw: number;
  type: LampType;
  street: string;
  distance: number;
}

export interface StreetlampsModule extends FxModule {
  id: "streetlamps";
  stats(): StreetlampStats;
  toggles(): StreetlampToggles;
  /** Nearest fixtures to a point, or to the camera when no point is given. */
  nearest(count?: number, x?: number, z?: number): FixtureInfo[];
}

const FEATURES: { id: FeatureId; label: string }[] = [
  { id: "fixtures", label: "Street light fixtures" },
  { id: "glow", label: "Street light glow" },
];

const LODS: readonly Lod[] = [0, 1, 2];
const LOD_NAMES = ["high", "medium", "low"] as const;
const CHUNK = 110;
/** Fixtures this close stay loaded in every direction, so shadows and pools behind the camera hold. */
const KEEP_NEAR = 48;
const ANCHOR_RANGE = 150;
/** A light with no fixture of its own may move this far to find one. */
const LIGHT_REACH = 22;
const REFILL_DISTANCE = 6;
const REFILL_COS = Math.cos((10 * Math.PI) / 180);
const VIEW_MARGIN = (17 * Math.PI) / 180;

const LIGHT_COLOR: Record<LampType, number> = { led: 0xffeedb, cobra: 0xffbd72, heritage: 0xffd096 };
const LENS_COLOR: Record<LampType, number> = { led: 0xe3e7e8, cobra: 0xcfd0c9, heritage: 0xe9e1cd };
const LENS_GAIN: Record<LampType, number> = { led: 0.85, cobra: 1.1, heritage: 0.95 };
/**
 * Pool half length along the street, half width across it, and strength. LED pools stop short of the next lamp on the
 * same side, so the row reads as separate pools. Heritage posts stand behind the race barriers and need the extra width
 * to light the track.
 */
const POOL: Record<LampType, { along: number; across: number; strength: number }> = {
  led: { along: 15, across: 10.5, strength: 0.25 },
  cobra: { along: 15.5, across: 10, strength: 0.26 },
  heritage: { along: 9.5, across: 11, strength: 0.34 },
};
const HALO: Record<LampType, { radius: number; strength: number; cutoff: number }> = {
  led: { radius: 1.3, strength: 0.6, cutoff: 1 },
  cobra: { radius: 1.6, strength: 0.85, cutoff: 0.9 },
  heritage: { radius: 1.25, strength: 0.6, cutoff: 0 },
};
/** The base point lights are tuned for a 5.3 m lamp. Taller heads need more light and more range. */
const POINT_LIGHT: Record<LampType, { gain: number; range: number; drop: number }> = {
  led: { gain: 0.52, range: 44, drop: 0.35 },
  cobra: { gain: 0.66, range: 44, drop: 0.35 },
  heritage: { gain: 0.19, range: 30, drop: 0 },
};
const POOL_Y = 0.06;
const DRESSING_ROOT = "fx-dressing";
const DRESSING_GROUPS = ["dressing-streetlights", "dressing-lamps"];

function loadToggles(): StreetlampToggles {
  const toggles: StreetlampToggles = { fixtures: true, glow: true };
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "null") as Partial<StreetlampToggles> | null;
    if (saved && typeof saved === "object") {
      for (const { id } of FEATURES) if (typeof saved[id] === "boolean") toggles[id] = saved[id];
    }
  } catch {
    // Blocked storage or a damaged entry leaves the defaults on.
  }
  return toggles;
}

function saveToggles(toggles: StreetlampToggles): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    // Private windows can refuse storage. The toggle still works for this session.
  }
}

interface FixtureSet {
  type: LampType;
  lod: Lod;
  metal: THREE.InstancedMesh;
  lens: THREE.InstancedMesh | null;
  capacity: number;
  triangles: number;
}

interface Chunk {
  x: number;
  z: number;
  radius: number;
  items: number[];
}

/** The point light hangs right under its own head, so it would burn the lens, the arm and the top of the post out to white. */
const OWN_LAMP_KNEE = /* glsl */ `#include <aomap_fragment>
  {
    vec3 hot = reflectedLight.directDiffuse + reflectedLight.directSpecular;
    float knee = 1.0 / (1.0 + 2.4 * max(0.0, max(hot.r, max(hot.g, hot.b)) - 0.4));
    reflectedLight.directDiffuse *= knee;
    reflectedLight.directSpecular *= knee;
  }`;

function shieldFromOwnLamp(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <aomap_fragment>", OWN_LAMP_KNEE);
  };
  material.customProgramCacheKey = () => "fx-streetlamps-metal";
}

/** Adds the vertex colour as a brightness map for the glow, so globes and panels do not read as flat stickers. */
function lensMaterial(type: LampType): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: LENS_COLOR[type],
    emissive: LIGHT_COLOR[type],
    emissiveIntensity: 0,
    roughness: 0.28,
    vertexColors: true,
  });
  material.name = `fx-streetlamps-lens-${type}`;
  // Tells the post-processing pass to treat the lens as a street lamp, so it blooms like one.
  material.userData.surface = "emissive";
  material.userData.postfxKind = "lamp";
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor.rgb;",
    ).replace("#include <aomap_fragment>", OWN_LAMP_KNEE);
  };
  material.customProgramCacheKey = () => "fx-streetlamps-lens";
  return material;
}

/**
 * Street glow the atmosphere asked for. The materials module draws a copy of the lamp material and post-processing
 * multiplies whatever is drawn, so this reads the original and undoes that boost. In the menu the atmosphere writes
 * only once, which leaves the boosted value in place for every later frame.
 */
export function streetGlow(lamps: THREE.Mesh): number {
  const material = (lamps.userData.fxOriginalMaterial ?? lamps.material) as THREE.MeshStandardMaterial;
  const { postfxApplied, postfxBase } = material.userData as { postfxApplied?: number; postfxBase?: number };
  const shown = material.emissiveIntensity;
  const boosted = typeof postfxApplied === "number" && typeof postfxBase === "number" && Math.abs(postfxApplied - shown) < 1e-4;
  const value = boosted ? postfxBase : shown;
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function trafficPoles(city: THREE.Object3D): PointObstacle[] {
  const poles = city.getObjectByName("traffic-poles") as THREE.InstancedMesh | undefined;
  if (!poles?.isInstancedMesh) return [];
  const array = poles.instanceMatrix.array;
  return Array.from({ length: poles.count }, (_, i) => ({ x: array[i * 16 + 12]!, z: array[i * 16 + 14]!, r: 2.2 }));
}

/** Grows a sphere over the instances written this refill so the mesh can still be culled as a whole. */
function fitSphere(mesh: THREE.InstancedMesh, pad: number): void {
  const sphere = (mesh.boundingSphere ??= new THREE.Sphere());
  const array = mesh.instanceMatrix.array;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < mesh.count; i++) {
    const o = i * 16;
    minX = Math.min(minX, array[o + 12]!);
    maxX = Math.max(maxX, array[o + 12]!);
    minY = Math.min(minY, array[o + 13]!);
    maxY = Math.max(maxY, array[o + 13]!);
    minZ = Math.min(minZ, array[o + 14]!);
    maxZ = Math.max(maxZ, array[o + 14]!);
  }
  if (mesh.count === 0) return void sphere.makeEmpty();
  sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + pad;
}

function upload(attribute: THREE.InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

function expose(api: Record<string, unknown> | null, module: StreetlampsModule): void {
  if (typeof window === "undefined") return;
  const host = window as unknown as { __fx?: Record<string, { module?: unknown } | undefined> };
  if (api) (host.__fx ??= {}).streetlamps = api;
  else if (host.__fx?.streetlamps?.module === module) delete host.__fx.streetlamps;
}

export function createModule(ctx: FxContext): StreetlampsModule {
  const toggles = loadToggles();
  let quality = ctx.quality;
  let disposed = false;
  let glow = 0;
  let refills = 0;
  let visibleChunks = 0;

  const baseLamps = ctx.city?.getObjectByName("street-lamps") as THREE.InstancedMesh | undefined;
  const basePoles = ctx.city?.getObjectByName("streetlight-poles");
  const spots: LampSpot[] = ctx.city && baseLamps ? lampPlan(trafficPoles(ctx.city)) : [];
  const root = new THREE.Group();
  root.name = "fx-streetlamps";

  const counts: Record<LampType, number> = { led: 0, cobra: 0, heritage: 0 };
  for (const spot of spots) counts[spot.type] += 1;

  // Instance data for the whole city, worked out once. Refills only copy rows from these.
  const matrices = new Float32Array(spots.length * 16);
  const tints = new Float32Array(spots.length * 3);
  const chunkMap = new Map<string, Chunk>();
  {
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const at = new THREE.Vector3();
    const size = new THREE.Vector3();
    spots.forEach((spot, i) => {
      matrix.compose(at.set(spot.x, 0, spot.z), turn.setFromAxisAngle(up, spot.yaw), size.setScalar(spot.scale));
      matrix.toArray(matrices, i * 16);
      const wear = 0.86 + 0.2 * Math.abs(Math.sin(spot.x * 12.9898 + spot.z * 78.233));
      tints[i * 3] = wear;
      tints[i * 3 + 1] = wear * 0.995;
      tints[i * 3 + 2] = wear * 0.98;
      const cx = Math.floor(spot.x / CHUNK);
      const cz = Math.floor(spot.z / CHUNK);
      const key = `${cx},${cz}`;
      let chunk = chunkMap.get(key);
      if (!chunk) {
        chunk = { x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK, radius: CHUNK * 0.71, items: [] };
        chunkMap.set(key, chunk);
      }
      chunk.items.push(i);
    });
  }
  const chunks = [...chunkMap.values()];

  const steel = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.78, metalness: 0 });
  steel.name = "fx-streetlamps-steel";
  const iron = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.36, metalness: 0.25 });
  iron.name = "fx-streetlamps-iron";
  shieldFromOwnLamp(steel);
  shieldFromOwnLamp(iron);
  const lenses = { led: lensMaterial("led"), cobra: lensMaterial("cobra"), heritage: lensMaterial("heritage") };
  const poolLook = poolMaterial();
  const haloLook = haloMaterial();
  const poolReach = poolLook.material.uniforms.uReach as THREE.IUniform<number>;
  const materials: THREE.Material[] = [steel, iron, ...Object.values(lenses), poolLook.material, haloLook.material];
  const geometries: THREE.BufferGeometry[] = [];

  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, name: string, surface: string) => {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, capacity));
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 3).fill(1), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = new THREE.Sphere();
    mesh.matrixAutoUpdate = false;
    mesh.userData.surface = surface;
    mesh.userData.kind = "prop";
    // The lighting pass turns shadows on for every prop unless it is marked distant. Glow cards must never cast.
    mesh.userData.distant = true;
    pinMaterial(mesh);
    root.add(mesh);
    return mesh;
  };

  const sets: FixtureSet[] = [];
  let pools: THREE.InstancedMesh | null = null;
  let halos: THREE.InstancedMesh | null = null;
  if (spots.length > 0) {
    for (const type of LAMP_TYPES) {
      for (const lod of LODS) {
        const parts = buildFixture(type, lod);
        const capacity = lod === 2 ? counts[type] : Math.min(counts[type], lod === 0 ? 80 : 420);
        const name = `fx-streetlamps-${type}-${LOD_NAMES[lod]}`;
        geometries.push(parts.metal);
        if (parts.lens) geometries.push(parts.lens);
        const metal = instanced(parts.metal, type === "heritage" ? iron : steel, capacity, `${name}-post`, "metal");
        metal.receiveShadow = lod === 0;
        const lens = parts.lens ? instanced(parts.lens, lenses[type], capacity, `${name}-lens`, "emissive") : null;
        if (lens) lens.instanceColor = null;
        sets.push({ type, lod, metal, lens, capacity, triangles: triangleCount(parts.metal) + triangleCount(parts.lens) });
      }
    }
    const poolQuad = poolGeometry();
    const haloQuad = haloGeometry();
    geometries.push(poolQuad, haloQuad);
    pools = instanced(poolQuad, poolLook.material, Math.min(spots.length, 1200), "fx-streetlamps-pools", "emissive");
    halos = instanced(haloQuad, haloLook.material, spots.length, "fx-streetlamps-halos", "emissive");
    pools.renderOrder = 2;
    halos.renderOrder = 3;
    ctx.scene.add(root);
  }
  const setFor = (type: LampType, lod: Lod): FixtureSet => sets[LAMP_TYPES.indexOf(type) * 3 + lod]!;

  // The base lamp mesh stays in the scene as the anchor other systems read. Only its instances change.
  const baseMatrix = baseLamps?.instanceMatrix;
  const baseCount = baseLamps?.count ?? 0;
  const anchorSpots = new Int32Array(Math.min(spots.length, 400));
  const anchors = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, anchorSpots.length) * 16), 16);
  let anchorCount = 0;
  let swapped = false;

  const swapBase = (on: boolean): void => {
    if (!baseLamps || !baseMatrix || spots.length === 0 || on === swapped) return;
    swapped = on;
    if (on) baseLamps.userData.lampCores = false;
    else delete baseLamps.userData.lampCores;
    baseLamps.instanceMatrix = on ? anchors : baseMatrix;
    baseLamps.count = on ? anchorCount : baseCount;
    baseLamps.boundingSphere = null;
    baseLamps.boundingBox = null;
  };

  // The base globes and the dressing stream's lights both stand where ours do. Veiled objects are skipped by every
  // camera, and whatever the dressing toggles write meanwhile takes effect when the veil lifts.
  const veils = new Veils();
  let dressingRoot: THREE.Object3D | null = null;
  const hideDoubles = (): void => {
    veils.hide(baseLamps);
    veils.hide(basePoles);
    if (dressingRoot?.parent !== ctx.scene) dressingRoot = ctx.scene.children.find((child) => child.name === DRESSING_ROOT) ?? null;
    // Dressing swaps these groups for new ones when its scanned props arrive, so look at the current children each frame.
    for (const child of (dressingRoot ?? ctx.scene).children) if (DRESSING_GROUPS.includes(child.name)) veils.hide(child);
    veils.prune();
  };

  const lightState = new WeakMap<THREE.PointLight, { color: number; range: number; written: number; raw: number; home: THREE.Vector3 }>();
  let lightGroup: THREE.Object3D | null = null;
  const takenAnchors = new Set<number>();
  /**
   * The fixture a light belongs to. The atmosphere parks lights it has no lamp for in a ring around the car, and the
   * menu places them before our heads exist, so a light with no fixture moves to the nearest free one.
   */
  const spotFor = (light: THREE.PointLight): LampSpot | null => {
    let best = -1;
    let bestD = LIGHT_REACH;
    for (let i = 0; i < anchorCount; i++) {
      if (takenAnchors.has(i)) continue;
      const spot = spots[anchorSpots[i]!]!;
      const d = Math.hypot(spot.headX - light.position.x, spot.headZ - light.position.z);
      if (d < bestD) [best, bestD] = [i, d];
    }
    if (best < 0) return null;
    takenAnchors.add(best);
    return spots[anchorSpots[best]!]!;
  };
  const liftLights = (): void => {
    takenAnchors.clear();
    if (!lightGroup?.parent) lightGroup = ctx.scene.getObjectByName("local-streetlights") ?? null;
    if (!lightGroup) return;
    for (const child of lightGroup.children) {
      const light = child as THREE.PointLight;
      if (!light.isPointLight) continue;
      let state = lightState.get(light);
      if (!state) {
        state = { color: light.color.getHex(), range: light.distance, written: NaN, raw: 0, home: new THREE.Vector3() };
        lightState.set(light, state);
      }
      const fresh = light.intensity !== state.written;
      if (fresh) {
        state.home.copy(light.position);
        state.raw = light.intensity;
      }
      const spot = spotFor(light);
      if (!spot) {
        light.color.setHex(state.color);
        light.distance = state.range;
        continue;
      }
      light.position.x = spot.headX;
      light.position.z = spot.headZ;
      const tune = POINT_LIGHT[spot.type];
      light.position.y = spot.headY - tune.drop;
      light.color.setHex(LIGHT_COLOR[spot.type]);
      light.distance = tune.range;
      // The atmosphere writes a fresh value each frame. Skip lights still holding ours so gains never stack.
      if (fresh) {
        light.intensity *= tune.gain * spot.scale * spot.scale;
        state.written = light.intensity;
      }
    }
  };
  const restoreLights = (): void => {
    for (const child of lightGroup?.children ?? []) {
      const light = child as THREE.PointLight;
      const state = lightState.get(light);
      if (!state) continue;
      if (light.intensity === state.written) {
        light.position.copy(state.home);
        light.intensity = state.raw;
      }
      light.color.setHex(state.color);
      light.distance = state.range;
      lightState.delete(light);
    }
    lightGroup = null;
  };

  const eye = new THREE.Vector3();
  const look = new THREE.Vector3();
  const lastEye = new THREE.Vector3(Infinity, 0, 0);
  const lastLook = new THREE.Vector3();
  let lastSpread = 0;

  const addRow = (mesh: THREE.InstancedMesh, row: number): void => {
    const to = mesh.count++;
    const target = mesh.instanceMatrix.array as Float32Array;
    for (let k = 0; k < 16; k++) target[to * 16 + k] = matrices[row * 16 + k]!;
    if (!mesh.instanceColor) return;
    const colors = mesh.instanceColor.array as Float32Array;
    for (let k = 0; k < 3; k++) colors[to * 3 + k] = tints[row * 3 + k]!;
  };

  const lightColors = {} as Record<LampType, THREE.Color>;
  for (const type of LAMP_TYPES) lightColors[type] = new THREE.Color(LIGHT_COLOR[type]);

  const addPool = (mesh: THREE.InstancedMesh, spot: LampSpot, row: number): void => {
    const to = mesh.count++;
    const shape = POOL[spot.type];
    const m = mesh.instanceMatrix.array as Float32Array;
    const o = to * 16;
    const s = Math.sin(spot.yaw);
    const c = Math.cos(spot.yaw);
    const along = shape.along * spot.scale;
    const across = shape.across * spot.scale;
    m.fill(0, o, o + 16);
    m[o] = c * along;
    m[o + 2] = -s * along;
    m[o + 5] = 1;
    m[o + 8] = s * across;
    m[o + 10] = c * across;
    m[o + 12] = spot.headX;
    m[o + 13] = POOL_Y;
    m[o + 14] = spot.headZ;
    m[o + 15] = 1;
    // Lamps age at different rates, which breaks up an otherwise even row of pools.
    const power = shape.strength * (0.55 + tints[row * 3]! * 0.45);
    lightColors[spot.type].toArray(mesh.instanceColor!.array as Float32Array, to * 3);
    for (let k = 0; k < 3; k++) (mesh.instanceColor!.array as Float32Array)[to * 3 + k]! *= power;
  };

  const addHalo = (mesh: THREE.InstancedMesh, spot: LampSpot): void => {
    const to = mesh.count++;
    const shape = HALO[spot.type];
    const m = mesh.instanceMatrix.array as Float32Array;
    const o = to * 16;
    m.fill(0, o, o + 16);
    m[o] = shape.radius;
    m[o + 5] = shape.cutoff;
    m[o + 10] = 1;
    m[o + 12] = spot.headX;
    m[o + 13] = spot.headY;
    m[o + 14] = spot.headZ;
    m[o + 15] = 1;
    lightColors[spot.type].toArray(mesh.instanceColor!.array as Float32Array, to * 3);
    for (let k = 0; k < 3; k++) (mesh.instanceColor!.array as Float32Array)[to * 3 + k]! *= shape.strength;
  };

  const showGlow = (): void => {
    const lit = toggles.fixtures && toggles.glow && glow > 0;
    if (pools) pools.visible = lit && pools.count > 0;
    if (halos) halos.visible = lit && halos.count > 0;
  };

  /** Sorts the fixtures around the camera into levels of detail. Runs only when the camera has moved or turned enough. */
  const refill = (spread: number): void => {
    if (!pools || !halos) return;
    refills += 1;
    lastEye.copy(eye);
    lastLook.copy(look);
    lastSpread = spread;
    const preset = PRESETS[quality];
    for (const set of sets) {
      set.metal.count = 0;
      if (set.lens) set.lens.count = 0;
    }
    pools.count = 0;
    halos.count = 0;
    anchorCount = 0;
    visibleChunks = 0;
    const flat = Math.hypot(look.x, look.z);
    // Looking steeply down there is no useful heading, so keep every direction.
    const cosCone = flat < 0.5 ? -1 : Math.cos(Math.min(Math.PI, spread / 2 + VIEW_MARGIN));
    const lx = look.x / (flat || 1);
    const lz = look.z / (flat || 1);
    const range = Math.max(preset.far, preset.pools, preset.halos);
    const inCone = (dx: number, dz: number, d: number, slack: number): boolean => {
      const ahead = dx * lx + dz * lz;
      return d < KEEP_NEAR + slack || ahead + slack > d * cosCone;
    };
    for (const chunk of chunks) {
      const cdx = chunk.x - eye.x;
      const cdz = chunk.z - eye.z;
      const cd = Math.hypot(cdx, cdz);
      const nearChunk = cd < ANCHOR_RANGE + chunk.radius;
      const seen = cd < range + chunk.radius && inCone(cdx, cdz, cd, chunk.radius * 1.5);
      if (!nearChunk && !seen) continue;
      if (seen) visibleChunks += 1;
      for (const row of chunk.items) {
        const spot = spots[row]!;
        const dx = spot.headX - eye.x;
        const dz = spot.headZ - eye.z;
        const d = Math.hypot(dx, dz);
        if (d < ANCHOR_RANGE && anchorCount < anchorSpots.length) {
          const o = anchorCount * 16;
          const a = anchors.array as Float32Array;
          a.fill(0, o, o + 16);
          a[o] = a[o + 5] = a[o + 10] = a[o + 15] = 1;
          a[o + 12] = spot.headX;
          a[o + 13] = spot.headY - 0.06;
          a[o + 14] = spot.headZ;
          anchorSpots[anchorCount++] = row;
        }
        if (!inCone(dx, dz, d, 0)) continue;
        if (d < preset.far) {
          let lod: Lod = d < preset.high ? 0 : d < preset.medium ? 1 : 2;
          while (lod < 2 && setFor(spot.type, lod).metal.count >= setFor(spot.type, lod).capacity) lod = (lod + 1) as Lod;
          const set = setFor(spot.type, lod);
          addRow(set.metal, row);
          if (set.lens) addRow(set.lens, row);
        }
        if (d < preset.pools && pools.count < pools.instanceMatrix.count) addPool(pools, spot, row);
        if (d < preset.halos) addHalo(halos, spot);
      }
    }
    for (const set of sets) {
      for (const mesh of [set.metal, set.lens]) {
        if (!mesh) continue;
        mesh.visible = mesh.count > 0;
        if (mesh.count === 0) continue;
        fitSphere(mesh, 11);
        upload(mesh.instanceMatrix, mesh.count);
        if (mesh.instanceColor) upload(mesh.instanceColor, mesh.count);
      }
      set.metal.castShadow = set.lod === 0 && preset.shadows;
      set.metal.userData.distant = !set.metal.castShadow;
    }
    for (const mesh of [pools, halos]) {
      fitSphere(mesh, mesh === pools ? 18 : 14);
      upload(mesh.instanceMatrix, mesh.count);
      upload(mesh.instanceColor!, mesh.count);
    }
    anchors.needsUpdate = true;
    if (swapped && baseLamps) baseLamps.count = anchorCount;
    poolReach.value = preset.pools;
    showGlow();
  };

  const aim = (): number => {
    const camera = ctx.camera;
    eye.copy(camera.position);
    look.set(0, 0, -1).applyQuaternion(camera.quaternion);
    return 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.max(1, camera.aspect));
  };

  const applyToggles = (): void => {
    const on = toggles.fixtures && spots.length > 0 && !disposed;
    root.visible = on;
    swapBase(on);
    if (on) {
      hideDoubles();
      refill(aim());
    } else {
      veils.lift();
      restoreLights();
    }
  };

  const drawn = (mesh: THREE.InstancedMesh | null): boolean => Boolean(mesh && root.visible && mesh.visible && mesh.count > 0);

  const module: StreetlampsModule = {
    id: "streetlamps",
    features: FEATURES,
    setEnabled(featureId, on) {
      if (disposed || (featureId !== "fixtures" && featureId !== "glow")) return;
      if (toggles[featureId] === on) return;
      toggles[featureId] = on;
      saveToggles(toggles);
      if (featureId === "fixtures") applyToggles();
      else showGlow();
      panel.sync();
    },
    setQuality(next) {
      if (disposed || !PRESETS[next]) return;
      quality = next;
      if (toggles.fixtures) refill(aim());
    },
    update(_dt, state: FxState) {
      if (disposed || spots.length === 0 || !toggles.fixtures || !baseLamps) return;
      hideDoubles();
      const spread = aim();
      const moved = eye.distanceToSquared(lastEye);
      if (!(moved < REFILL_DISTANCE * REFILL_DISTANCE) || look.dot(lastLook) < REFILL_COS || Math.abs(spread - lastSpread) > 0.06) refill(spread);

      // After a circuit change the atmosphere can end up writing to a copy of the lamp material that the materials
      // module then resets, so the level it asked for is a better source than the mesh.
      const street = Number.isFinite(state.streetGlow) ? state.streetGlow! : streetGlow(baseLamps);
      // The base keeps a faint 0.08 by day. Real fixtures are off then.
      glow = Math.max(0, Math.min(1, (street - 0.12) / 0.7));
      const wet = state.weather === "dry" ? 0 : 1;
      for (const type of LAMP_TYPES) lenses[type].emissiveIntensity = glow * LENS_GAIN[type];
      poolLook.strength.value = glow * PRESETS[quality].poolGain;
      haloLook.strength.value = glow * (1 + wet * 0.35);
      haloLook.size.value = 1 + wet * 0.5;
      showGlow();
      liftLights();
    },
    resize() {
      // Everything here is in world units. The next update picks up a new camera aspect by itself.
    },
    dispose() {
      if (disposed) return;
      swapBase(false);
      veils.lift();
      restoreLights();
      panel.dispose();
      disposed = true;
      root.removeFromParent();
      for (const set of sets) {
        set.metal.dispose();
        set.lens?.dispose();
      }
      pools?.dispose();
      halos?.dispose();
      root.clear();
      root.visible = false;
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      expose(null, module);
    },
    stats() {
      const instances = { high: 0, medium: 0, low: 0 };
      let drawCalls = 0;
      let shadowDrawCalls = 0;
      let triangles = 0;
      for (const set of sets) {
        if (!drawn(set.metal)) continue;
        instances[LOD_NAMES[set.lod]] += set.metal.count;
        drawCalls += set.lens ? 2 : 1;
        if (set.metal.castShadow) shadowDrawCalls += 1;
        triangles += set.triangles * set.metal.count;
      }
      const poolCount = drawn(pools) ? pools!.count : 0;
      const haloCount = drawn(halos) ? halos!.count : 0;
      drawCalls += (poolCount > 0 ? 1 : 0) + (haloCount > 0 ? 1 : 0);
      triangles += (poolCount + haloCount) * 2;
      return {
        enabled: toggles.fixtures && spots.length > 0 && !disposed,
        glowEnabled: toggles.glow,
        quality,
        total: spots.length,
        counts: { ...counts },
        chunks: chunks.length,
        visibleChunks: root.visible ? visibleChunks : 0,
        instances,
        pools: poolCount,
        halos: haloCount,
        anchors: swapped ? anchorCount : 0,
        drawCalls,
        shadowDrawCalls,
        triangles,
        glow,
        refills,
        geometries: disposed ? 0 : geometries.length,
        materials: disposed ? 0 : materials.length,
      };
    },
    toggles: () => ({ ...toggles }),
    nearest(count = 8, x = ctx.camera.position.x, z = ctx.camera.position.z) {
      return spots
        .map((spot) => ({ spot, distance: Math.hypot(spot.headX - x, spot.headZ - z) }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, count)
        .map(({ spot, distance }) => ({
          x: spot.x,
          z: spot.z,
          headX: spot.headX,
          headY: spot.headY,
          headZ: spot.headZ,
          yaw: spot.yaw,
          type: spot.type,
          street: spot.street,
          distance,
        }));
    },
  };

  applyToggles();
  const panel = mountPanel("fx-streetlamps-panel", "Street lights", "right:212px;top:330px", FEATURES, () => ({ ...module.toggles() }), module.setEnabled);
  expose(
    {
      module,
      features: FEATURES,
      setEnabled: module.setEnabled,
      setQuality: module.setQuality,
      stats: module.stats,
      toggles: module.toggles,
      nearest: module.nearest,
    },
    module,
  );
  return module;
}
