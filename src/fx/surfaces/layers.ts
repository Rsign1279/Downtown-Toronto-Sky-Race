/**
 * Layered materials: snow on curbs and ledges, wet porous darkening,
 * rust streaks, and paint scratches. Applied with overlays and cloned
 * car materials so src/fx/materials stays untouched.
 */

import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { dirtMask, puddleMask, snowMask } from "./masks";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_SNOW, MASK_GLSL_PUDDLE, MASK_GLSL_WET } from "./masks";
import { clamp01, fbm, smoothstep } from "./noise";
import { createOverlayGeometry } from "./overlayGeom";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";

export const LAYER_BUDGETS = {
  low: { layers: 3, maskSize: 256 },
  medium: { layers: 5, maskSize: 512 },
  high: { layers: 7, maskSize: 1024 },
} as const;

export function snowSettle(upNormal: number, shelter: number, snowCover: number): number {
  const upward = smoothstep(0.25, 0.85, upNormal);
  return clamp01(upward * (0.55 + shelter * 0.45) * snowCover);
}

export function wetDarken(surface: string, wetness: number): number {
  const porous = surface === "concrete" || surface === "brick" || surface === "stone" || surface === "asphalt" || surface === "gravel";
  if (!porous) return 1;
  return 1 - clamp01(wetness) * 0.22;
}

export function glassWetChange(wetness: number): number {
  return clamp01(wetness) * 0.03;
}

export function scratchDensity(panelHeight: number): number {
  return clamp01(1.15 - panelHeight * 0.7);
}

export function layerBlend(base: number, layer: number, mask: number): number {
  return base * (1 - mask) + layer * mask;
}

interface SavedMaterial {
  mesh: THREE.Mesh;
  material: THREE.Material | THREE.Material[];
}

export interface LayerSystem {
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

function makeScratchTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const line = Math.abs(((x * 3 + y * 11) % 17) - 8) < 1 || Math.abs(((x * 7 - y * 2) % 23) - 11) < 1;
      const v = line ? 210 : 40;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = line ? 180 : 0;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

const LAYER_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

function snowLayerMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -5,
    uniforms: {
      uSnowCover: { value: 0 },
      uOctaves: { value: quality === "high" ? 4 : quality === "medium" ? 3 : 2 },
      uSeed: { value: 0 },
      uEnabled: { value: 1 },
    },
    vertexShader: LAYER_VERTEX,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(quality)}
      ${MASK_GLSL_SNOW}
      uniform float uSnowCover;
      uniform float uOctaves;
      uniform float uSeed;
      uniform float uEnabled;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uEnabled < 0.5 || uSnowCover <= 0.05) discard;
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        // Curb tops sit near y 0.14. The driven road stays thinner so tire
        // paths keep the darker asphalt showing through the snow.
        float curbTop = smoothstep(0.08, 0.13, vWorldPos.y);
        float road = 1.0 - smoothstep(0.02, 0.05, abs(vWorldPos.y - 0.035));
        float settle = smoothstep(0.22, 0.88, upFacing) * mix(0.42, 1.0, curbTop);
        float mask = surfSnowMask(vWorldPos, uSnowCover, int(uOctaves), uSeed) * settle;
        mask *= mix(1.0, 0.38, road);
        float breakup = surfFbmSeeded(vWorldPos.xz * 0.16, 3, uSeed + 41.0);
        mask *= mix(smoothstep(0.30, 0.68, breakup), 1.0, curbTop);
        if (mask < 0.05) discard;
        float grain = surfFbmSeeded(vWorldPos.xz * 0.4, 2, uSeed + 17.0);
        vec3 color = mix(vec3(0.74, 0.78, 0.84), vec3(0.90, 0.92, 0.95), grain);
        float alpha = mask * mix(0.12, 0.58, curbTop);
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
}

function wetLayerMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Multiply so rain darkens the lit road after reflections, while puddle
    // centres stay lighter and keep their highlights.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -3,
    uniforms: {
      uWetness: { value: 0 },
      uOctaves: { value: quality === "high" ? 4 : quality === "medium" ? 3 : 2 },
      uSeed: { value: 0 },
      uEnabled: { value: 1 },
    },
    vertexShader: LAYER_VERTEX,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(quality)}
      ${MASK_GLSL_PUDDLE}
      ${MASK_GLSL_WET}
      uniform float uWetness;
      uniform float uOctaves;
      uniform float uSeed;
      uniform float uEnabled;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uEnabled < 0.5 || uWetness <= 0.05) discard;
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.25) discard;
        float wet = surfWetPatchMask(vWorldPos.xz, uWetness, int(uOctaves), uSeed);
        float puddle = surfPuddleMask(vWorldPos.xz, uWetness, int(uOctaves), uSeed);
        // Rain covers the porous road. Damp asphalt darkens hard enough to sit
        // below the dry road, while puddle centres stay open for highlights.
        float damp = clamp(0.86 + wet * 0.14, 0.0, 1.0);
        if (uWetness < 0.08) discard;
        float wetAmount = smoothstep(0.08, 0.28, uWetness) * damp;
        float factor = mix(0.42, 0.74, smoothstep(0.28, 0.7, puddle));
        factor = mix(1.0, factor, wetAmount);
        gl_FragColor = vec4(vec3(factor), 1.0);
      }
    `,
  });
}

export function createLayerSystem(ctx: SurfacesContext): LayerSystem {
  let quality = ctx.quality;
  let enabled = true;
  const saved: SavedMaterial[] = [];
  const group = new THREE.Group();
  group.name = "surfaces-layers";
  ctx.scene.add(group);

  const roadGeometry = createOverlayGeometry(ctx, THREE);
  let snowMat = snowLayerMaterial(quality);
  let wetMat = wetLayerMaterial(quality);
  const snowMesh = new THREE.Mesh(roadGeometry, snowMat);
  const wetMesh = new THREE.Mesh(roadGeometry, wetMat);
  snowMesh.position.y = 0.035;
  wetMesh.position.y = 0.018;
  snowMesh.renderOrder = 104;
  wetMesh.renderOrder = 106;
  snowMesh.name = "surfaces-layer-snow";
  wetMesh.name = "surfaces-layer-wet";
  group.add(snowMesh, wetMesh);

  const rustMat = new THREE.MeshBasicMaterial({
    color: 0x6b3a22,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const tramRoads = CITY.roads.filter((road) => road.tram && road.pts.length >= 4).slice(0, LAYER_BUDGETS[quality].layers * 4);
  const rustMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.1, 2.8), rustMat, Math.max(1, tramRoads.length));
  rustMesh.name = "surfaces-layer-rust";
  rustMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  tramRoads.forEach((road, index) => {
    dummy.position.set(road.pts[0]!, 1.35, road.pts[1]!);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    rustMesh.setMatrixAt(index, dummy.matrix);
  });
  rustMesh.count = tramRoads.length;
  rustMesh.instanceMatrix.needsUpdate = true;
  group.add(rustMesh);

  const scratchMap = makeScratchTexture();

  const applyCarLayers = (): void => {
    ctx.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const surface = String(mesh.userData.surface ?? "");
      const kind = String(mesh.userData.kind ?? "");
      let car = kind === "car";
      mesh.traverseAncestors((parent) => {
        if (parent.userData.kind === "car") car = true;
      });
      if (!car) return;
      if (surface !== "carpaint" && surface !== "carbon") return;
      if (!enabled) return;
      if (mesh.userData.surfacesLayerClone) return;
      const current = mesh.material;
      saved.push({ mesh, material: current });
      const clone = Array.isArray(current)
        ? current.map((item) => item.clone())
        : current.clone();
      const mats = Array.isArray(clone) ? clone : [clone];
      const height = mesh.getWorldPosition(new THREE.Vector3()).y;
      const density = scratchDensity(height);
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        if (!std.isMeshStandardMaterial) continue;
        std.roughness = Math.min(1, (std.roughness ?? 0.4) + 0.03 * density);
        if (std.color) std.color.offsetHSL(0, -0.015, -0.01 * density);
        if (!std.roughnessMap) std.roughnessMap = scratchMap;
        std.needsUpdate = true;
      }
      mesh.material = clone;
      mesh.userData.surfacesLayerClone = true;
    });
  };

  const restoreCars = (): void => {
    for (const item of saved) {
      item.mesh.material = item.material;
      delete item.mesh.userData.surfacesLayerClone;
    }
    saved.length = 0;
  };

  return {
    setEnabled(on: boolean) {
      enabled = on;
      group.visible = on;
      snowMat.uniforms.uEnabled!.value = on ? 1 : 0;
      wetMat.uniforms.uEnabled!.value = on ? 1 : 0;
      if (!on) restoreCars();
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      const nextSnow = snowLayerMaterial(q);
      const nextWet = wetLayerMaterial(q);
      snowMat.dispose();
      wetMat.dispose();
      snowMat = nextSnow;
      wetMat = nextWet;
      snowMesh.material = snowMat;
      wetMesh.material = wetMat;
    },

    update(_dt: number, state: SurfacesFrameState) {
      snowMat.uniforms.uSnowCover!.value = state.snowCover;
      wetMat.uniforms.uWetness!.value = state.wetness;
      snowMesh.visible = enabled && state.snowCover > 0.05 && !state.inMenu;
      wetMesh.visible = enabled && state.weather === "rain" && !state.inMenu;
      rustMesh.visible = enabled && !state.inMenu;
      rustMat.opacity = 0.12 + state.wetness * 0.1;
      if (enabled) applyCarLayers();
      group.visible = enabled;
    },

    dispose() {
      restoreCars();
      ctx.scene.remove(group);
      roadGeometry.dispose();
      snowMat.dispose();
      wetMat.dispose();
      rustMat.dispose();
      rustMesh.geometry.dispose();
      scratchMap.dispose();
    },

    stats() {
      return {
        enabled,
        quality,
        layers: LAYER_BUDGETS[quality].layers,
        maskSize: LAYER_BUDGETS[quality].maskSize,
        rustStrips: rustMesh.count,
        carClones: saved.length,
        sampleSnow: snowMask(0, 0.1, 0, 0.62),
        samplePuddle: puddleMask(0, 0, 0.5),
        sampleDirt: dirtMask(0, 0),
        sampleFbm: fbm(1.2, 3.4),
      };
    },
  };
}
