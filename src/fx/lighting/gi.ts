import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { CITY_BOUNDS } from "../../world/cityWorld";
import { activeSunLight } from "../postfx/volumetrics";
import { cityRelief, measureBounce, type Bounce, type BounceLight } from "./bounce";
import { lightingBudget } from "./budgets";
import { ENV_GREY, skyLookFor, type SkyLook } from "./look";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

const GRID = 96;

interface Heightfield {
  heights: Float32Array;
  colors: Float32Array;
}

let field: Heightfield | null = null;

function pointInRing(x: number, z: number, pts: number[]): boolean {
  let inside = false;
  const n = Math.floor(pts.length / 2);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2] ?? 0;
    const zi = pts[i * 2 + 1] ?? 0;
    const xj = pts[j * 2] ?? 0;
    const zj = pts[j * 2 + 1] ?? 0;
    const denom = zj - zi || 1e-12;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / denom + xi) inside = !inside;
  }
  return inside;
}

function facadeColor(kind: string, height: number): [number, number, number] {
  if (height >= 68 || kind === "office" || kind === "hotel") return [0.42, 0.55, 0.64];
  if (kind === "apartments" || kind === "residential" || kind === "house") return [0.55, 0.32, 0.26];
  return [0.62, 0.6, 0.55];
}

export function getHeightfield(): Heightfield {
  if (field) return field;
  const heights = new Float32Array(GRID * GRID);
  const colors = new Float32Array(GRID * GRID * 3);
  const spanX = CITY_BOUNDS.maxX - CITY_BOUNDS.minX;
  const spanZ = CITY_BOUNDS.maxZ - CITY_BOUNDS.minZ;
  for (const building of CITY.buildings) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < building.pts.length; i += 2) {
      minX = Math.min(minX, building.pts[i] ?? 0);
      maxX = Math.max(maxX, building.pts[i] ?? 0);
      minZ = Math.min(minZ, building.pts[i + 1] ?? 0);
      maxZ = Math.max(maxZ, building.pts[i + 1] ?? 0);
    }
    const [cr, cg, cb] = facadeColor(building.kind, building.height);
    const x0 = Math.max(0, Math.floor(((minX - CITY_BOUNDS.minX) / spanX) * (GRID - 1)));
    const x1 = Math.min(GRID - 1, Math.ceil(((maxX - CITY_BOUNDS.minX) / spanX) * (GRID - 1)));
    const z0 = Math.max(0, Math.floor(((minZ - CITY_BOUNDS.minZ) / spanZ) * (GRID - 1)));
    const z1 = Math.min(GRID - 1, Math.ceil(((maxZ - CITY_BOUNDS.minZ) / spanZ) * (GRID - 1)));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const wx = CITY_BOUNDS.minX + (x / (GRID - 1)) * spanX;
        const wz = CITY_BOUNDS.minZ + (z / (GRID - 1)) * spanZ;
        if (!pointInRing(wx, wz, building.pts)) continue;
        const idx = z * GRID + x;
        if (building.height > (heights[idx] ?? 0)) {
          heights[idx] = building.height;
          colors[idx * 3] = cr;
          colors[idx * 3 + 1] = cg;
          colors[idx * 3 + 2] = cb;
        }
      }
    }
  }
  for (const pts of CITY.gardiner) {
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i] ?? 0;
      const az = pts[i + 1] ?? 0;
      const bx = pts[i + 2] ?? 0;
      const bz = pts[i + 3] ?? 0;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 8));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const wx = ax + (bx - ax) * t;
        const wz = az + (bz - az) * t;
        const x = Math.round(((wx - CITY_BOUNDS.minX) / spanX) * (GRID - 1));
        const z = Math.round(((wz - CITY_BOUNDS.minZ) / spanZ) * (GRID - 1));
        for (let oz = -1; oz <= 1; oz++) {
          for (let ox = -1; ox <= 1; ox++) {
            const ix = x + ox;
            const iz = z + oz;
            if (ix < 0 || iz < 0 || ix >= GRID || iz >= GRID) continue;
            const idx = iz * GRID + ix;
            if ((heights[idx] ?? 0) < 8.2) {
              heights[idx] = 8.2;
              colors[idx * 3] = 0.45;
              colors[idx * 3 + 1] = 0.46;
              colors[idx * 3 + 2] = 0.48;
            }
          }
        }
      }
    }
  }
  field = { heights, colors };
  return field;
}

