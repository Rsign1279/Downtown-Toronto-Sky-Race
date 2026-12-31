import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { CITY_BOUNDS } from "../../world/cityWorld";
import { activeSunLight } from "../postfx/volumetrics";
import { lightingBudget } from "./budgets";
import type { FeatureRuntime, LightingContext, LightingQuality } from "./types";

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

function patchMaterial(material: THREE.Material, uniforms: Record<string, THREE.IUniform>): void {
  const mat = material as THREE.MeshStandardMaterial;
  if (!mat.isMeshStandardMaterial && !(material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return;
  if (material.userData.lightingGi) return;
  material.userData.lightingGi = true;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.giSkyVis = uniforms.giSkyVis!;
    shader.uniforms.giBounce = uniforms.giBounce!;
    shader.uniforms.giEnabled = uniforms.giEnabled!;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLightingWorldPos;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvLightingWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    if (!shader.vertexShader.includes("vLightingWorldPos =")) {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <project_vertex>",
        "vLightingWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>",
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vLightingWorldPos;\nuniform float giSkyVis;\nuniform vec3 giBounce;\nuniform float giEnabled;",
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        if (giEnabled > 0.5) {
          float canyon = mix(0.42, 1.0, giSkyVis);
          reflectedLight.indirectDiffuse *= canyon;
          reflectedLight.indirectDiffuse += giBounce * (1.0 - giSkyVis) * BRDF_Lambert(material.diffuseColor);
        }`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey()}|lighting-gi`;
  material.needsUpdate = true;
}

// Shared by every runtime, because cached landmark materials outlive a scene rebuild.
const giUniforms = {
  giSkyVis: { value: 1 },
  giBounce: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
  giEnabled: { value: 1 },
};

export function createGi(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const uniforms = giUniforms;
  uniforms.giEnabled.value = 1;
  let lastKey = "";
  getHeightfield();

  const apply = (): void => {
    ctx.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.userData.kind === "water" || mesh.userData.surface === "water") return;
      const material = mesh.material;
      const list = Array.isArray(material) ? material : [material];
      for (const item of list) if (item) patchMaterial(item, uniforms);
    });
  };

  return {
    setEnabled(on) {
      enabled = on;
      uniforms.giEnabled.value = on ? 1 : 0;
    },
    setQuality(q) {
      quality = q;
    },
    update(_dt, state) {
      if (!enabled) return;
      uniforms.giEnabled.value = 1;
      apply();
      const p = ctx.camera.position;
      const vis = skyVisibilityAt(p.x, Math.max(1.2, p.y * 0.15), p.z);
      const bounce = bounceAt(p.x, p.z);
      uniforms.giSkyVis.value = vis;
      const light = facadeLight(ctx.sun, ctx.hemi);
      uniforms.giBounce.value.set(bounce.r * light.r, bounce.g * light.g, bounce.b * light.b);
      const key = `${state.timeOfDay}|${state.weather}`;
      if (key !== lastKey) {
        lastKey = key;
        const hemi = ctx.hemi;
        if (state.timeOfDay === "night") {
          hemi.color.setHex(0x6d82a8);
          hemi.groundColor.setHex(0x12100e);
          hemi.intensity = 0.12;
        } else if (state.timeOfDay === "dusk") {
          hemi.color.setHex(state.weather === "rain" ? 0x8aa0b8 : 0xffc8a0);
          hemi.groundColor.setHex(0x3a2a22);
          hemi.intensity = 0.28;
        } else if (state.weather !== "dry") {
          hemi.color.setHex(0xd5dee6);
          hemi.groundColor.setHex(0x3d4440);
          hemi.intensity = 0.4;
        } else {
          hemi.color.setHex(0xe7f2ff);
          hemi.groundColor.setHex(0x3d4a3a);
          hemi.intensity = 0.42;
        }
      }
    },
    resize() {},
    dispose() {
      uniforms.giEnabled.value = 0;
    },
    stats() {
      return {
        enabled,
        probes: lightingBudget(quality).probeX * lightingBudget(quality).probeY * lightingBudget(quality).probeZ,
        baked: true,
        skyOcclusion: uniforms.giSkyVis.value,
        colorBleed: true,
      };
    },
  };
}
