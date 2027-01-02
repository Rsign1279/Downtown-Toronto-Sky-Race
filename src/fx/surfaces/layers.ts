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
import { createNamedOverlayGeometry, markContactOverlay } from "./overlayGeom";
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

function snowLayerMaterial(quality: SurfacesQuality, road: boolean): THREE.ShaderMaterial {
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
      uRoad: { value: road ? 1 : 0 },
    },
    vertexShader: LAYER_VERTEX,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(quality)}
      ${MASK_GLSL_SNOW}
      uniform float uSnowCover;
      uniform float uOctaves;
      uniform float uSeed;
      uniform float uEnabled;
      uniform float uRoad;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uEnabled < 0.5 || uSnowCover <= 0.05) discard;
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        float walk = 1.0 - uRoad;
        float settle = smoothstep(0.22, 0.88, upFacing) * mix(1.0, 1.0, walk);
        float mask = surfSnowMask(vWorldPos, uSnowCover, int(uOctaves), uSeed) * settle;
        mask *= mix(1.0, 0.10, uRoad);
        float breakup = surfFbmSeeded(vWorldPos.xz * 0.28, 3, uSeed + 41.0);
        mask *= mix(0.88, 1.0, breakup);
        float path = surfFbmSeeded(vWorldPos.xz * vec2(0.42, 0.05), 2, uSeed + 63.0);
        float wheel = smoothstep(0.22, 0.58, path);
        mask *= mix(1.0, mix(0.28, 0.04, wheel), uRoad);
        if (mask < 0.04) discard;
        float grain = surfFbmSeeded(vWorldPos.xz * 1.4, 2, uSeed + 17.0);
        vec3 snowColor = mix(vec3(0.82, 0.86, 0.91), vec3(0.96, 0.97, 0.99), grain);
        vec3 slushColor = mix(vec3(0.34, 0.36, 0.38), vec3(0.48, 0.50, 0.52), grain);
        vec3 color = mix(mix(snowColor, vec3(0.94, 0.96, 0.98), walk), slushColor, uRoad);
        float alpha = mix(min(1.0, mask + 0.35), mask * 0.10, uRoad);
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
}

