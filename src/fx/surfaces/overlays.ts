/**
 * Surface overlays for snow and dirt visualization
 * These overlays show the procedural masks working without editing src/fx/materials
 */

import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_ALL } from "./masks";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";
import { NOISE_BUDGETS } from "./noise";

const STORAGE_KEY = "toronto-fx-surfaces";

interface OverlayUniforms {
  uWetness: { value: number };
  uSnowCover: { value: number };
  uOctaves: { value: number };
  uSeed: { value: number };
  uTime: { value: number };
  uEnabled: { value: number };
}

function createOverlayUniforms(): OverlayUniforms {
  return {
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uOctaves: { value: 3 },
    uSeed: { value: 0 },
    uTime: { value: 0 },
    uEnabled: { value: 1 },
  };
}

const OVERLAY_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

function createSnowOverlayMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  const noiseGlsl = getNoiseGlsl(quality);
  const octaves = NOISE_BUDGETS[quality].octaves;

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Slight lift to avoid z-fighting (1-2 cm)
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    uniforms: createOverlayUniforms(),
    vertexShader: OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_ALL}
      
      uniform float uWetness;
      uniform float uSnowCover;
      uniform float uOctaves;
      uniform float uSeed;
      uniform float uTime;
      uniform float uEnabled;
      
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      
      void main() {
        if (uEnabled < 0.5 || uSnowCover <= 0.01) discard;
        
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.3) discard;
        
        int octaves = int(uOctaves);
        float snow = surfSnowMask(vWorldPos, uSnowCover, octaves, uSeed);
        
        if (snow < 0.05) discard;
        
        // Snow color with slight variation
        float variation = surfFbmSeeded(vWorldPos.xz * 0.1, 2, uSeed + 200.0);
        vec3 snowColor = mix(
          vec3(0.86, 0.89, 0.93),
          vec3(0.92, 0.94, 0.97),
          variation
        );
        
        // Slight sparkle effect
        float sparkle = step(0.97, surfHash3(vec3(vWorldPos.xz * 2.0, uTime * 0.5)));
        snowColor += sparkle * 0.08;
        
        float alpha = snow * upFacing * 0.85;
        gl_FragColor = vec4(snowColor, alpha);
      }
    `,
  });
}

function createDirtOverlayMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  const noiseGlsl = getNoiseGlsl(quality);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: createOverlayUniforms(),
    vertexShader: OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_ALL}
      
      uniform float uWetness;
      uniform float uSnowCover;
      uniform float uOctaves;
      uniform float uSeed;
      uniform float uEnabled;
      
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      
      void main() {
        if (uEnabled < 0.5) discard;
        
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.3) discard;
        
        int octaves = int(uOctaves);
        float dirt = surfDirtMask(vWorldPos.xz, octaves, uSeed);
        
        // Only show dirt if there's no significant snow
        float snowMask = surfSnowMask(vWorldPos, uSnowCover, octaves, uSeed);
        dirt *= (1.0 - snowMask);
        
        if (dirt < 0.08) discard;
        
        // Dirt color - brownish gray
        float variation = surfFbmSeeded(vWorldPos.xz * 0.15, 2, uSeed + 300.0);
        vec3 dirtColor = mix(
          vec3(0.25, 0.22, 0.18),
          vec3(0.35, 0.30, 0.24),
          variation
        );
        
        // Darker when wet
        dirtColor *= mix(1.0, 0.7, uWetness);
        
        float alpha = dirt * upFacing * 0.4;
        gl_FragColor = vec4(dirtColor, alpha);
      }
    `,
  });
}

export interface SurfaceOverlays {
  snow: THREE.Mesh;
  dirt: THREE.Mesh;
  uniforms: OverlayUniforms;
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  dispose(): void;
}

export function createSurfaceOverlays(ctx: SurfacesContext): SurfaceOverlays {
  let quality = ctx.quality;
  const uniforms = createOverlayUniforms();
  uniforms.uOctaves.value = NOISE_BUDGETS[quality].octaves;

  // Find road geometry to overlay
  let roadGeometry: THREE.BufferGeometry | null = null;
  if (ctx.city) {
    ctx.city.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && !roadGeometry) {
        const surface = mesh.userData.surface || mesh.userData.kind;
        if (surface === "asphalt" || surface === "road" || mesh.name === "roads") {
          roadGeometry = mesh.geometry;
        }
      }
    });
  }

  // Create a large ground plane if no road geometry found
  if (!roadGeometry) {
    roadGeometry = new THREE.PlaneGeometry(2000, 2000);
    roadGeometry.rotateX(-Math.PI / 2);
  }

  const snowMaterial = createSnowOverlayMaterial(quality);
  const dirtMaterial = createDirtOverlayMaterial(quality);

  // Share uniforms between materials
  Object.assign(snowMaterial.uniforms, uniforms);
  Object.assign(dirtMaterial.uniforms, uniforms);

  const snowMesh = new THREE.Mesh(roadGeometry, snowMaterial);
  snowMesh.name = "surfaces-snow-overlay";
  snowMesh.renderOrder = 100;
  snowMesh.position.y = 0.02; // 2cm lift

  const dirtMesh = new THREE.Mesh(roadGeometry, dirtMaterial);
  dirtMesh.name = "surfaces-dirt-overlay";
  dirtMesh.renderOrder = 99;
  dirtMesh.position.y = 0.01; // 1cm lift

  ctx.scene.add(snowMesh);
  ctx.scene.add(dirtMesh);

  return {
    snow: snowMesh,
    dirt: dirtMesh,
    uniforms,

    setEnabled(on: boolean) {
      uniforms.uEnabled.value = on ? 1 : 0;
      snowMesh.visible = on;
      dirtMesh.visible = on;
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      uniforms.uOctaves.value = NOISE_BUDGETS[q].octaves;

      // Rebuild materials with new GLSL
      snowMesh.material = createSnowOverlayMaterial(q);
      Object.assign((snowMesh.material as THREE.ShaderMaterial).uniforms, uniforms);

      dirtMesh.material = createDirtOverlayMaterial(q);
      Object.assign((dirtMesh.material as THREE.ShaderMaterial).uniforms, uniforms);
    },

    update(dt: number, state: SurfacesFrameState) {
      uniforms.uTime.value += dt;
      uniforms.uWetness.value = state.wetness;
      uniforms.uSnowCover.value = state.snowCover;

      // Only show overlays when relevant
      snowMesh.visible = uniforms.uEnabled.value > 0.5 && state.snowCover > 0.01;
      dirtMesh.visible = uniforms.uEnabled.value > 0.5 && state.snowCover < 0.9;
    },

    dispose() {
      ctx.scene.remove(snowMesh);
      ctx.scene.remove(dirtMesh);
      snowMesh.geometry.dispose();
      (snowMesh.material as THREE.Material).dispose();
      (dirtMesh.material as THREE.Material).dispose();
    },
  };
}
