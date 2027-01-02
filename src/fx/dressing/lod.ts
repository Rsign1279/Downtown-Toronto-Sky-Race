import * as THREE from "three";
import type { Quality } from "./types";

// Width of the switching band on either side of a cutoff.
export const BAND = 0.08;
// Metres the camera travels before instances are sorted again.
export const STEP = 4;

// A longer hop than this is a cut, so the previous levels no longer matter.
export const JUMP = 60;

// Retain the current mesh through an eight percent band on either side.
export function isNear(distance: number, cutoff: number, previous?: boolean): boolean {
  return distance < cutoff * (previous === undefined ? 1 : previous ? 1 + BAND : 1 - BAND);
}

/** Index of the level to draw, or cuts.length when the instance is out of range. */
export function selectLevel(distance: number, cuts: ArrayLike<number>, previous = -1): number {
  for (let i = 0; i < cuts.length; i++) {
    if (isNear(distance, cuts[i]!, previous < 0 ? undefined : previous <= i)) return i;
  }
  return cuts.length;
}

/** Detail distances shrink with the preset, and again where the CPU fills every pixel. */
export function detailScale(quality: Quality, software: boolean): number {
  return (quality === "low" ? 0.6 : quality === "medium" ? 0.8 : 1) * (software ? 0.6 : 1);
}

const faded = new WeakSet<THREE.Material>();

/** What the crowd and the vehicles need to follow the same settings. Null means detail levels are off. */
export interface Detail {
  range: number;
  scale: number;
}

// Other modules swap and wrap materials at any time, so the dither is added just before drawing.
export function ditherFade(mesh: THREE.InstancedMesh, band: THREE.Vector4, views = 1): void {
  mesh.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => ditherMaterial(material, band, views);
}

// x and y are the distances over which a mesh fades in, z and w those over which it fades out.
export function ditherMaterial(material: THREE.Material, band: THREE.Vector4, views = 1): void {
  if (faded.has(material)) return;
  faded.add(material);
  const uniform = { value: band };
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.lodBand = uniform;
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying float vLodDistance;\nvoid main() {")
      .replace("#include <project_vertex>", `#include <project_vertex>
        vec3 lodOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vLodDistance = distance(lodOrigin, cameraPosition);
        ${views > 1 ? `vMapUv.y += floor(fract(lodOrigin.x * 0.37 + lodOrigin.z * 0.61) * ${views}.0) / ${views}.0;` : ""}`);
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", `
      varying float vLodDistance;
      uniform vec4 lodBand;
      void main() {
        float lodNoise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (lodNoise >= smoothstep(lodBand.x, lodBand.y, vLodDistance) ||
            lodNoise < smoothstep(lodBand.z, lodBand.w, vLodDistance)) discard;
    `);
  };
  material.customProgramCacheKey = () => `${key()}|lod-fade${views}`;
  material.needsUpdate = true;
}