function sampleHeight(x: number, z: number): number {
  const data = getHeightfield();
  const spanX = CITY_BOUNDS.maxX - CITY_BOUNDS.minX;
  const spanZ = CITY_BOUNDS.maxZ - CITY_BOUNDS.minZ;
  const u = THREE.MathUtils.clamp((x - CITY_BOUNDS.minX) / spanX, 0, 1) * (GRID - 1);
  const v = THREE.MathUtils.clamp((z - CITY_BOUNDS.minZ) / spanZ, 0, 1) * (GRID - 1);
  const x0 = Math.floor(u);
  const z0 = Math.floor(v);
  return data.heights[z0 * GRID + x0] ?? 0;
}

export function skyVisibilityAt(x: number, y: number, z: number): number {
  let blocked = 0;
  const rays = 12;
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2;
    let hit = false;
    for (let step = 1; step <= 8; step++) {
      const dist = step * 7;
      const h = sampleHeight(x + Math.cos(angle) * dist, z + Math.sin(angle) * dist);
      if (h > y + 1.5) {
        hit = true;
        break;
      }
    }
    if (hit) blocked += 1;
  }
  const overhead = sampleHeight(x, z) > y + 0.8 ? 0.35 : 1;
  return THREE.MathUtils.clamp((1 - blocked / rays) * overhead, 0.08, 1);
}

export function bounceAt(x: number, z: number): { r: number; g: number; b: number } {
  const data = getHeightfield();
  const spanX = CITY_BOUNDS.maxX - CITY_BOUNDS.minX;
  const spanZ = CITY_BOUNDS.maxZ - CITY_BOUNDS.minZ;
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const sx = x + Math.cos(angle) * 14;
    const sz = z + Math.sin(angle) * 14;
    const u = Math.round(THREE.MathUtils.clamp((sx - CITY_BOUNDS.minX) / spanX, 0, 1) * (GRID - 1));
    const v = Math.round(THREE.MathUtils.clamp((sz - CITY_BOUNDS.minZ) / spanZ, 0, 1) * (GRID - 1));
    const idx = v * GRID + u;
    const weight = (data.heights[idx] ?? 0) > 4 ? 1 : 0.15;
    r += (data.colors[idx * 3] ?? 0.5) * weight;
    g += (data.colors[idx * 3 + 1] ?? 0.5) * weight;
    b += (data.colors[idx * 3 + 2] ?? 0.5) * weight;
    w += weight;
  }
  return { r: r / w, g: g / w, b: b / w };
}

// Averaged over walls facing every way, a sun ray meets a vertical wall at 1/pi of its horizontal part.
const WALL_AVERAGE = 1 / Math.PI;

/** Light arriving on an average facade. Its colour times this is what the street gets back. */
export function facadeLight(sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight): { r: number; g: number; b: number } {
  const light = activeSunLight(sun);
  const toSun = light.position.clone().sub(light.target.position).normalize();
  const direct = light.intensity * Math.hypot(toSun.x, toSun.z) * WALL_AVERAGE;
  const channel = (key: "r" | "g" | "b"): number =>
    light.color[key] * direct + (hemi.color[key] + hemi.groundColor[key]) * 0.5 * hemi.intensity;
  return { r: channel("r"), g: channel("g"), b: channel("b") };
}

export function evaluateCornellBleed(): {
  redFloorR: number;
  redFloorG: number;
  greenFloorR: number;
  greenFloorG: number;
} {
  const red = { r: 0.82, g: 0.12, b: 0.1 };
  const green = { r: 0.12, g: 0.78, b: 0.16 };
  const white = { r: 0.86, g: 0.86, b: 0.84 };
  const mix = (wall: typeof red, t: number) => ({
    r: white.r * (1 - t) + wall.r * t,
    g: white.g * (1 - t) + wall.g * t,
  });
  const nearRed = mix(red, 0.38);
  const nearGreen = mix(green, 0.38);
  return {
    redFloorR: nearRed.r,
    redFloorG: nearRed.g,
    greenFloorR: nearGreen.r,
    greenFloorG: nearGreen.g,
  };
}

