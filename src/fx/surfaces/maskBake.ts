/**
 * Camera-local mask bake. Overlay shaders sample this texture instead of
 * evaluating the full noise stack on every road pixel.
 */

import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_DIRT, MASK_GLSL_ICE, MASK_GLSL_PUDDLE, MASK_GLSL_SNOW, MASK_GLSL_WET } from "./masks";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";

export const MASK_BAKE_SIZE = 256;
export const MASK_BAKE_METERS = 280;
export const HEIGHT_BAKE_SIZE = 768;
export const HEIGHT_BAKE_METERS = 120;

export interface MaskBake {
  texture: THREE.Texture;
  heightTexture: THREE.Texture;
  origin: THREE.Vector2;
  size: number;
  heightOrigin: THREE.Vector2;
  heightSize: number;
  update(cameraX: number, cameraZ: number, state: SurfacesFrameState, quality: SurfacesQuality): void;
  dispose(): void;
}

const BAKE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export function createMaskBake(ctx: SurfacesContext): MaskBake {
  const target = new THREE.WebGLRenderTarget(MASK_BAKE_SIZE, MASK_BAKE_SIZE, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  target.texture.wrapS = THREE.ClampToEdgeWrapping;
  target.texture.wrapT = THREE.ClampToEdgeWrapping;
  target.texture.generateMipmaps = false;

  const uniforms = {
    uOrigin: { value: new THREE.Vector2() },
    uSize: { value: MASK_BAKE_METERS },
    uWetness: { value: 0 },
    uSnowCover: { value: 0 },
    uOctaves: { value: 3 },
    uSeed: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BAKE_VERT,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(ctx.quality)}
      ${MASK_GLSL_SNOW}
      ${MASK_GLSL_DIRT}
      ${MASK_GLSL_PUDDLE}
      ${MASK_GLSL_WET}
      ${MASK_GLSL_ICE}
      uniform vec2 uOrigin;
      uniform float uSize;
      uniform float uWetness;
      uniform float uSnowCover;
      uniform int uOctaves;
      uniform float uSeed;
      varying vec2 vUv;
      void main() {
        vec2 world = uOrigin + vUv * uSize;
        float dirt = surfDirtMask(world, uOctaves, uSeed);
        float snow = surfSnowMask(vec3(world.x, 0.0, world.y), uSnowCover, uOctaves, uSeed);
        float puddle = surfPuddleMask(world, uWetness, uOctaves, uSeed);
        float wet = surfWetPatchMask(world, uWetness, uOctaves, uSeed);
        gl_FragColor = vec4(dirt, snow, puddle, wet);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });

  const heightTarget = new THREE.WebGLRenderTarget(HEIGHT_BAKE_SIZE, HEIGHT_BAKE_SIZE, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  heightTarget.texture.wrapS = THREE.ClampToEdgeWrapping;
  heightTarget.texture.wrapT = THREE.ClampToEdgeWrapping;
  heightTarget.texture.generateMipmaps = false;

  const heightUniforms = {
    uOrigin: { value: new THREE.Vector2() },
    uSize: { value: HEIGHT_BAKE_METERS },
  };
  const heightMaterial = new THREE.ShaderMaterial({
    uniforms: heightUniforms,
    vertexShader: BAKE_VERT,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(ctx.quality)}
      uniform vec2 uOrigin;
      uniform float uSize;
      varying vec2 vUv;
      float asphaltHeight(vec2 worldXZ) {
        // Frequencies stay inside the 768 px / 120 m bake so the road reads as
        // aggregate and cracks instead of aliased blotches.
        float cracks = surfRidgedNoise(worldXZ * 3.1, 2, 2.0, 0.5, 2.4);
        float patchCenter = surfFbmSeeded(worldXZ * 0.22, 2, 3.1);
        float patchEdge = smoothstep(0.66, 0.72, patchCenter) - smoothstep(0.82, 0.88, patchCenter);
        float aggregate = surfFbmSeeded(worldXZ * 3.8, 2, 17.2);
        float wear = surfFbmSeeded(worldXZ * vec2(0.08, 0.62), 2, 21.4);
        return cracks * 0.14 + patchEdge * 0.05 + aggregate * 0.24 + wear * 0.08;
      }
      void main() {
        vec2 world = uOrigin + vUv * uSize;
        float height = asphaltHeight(world);
        gl_FragColor = vec4(height, height, height, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);

  let lastX = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;
  let lastWet = -1;
  let lastSnow = -1;
  const origin = new THREE.Vector2();
  const heightOrigin = new THREE.Vector2();
  let lastHeightX = Number.POSITIVE_INFINITY;
  let lastHeightZ = Number.POSITIVE_INFINITY;

  return {
    texture: target.texture,
    origin,
    size: MASK_BAKE_METERS,
    heightOrigin,
    heightSize: HEIGHT_BAKE_METERS,
    update(cameraX, cameraZ, state, quality) {
      const moved = Math.hypot(cameraX - lastX, cameraZ - lastZ);
      const heightMoved = Math.hypot(cameraX - lastHeightX, cameraZ - lastHeightZ);
      const weatherChanged = Math.abs(state.wetness - lastWet) > 0.02 || Math.abs(state.snowCover - lastSnow) > 0.02;
      const bakeMasks = moved >= 24 || weatherChanged || lastWet < 0;
      const bakeHeight = heightMoved >= 28 || lastHeightX === Number.POSITIVE_INFINITY;
      if (!bakeMasks && !bakeHeight) return;

      const renderer = ctx.renderer;
      const previous = renderer.getRenderTarget();
      const autoClear = renderer.autoClear;
      renderer.autoClear = true;

      if (bakeMasks) {
        lastX = cameraX;
        lastZ = cameraZ;
        lastWet = state.wetness;
        lastSnow = state.snowCover;
        origin.set(cameraX - MASK_BAKE_METERS * 0.5, cameraZ - MASK_BAKE_METERS * 0.5);
        uniforms.uOrigin.value.copy(origin);
        uniforms.uWetness.value = state.wetness;
        uniforms.uSnowCover.value = state.snowCover;
        uniforms.uOctaves.value = quality === "high" ? 4 : quality === "medium" ? 3 : 2;
        quad.material = material;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      }
      if (bakeHeight) {
        lastHeightX = cameraX;
        lastHeightZ = cameraZ;
        heightOrigin.set(cameraX - HEIGHT_BAKE_METERS * 0.5, cameraZ - HEIGHT_BAKE_METERS * 0.5);
        heightUniforms.uOrigin.value.copy(heightOrigin);
        quad.material = heightMaterial;
        renderer.setRenderTarget(heightTarget);
        renderer.render(scene, camera);
        quad.material = material;
      }
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    },
    heightTexture: heightTarget.texture,
    dispose() {
      target.dispose();
      heightTarget.dispose();
      material.dispose();
      heightMaterial.dispose();
      quad.geometry.dispose();
    },
  };
}

export const MASK_SAMPLE_GLSL = /* glsl */ `
uniform sampler2D uMaskMap;
uniform vec2 uMaskOrigin;
uniform float uMaskSize;
vec4 surfSampleMasks(vec2 worldXZ) {
  vec2 uv = (worldXZ - uMaskOrigin) / uMaskSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return texture2D(uMaskMap, uv);
}
`;
