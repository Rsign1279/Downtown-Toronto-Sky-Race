/**
 * Surface overlays for snow and dirt visualization
 * These overlays show the procedural masks working without editing src/fx/materials
 */

import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_ALL } from "./masks";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";
import { NOISE_BUDGETS } from "./noise";
import { createOverlayGeometry, markContactOverlay } from "./overlayGeom";
import { MASK_SAMPLE_GLSL } from "./maskBake";

interface OverlayUniforms extends Record<string, THREE.IUniform> {
  uWetness: { value: number };
  uSnowCover: { value: number };
  uOctaves: { value: number };
  uSeed: { value: number };
  uTime: { value: number };
  uEnabled: { value: number };
  uMaskMap: { value: THREE.Texture | null };
  uMaskOrigin: { value: THREE.Vector2 };
  uMaskSize: { value: number };
}

function createOverlayUniforms(): OverlayUniforms {
  return {
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uOctaves: { value: 3 },
    uSeed: { value: 0 },
    uTime: { value: 0 },
    uEnabled: { value: 1 },
    uMaskMap: { value: null },
    uMaskOrigin: { value: new THREE.Vector2() },
    uMaskSize: { value: 280 },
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

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Modulate the existing snow: 0.5 leaves the pixel unchanged, so mean luma stays put
    // while darker and lighter patches raise local contrast.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.SrcColorFactor,
    // Slight lift to avoid z-fighting (1-2 cm)
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    uniforms: createOverlayUniforms(),
    vertexShader: OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_ALL}
      ${MASK_SAMPLE_GLSL}
      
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
        
        float snow = surfSnowMask(vWorldPos, uSnowCover, int(uOctaves), uSeed);
        
        snow = smoothstep(0.10, 0.70, snow);
        if (snow < 0.03) discard;
        
        // Centre the multiply on 0.5 so snow keeps the base mean luma.
        // Metre-scale drifts and fine sparkle raise contrast without mid blotches.
        float sidewalk = 1.0 - step(0.058, vWorldPos.y);
        float curbTop = step(0.12, vWorldPos.y);
        float snowFace = max(sidewalk, curbTop);
        float drift = surfFbmSeeded(vWorldPos.xz * 0.20, 3, uSeed + 200.0);
        float swell = surfFbmSeeded(vWorldPos.xz * 0.72, 2, uSeed + 211.0);
        float grain = surfFbmSeeded(vWorldPos.xz * 3.6, 2, uSeed + 223.0);
        float signedNoise = (drift - 0.50) * 0.50 + (swell - 0.50) * 0.34 + (grain - 0.50) * 0.26;
        float sparkle = step(0.958, surfHash3(vec3(vWorldPos.xz * 5.8, uSeed)));
        float modulate = 0.522 + signedNoise * snow * upFacing * mix(0.92, 1.08, snowFace) + sparkle * 0.008;
        gl_FragColor = vec4(vec3(clamp(modulate, 0.38, 0.64)), 1.0);
      }
    `,
  });
}

function createDirtOverlayMaterial(quality: SurfacesQuality): THREE.ShaderMaterial {
  const noiseGlsl = getNoiseGlsl(quality);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Multiply so grime darkens asphalt instead of painting a lighter brown wash.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: createOverlayUniforms(),
    vertexShader: OVERLAY_VERTEX,
    fragmentShader: /* glsl */ `
      ${noiseGlsl}
      ${MASK_GLSL_ALL}
      ${MASK_SAMPLE_GLSL}
      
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
        
        vec4 masks = surfSampleMasks(vWorldPos.xz);
        float dirt = masks.r;
        
        // Snow cover is zero on a dry road, so skip the snow mask there.
        if (uSnowCover > 0.01) dirt *= (1.0 - masks.g);
        
        if (dirt < 0.12) discard;
        
        float variation = surfFbmSeeded(vWorldPos.xz * 0.15, 2, uSeed + 300.0);
        float darken = mix(0.78, 0.90, variation);
        darken = mix(darken, darken * 0.86, uWetness);
        float factor = mix(1.0, darken, dirt * upFacing * 0.55);
        gl_FragColor = vec4(vec3(factor), 1.0);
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
    setMaskBake(texture: THREE.Texture, originX: number, originZ: number, size: number): void;
    dispose(): void;
}

export function createSurfaceOverlays(ctx: SurfacesContext): SurfaceOverlays {
  let quality = ctx.quality;
  const uniforms = createOverlayUniforms();
  uniforms.uOctaves.value = NOISE_BUDGETS[quality].octaves;

  const roadGeometry = createOverlayGeometry(ctx, THREE);

  const snowMaterial = createSnowOverlayMaterial(quality);
  const dirtMaterial = createDirtOverlayMaterial(quality);

  // Share uniforms between materials
  Object.assign(snowMaterial.uniforms, uniforms);
  Object.assign(dirtMaterial.uniforms, uniforms);

  const snowMesh = new THREE.Mesh(roadGeometry, snowMaterial);
  snowMesh.name = "surfaces-snow-overlay";
  // Draw after the snow coat so the multiply breakup stays visible on the finished snow.
  snowMesh.renderOrder = 106;
  snowMesh.position.y = 0.02; // 2cm lift
  markContactOverlay(snowMesh);

  const dirtMesh = new THREE.Mesh(roadGeometry, dirtMaterial);
  dirtMesh.name = "surfaces-dirt-overlay";
  dirtMesh.renderOrder = 99;
  dirtMesh.position.y = 0.01; // 1cm lift
  markContactOverlay(dirtMesh);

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

    setMaskBake(texture: THREE.Texture, originX: number, originZ: number, size: number) {
      uniforms.uMaskMap.value = texture;
      uniforms.uMaskOrigin.value.set(originX, originZ);
      uniforms.uMaskSize.value = size;
    },

    update(dt: number, state: SurfacesFrameState) {
      uniforms.uTime.value += dt;
      uniforms.uWetness.value = state.wetness;
      uniforms.uSnowCover.value = state.snowCover;

      // Only show overlays when relevant
      snowMesh.visible = uniforms.uEnabled.value > 0.5 && state.snowCover > 0.01;
      dirtMesh.visible = uniforms.uEnabled.value > 0.5 && state.snowCover < 0.12;
    },

    dispose() {
      ctx.scene.remove(snowMesh);
      ctx.scene.remove(dirtMesh);
      snowMesh.geometry.dispose();
      (snowMesh.material as THREE.Material).dispose();
      (dirtMesh.material as THREE.Material).dispose();
      // dirtMesh shares the cloned road geometry with snowMesh, so dispose once.
    },
  };
}