export function enclosedDarkerThanOpen(): { enclosed: number; open: number } {
  const gardiner = CITY.gardiner[0];
  const gx = gardiner ? ((gardiner[0] ?? 0) + (gardiner[2] ?? 0)) * 0.5 : -660;
  const gz = gardiner ? ((gardiner[1] ?? 0) + (gardiner[3] ?? 0)) * 0.5 : -660;
  return {
    enclosed: skyVisibilityAt(gx, 1.2, gz),
    open: skyVisibilityAt(-262, 1.2, 817),
  };
}

/** Probes sit on fixed spots in the world, so the light never slides along with the car. */
const LATTICE = 4;
const SPACING = 12;

// Shared by every runtime, because cached landmark materials outlive a scene rebuild.
const giUniforms = {
  giEnabled: { value: 1 },
  /** Light from walls onto level ground, one entry per probe. The fourth number is the open share of the sky, or -1 indoors. */
  giGround: { value: Array.from({ length: LATTICE * LATTICE }, () => new THREE.Vector4(0, 0, 0, 1)) },
  giOrigin: { value: new THREE.Vector2() },
  giCenter: { value: new THREE.Vector3() },
  giEast: { value: new THREE.Vector3() },
  giWest: { value: new THREE.Vector3() },
  giNorth: { value: new THREE.Vector3() },
  giSouth: { value: new THREE.Vector3() },
  giUp: { value: new THREE.Vector4(0, 0, 0, 1) },
  giFloor: { value: new THREE.Vector3() },
  giOpenSide: { value: 1 },
  giSkyTint: { value: new THREE.Vector3(1, 1, 1) },
};

// The fill from the sky is about half again as strong here as outside, so that shade stays readable.
// Light from the walls is raised by the same share, which keeps the balance between the two natural.
export const WALL_GAIN = 1.5;

const GI_PARS = `
varying vec3 vLightingWorldPos;
uniform float giEnabled;
uniform vec4 giGround[${LATTICE * LATTICE}];
uniform vec2 giOrigin;
uniform vec3 giCenter;
uniform vec3 giEast;
uniform vec3 giWest;
uniform vec3 giNorth;
uniform vec3 giSouth;
uniform vec4 giUp;
uniform vec3 giFloor;
uniform float giOpenSide;
uniform vec3 giSkyTint;
vec4 giGroundAt(vec2 spot) {
  vec2 at = clamp((spot - giOrigin) / ${SPACING.toFixed(1)}, vec2(0.0), vec2(${(LATTICE - 1).toFixed(1)} - 0.001));
  ivec2 cell = ivec2(at);
  vec2 part = fract(at);
  vec4 sum = vec4(0.0);
  float weight = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 corner = ivec2(i & 1, i >> 1);
    vec4 probe = giGround[(cell.y + corner.y) * ${LATTICE} + cell.x + corner.x];
    vec2 near = mix(1.0 - part, part, vec2(corner));
    // Probes inside a building know nothing about the street.
    float share = near.x * near.y * step(0.0, probe.w);
    sum += probe * share;
    weight += share;
  }
  return weight > 0.02 ? sum / weight : giUp;
}`;

const GI_APPLY = `#include <lights_fragment_end>
        if (giEnabled > 0.5) {
          vec3 giNormal = inverseTransformDirection(normal, viewMatrix);
          vec3 giShare = giNormal * giNormal;
          float giHeight = max(vLightingWorldPos.y, 0.0);
          // The probes describe the street around the car. High facades and far blocks keep the plain sky light.
          float giReach = (1.0 - smoothstep(30.0, 110.0, giHeight)) * (1.0 - smoothstep(110.0, 320.0, distance(vLightingWorldPos.xz, giCenter.xz)));
          vec4 giFlat = giGroundAt(vLightingWorldPos.xz);
          float giUpper = giNormal.y > 0.0 ? giShare.y : 0.0;
          float giLower = giShare.y - giUpper;
          vec3 giWalls = giUpper * giFlat.rgb
            + giShare.x * (giNormal.x > 0.0 ? giEast : giWest)
            + giShare.z * (giNormal.z > 0.0 ? giNorth : giSouth);
          vec3 giRoad = giFloor * (giLower + 0.5 * (giShare.x + giShare.z)) * exp(-giHeight / 16.0);
          vec3 giBounce = (giWalls + giRoad) * giReach * ${WALL_GAIN.toFixed(2)};
          float giOpen = mix(giOpenSide, giFlat.w, giShare.y);
          reflectedLight.indirectDiffuse *= mix(1.0, mix(0.42, 1.0, giOpen), giReach);
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), giSkyTint, giUpper * giOpen);
          reflectedLight.indirectDiffuse += giBounce * BRDF_Lambert(material.diffuseColor);
        }`;