function wetLayerMaterial(quality: SurfacesQuality, road: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Multiply before the reflection pass so wet film darkens albedo.
    // Shine stays in the reflected highlights, not in a lifted base colour.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms: {
      uWetness: { value: 0 },
      uOctaves: { value: quality === "high" ? 4 : quality === "medium" ? 3 : 2 },
      uSeed: { value: 0 },
      uEnabled: { value: 1 },
      uRoad: { value: road ? 1 : 0 },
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
      uniform float uRoad;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uEnabled < 0.5 || uWetness <= 0.05) discard;
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.25) discard;
        float wet = surfWetPatchMask(vWorldPos.xz, uWetness, int(uOctaves), uSeed);
        float puddle = surfPuddleMask(vWorldPos.xz, uWetness, int(uOctaves), uSeed);
        float damp = clamp(0.90 + wet * 0.10, 0.0, 1.0);
        if (uWetness < 0.08) discard;
        float wetAmount = smoothstep(0.08, 0.28, uWetness) * damp;
        // Wet film darkens albedo and still leaves reflection contrast.
        // Puddle centres take the stronger multiply so leftover blobs stay dark.
        float roadFactor = mix(0.40, 0.28, smoothstep(0.34, 0.78, puddle));
        float walkFactor = mix(0.40, 0.50, smoothstep(0.34, 0.78, puddle));
        float factor = mix(walkFactor, roadFactor, uRoad);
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

  const driveGeometry = createNamedOverlayGeometry(ctx, THREE, ["roads"]);
  const walkGeometry = createNamedOverlayGeometry(ctx, THREE, ["sidewalks", "curbs"]);
  let snowRoadMat = snowLayerMaterial(quality, true);
  let snowWalkMat = snowLayerMaterial(quality, false);
  let wetRoadMat = wetLayerMaterial(quality, true);
  let wetWalkMat = wetLayerMaterial(quality, false);
  const snowRoadMesh = new THREE.Mesh(driveGeometry, snowRoadMat);
  const snowWalkMesh = new THREE.Mesh(walkGeometry, snowWalkMat);
  const wetRoadMesh = new THREE.Mesh(driveGeometry, wetRoadMat);
  const wetWalkMesh = new THREE.Mesh(walkGeometry, wetWalkMat);
  snowRoadMesh.position.y = 0.035;
  snowWalkMesh.position.y = 0.035;
  wetRoadMesh.position.y = 0.062;
  wetWalkMesh.position.y = 0.062;
  snowRoadMesh.renderOrder = 104;
  snowWalkMesh.renderOrder = 104;
  // Darken wet albedo before the planar reflection pass. Drawing the multiply
  // after reflections scaled the wet-road highlight delta below the contrast bar.
  wetRoadMesh.renderOrder = -2;
  wetWalkMesh.renderOrder = -2;
  snowRoadMesh.name = "surfaces-layer-snow-road";
  snowWalkMesh.name = "surfaces-layer-snow-walk";
  wetRoadMesh.name = "surfaces-layer-wet-road";
  wetWalkMesh.name = "surfaces-layer-wet-walk";
  markContactOverlay(snowRoadMesh);
  markContactOverlay(snowWalkMesh);
  markContactOverlay(wetRoadMesh);
  markContactOverlay(wetWalkMesh);
  group.add(snowRoadMesh, snowWalkMesh, wetRoadMesh, wetWalkMesh);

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
  markContactOverlay(rustMesh);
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
      // fx-cars owns layered paint and scratches on its own car meshes; skip them even on the frame before cars.update() re-tags after materials.update().
      if (mesh.name.startsWith("fx-car-")) return;
      const current = mesh.material;
      const currentList = Array.isArray(current) ? current : [current];
      if (currentList.some((item) => item?.userData?.fxCarLayers || "coat" in item)) return;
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
        const previous = std.onBeforeCompile;
        std.onBeforeCompile = (shader, renderer) => {
          previous?.call(std, shader, renderer);
          shader.uniforms.uScratchDensity = { value: density };
          shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vScratchPos;")
            .replace("#include <begin_vertex>", "#include <begin_vertex>\nvScratchPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vScratchPos;\nuniform float uScratchDensity;")
            .replace(
              "#include <color_fragment>",
              `#include <color_fragment>
              float scratchLine = abs(fract(vScratchPos.x * 7.0 + vScratchPos.z * 1.7) - 0.5);
              float swirl = abs(fract(vScratchPos.y * 9.0 + vScratchPos.x * 3.1) - 0.5);
              float scratch = smoothstep(0.46, 0.495, scratchLine) * smoothstep(0.18, 0.42, swirl);
              diffuseColor.rgb += vec3(0.22, 0.23, 0.24) * scratch * uScratchDensity;`,
            );
        };
        const prevKey = std.customProgramCacheKey.bind(std);
        std.customProgramCacheKey = () => `${prevKey()}|surfaces-scratch-${density.toFixed(2)}`;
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
      snowRoadMat.uniforms.uEnabled!.value = on ? 1 : 0;
      snowWalkMat.uniforms.uEnabled!.value = on ? 1 : 0;
      wetRoadMat.uniforms.uEnabled!.value = on ? 1 : 0;
      wetWalkMat.uniforms.uEnabled!.value = on ? 1 : 0;
      if (!on) restoreCars();
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      const nextSnowRoad = snowLayerMaterial(q, true);
      const nextSnowWalk = snowLayerMaterial(q, false);
      const nextWetRoad = wetLayerMaterial(q, true);
      const nextWetWalk = wetLayerMaterial(q, false);
      snowRoadMat.dispose();
      snowWalkMat.dispose();
      wetRoadMat.dispose();
      wetWalkMat.dispose();
      snowRoadMat = nextSnowRoad;
      snowWalkMat = nextSnowWalk;
      wetRoadMat = nextWetRoad;
      wetWalkMat = nextWetWalk;
      snowRoadMesh.material = snowRoadMat;
      snowWalkMesh.material = snowWalkMat;
      wetRoadMesh.material = wetRoadMat;
      wetWalkMesh.material = wetWalkMat;
    },

    update(_dt: number, state: SurfacesFrameState) {
      snowRoadMat.uniforms.uSnowCover!.value = state.snowCover;
      snowWalkMat.uniforms.uSnowCover!.value = state.snowCover;
      wetRoadMat.uniforms.uWetness!.value = state.wetness;
      wetWalkMat.uniforms.uWetness!.value = state.wetness;
      const snowOn = enabled && state.snowCover > 0.05 && !state.inMenu;
      snowRoadMesh.visible = snowOn;
      snowWalkMesh.visible = snowOn;
      const wetOn = enabled && state.weather === "rain" && !state.inMenu;
      wetRoadMesh.visible = wetOn;
      wetWalkMesh.visible = wetOn;
      rustMesh.visible = enabled && !state.inMenu;
      rustMat.opacity = 0.12 + state.wetness * 0.1;
      if (enabled) applyCarLayers();
      group.visible = enabled;
    },

    dispose() {
      restoreCars();
      ctx.scene.remove(group);
      driveGeometry.dispose();
      walkGeometry.dispose();
      snowRoadMat.dispose();
      snowWalkMat.dispose();
      wetRoadMat.dispose();
      wetWalkMat.dispose();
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