function patchMaterial(material: THREE.Material): void {
  const mat = material as THREE.MeshStandardMaterial;
  if (!mat.isMeshStandardMaterial && !(material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return;
  if (material.userData.lightingGi) return;
  material.userData.lightingGi = true;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, giUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLightingWorldPos;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 giWorld = vec4(transformed, 1.0);
        #ifdef USE_BATCHING
          giWorld = batchingMatrix * giWorld;
        #endif
        #ifdef USE_INSTANCING
          giWorld = instanceMatrix * giWorld;
        #endif
        vLightingWorldPos = (modelMatrix * giWorld).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GI_PARS}`)
      .replace("#include <lights_fragment_end>", GI_APPLY);
  };
  material.customProgramCacheKey = () => `${previousKey()}|lighting-gi`;
  material.needsUpdate = true;
}

type Triple = [number, number, number];

/** Light a level, open surface gets from the whole sky, matching the sky map and the flat fill together. */
export function skyLight(look: SkyLook): Triple {
  const raw = [0, 1, 2].map((c) => look.middle[c]! * 0.6 + look.horizon[c]! * 0.4);
  const grey = raw[0]! * 0.2126 + raw[1]! * 0.7152 + raw[2]! * 0.0722;
  const fill = new THREE.Color().setHex(look.hemiSky).toArray();
  return raw.map((value, c) =>
    Math.PI * (value * (1 - ENV_GREY) + grey * ENV_GREY) * look.envGain * look.environment + fill[c]! * look.hemi) as Triple;
}

export function createGi(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const uniforms = giUniforms;
  uniforms.giEnabled.value = 1;
  const relief = cityRelief();
  const probes = new Map<string, Bounce | null>();
  const light: BounceLight = { sun: [0, 0, 0], toSun: { x: 0, y: 1, z: 0 }, sky: [0, 0, 0] };
  const ahead = new THREE.Vector3();
  const measuredAt = new THREE.Vector3(Infinity, 0, Infinity);
  const last = new THREE.Vector3(Infinity, 0, Infinity);
  let lightKey = "";
  let corner = "";
  let goal: Bounce | null = null;
  let snap = true;
  let measured = 0;

  const apply = (): void => {
    ctx.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.userData.kind === "water" || mesh.userData.surface === "water") return;
      const material = mesh.material;
      const list = Array.isArray(material) ? material : [material];
      for (const item of list) if (item) patchMaterial(item);
    });
  };

  const readLight = (state: LightingFrameState, sunDirection: THREE.Vector3): void => {
    const look = skyLookFor(state.timeOfDay, state.weather);
    const sun = activeSunLight(ctx.sun);
    light.sun = [sun.color.r * sun.intensity, sun.color.g * sun.intensity, sun.color.b * sun.intensity];
    light.toSun = { x: sunDirection.x, y: sunDirection.y, z: sunDirection.z };
    light.sky = skyLight(look);
    const key = [state.timeOfDay, state.weather, ...light.sun.map((v) => v.toFixed(2))].join("|");
    if (key === lightKey) return;
    lightKey = key;
    probes.clear();
    corner = "";
    measuredAt.set(Infinity, 0, Infinity);
    snap = true;
    // Ground that only sees the sky leans to the colour of that sky. Brightness stays where it was.
    const [r, g, b] = light.sky;
    const grey = r * 0.2126 + g * 0.7152 + b * 0.0722;
    uniforms.giSkyTint.value.set(r / grey, g / grey, b / grey).lerp(new THREE.Vector3(1, 1, 1), 0.55);
  };

  const probeAt = (col: number, row: number): Bounce | null => {
    const key = `${col},${row}`;
    const known = probes.get(key);
    if (known !== undefined) return known;
    const x = col * SPACING;
    const z = row * SPACING;
    measured += 1;
    const probe = relief.height(x, z) > 3 ? null : measureBounce(relief, x, z, light);
    probes.set(key, probe);
    return probe;
  };

  // A few probes a frame are enough at full speed. The window only moves once all of its probes are known.
  const moveLattice = (x: number, z: number): void => {
    const col = Math.round(x / SPACING - (LATTICE - 1) / 2);
    const row = Math.round(z / SPACING - (LATTICE - 1) / 2);
    if (`${col},${row}` === corner) return;
    const budget = snap ? Infinity : 2;
    const start = measured;
    const found: Array<Bounce | null> = [];
    for (let j = 0; j < LATTICE; j++) {
      for (let i = 0; i < LATTICE; i++) {
        if (measured - start >= budget && !probes.has(`${col + i},${row + j}`)) return;
        found.push(probeAt(col + i, row + j));
      }
    }
    corner = `${col},${row}`;
    uniforms.giOrigin.value.set(col * SPACING, row * SPACING);
    found.forEach((probe, i) => {
      if (probe) uniforms.giGround.value[i]!.set(...probe.up, probe.openUp);
      else uniforms.giGround.value[i]!.set(0, 0, 0, -1);
    });
    if (probes.size > 400) probes.clear();
  };

  const ease = (t: number): void => {
    if (!goal) return;
    const blend = (to: THREE.Vector3, from: Triple): void => {
      to.set(to.x + (from[0] - to.x) * t, to.y + (from[1] - to.y) * t, to.z + (from[2] - to.z) * t);
    };
    blend(uniforms.giEast.value, goal.east);
    blend(uniforms.giWest.value, goal.west);
    blend(uniforms.giNorth.value, goal.north);
    blend(uniforms.giSouth.value, goal.south);
    blend(uniforms.giFloor.value, goal.floor);
    uniforms.giUp.value.lerp(new THREE.Vector4(...goal.up, goal.openUp), t);
    uniforms.giOpenSide.value += (goal.openSide - uniforms.giOpenSide.value) * t;
  };

  return {
    setEnabled(on) {
      enabled = on;
      uniforms.giEnabled.value = on ? 1 : 0;
    },
    setQuality(q) {
      quality = q;
    },
    update(dt, state, sunDirection) {
      if (!enabled) return;
      uniforms.giEnabled.value = 1;
      apply();
      readLight(state, sunDirection);
      // The street the player looks at, a little ahead of the camera.
      ctx.camera.getWorldDirection(ahead);
      const flat = Math.hypot(ahead.x, ahead.z) || 1;
      const lead = Math.min(10, 10 * flat);
      const x = ctx.camera.position.x + (ahead.x / flat) * lead;
      const z = ctx.camera.position.z + (ahead.z / flat) * lead;
      if (Math.hypot(x - last.x, z - last.z) > 30) snap = true;
      last.set(x, 0, z);
      uniforms.giCenter.value.set(x, 0, z);
      moveLattice(x, z);
      if (snap || Math.hypot(x - measuredAt.x, z - measuredAt.z) > 4) {
        // Over a roof there is no street to describe, so the last one stays.
        if (relief.height(x, z) <= 3 || !goal) goal = measureBounce(relief, x, z, light);
        measuredAt.set(x, 0, z);
      }
      ease(snap ? 1 : 1 - Math.exp(-Math.max(dt, 0) / 0.45));
      snap = false;
    },
    resize() {},
    dispose() {
      uniforms.giEnabled.value = 0;
      probes.clear();
    },
    stats() {
      const budget = lightingBudget(quality);
      return {
        enabled,
        probes: budget.probeX * budget.probeY * budget.probeZ,
        baked: true,
        skyOcclusion: uniforms.giUp.value.w,
        colorBleed: true,
        streetProbes: LATTICE * LATTICE,
        measured,
        wallRed: uniforms.giUp.value.x,
        wallBlue: uniforms.giUp.value.z,
        floorRed: uniforms.giFloor.value.x,
      };
    },
  };
}
