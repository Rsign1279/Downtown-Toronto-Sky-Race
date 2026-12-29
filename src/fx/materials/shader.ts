import * as THREE from "three";
import type { ShaderUniforms, Surface } from "./types";
import { SURFACE_KIND } from "./types";

const PATCH_KEY = "toronto-fx-materials-v1";

let whiteDetail: THREE.DataTexture | null = null;

function fallbackDetail(): THREE.DataTexture {
  if (whiteDetail) return whiteDetail;
  const data = new Uint8Array([255, 255, 255, 255]);
  whiteDetail = new THREE.DataTexture(data, 1, 1);
  whiteDetail.needsUpdate = true;
  whiteDetail.userData.shared = true;
  return whiteDetail;
}

export function createUniforms(): ShaderUniforms {
  return {
    uWetness: { value: 0 },
    uSnow: { value: 0 },
    uDirt: { value: 0 },
    uImperfection: { value: 1 },
    uSss: { value: 0 },
    uThickness: { value: 0.35 },
    uFacadeGrime: { value: 0 },
    uDetailFade: { value: 1 },
    uTime: { value: 0 },
    uSurfaceKind: { value: 0 },
    uHasDetail: { value: 0 },
    uTileMeters: { value: 2 },
    uDetailMap: { value: fallbackDetail() },
  };
}

export function surfaceKindOf(surface: string): number {
  return SURFACE_KIND[surface] ?? 0;
}

function injectVertex(shader: THREE.WebGLProgramParametersWithUniforms): void {
  if (!shader.vertexShader.includes("vFxWorldPos")) {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      `#include <common>
varying vec3 vFxWorldPos;
varying vec3 vFxWorldNormal;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <worldpos_vertex>",
      `#include <worldpos_vertex>
{
  vec4 fxWorld = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    fxWorld = batchingMatrix * fxWorld;
  #endif
  #ifdef USE_INSTANCING
    fxWorld = instanceMatrix * fxWorld;
  #endif
  vFxWorldPos = (modelMatrix * fxWorld).xyz;
  vFxWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
}`,
    );
  }
}

const FRAGMENT_PARS = `
varying vec3 vFxWorldPos;
varying vec3 vFxWorldNormal;
uniform float uWetness;
uniform float uSnow;
uniform float uDirt;
uniform float uImperfection;
uniform float uSss;
uniform float uThickness;
uniform float uFacadeGrime;
uniform float uDetailFade;
uniform float uTime;
uniform float uSurfaceKind;
uniform float uHasDetail;
uniform float uTileMeters;
uniform sampler2D uDetailMap;

float fxHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float fxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = fxHash(i);
  float b = fxHash(i + vec2(1.0, 0.0));
  float c = fxHash(i + vec2(0.0, 1.0));
  float d = fxHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fxFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += fxNoise(p) * a;
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
`;

const FRAGMENT_ALBEDO = `
{
  vec3 nWorld = normalize(vFxWorldNormal);
  float up = clamp(nWorld.y, 0.0, 1.0);
  float distFade = clamp(uDetailFade, 0.0, 1.0);
  float dist = length(cameraPosition - vFxWorldPos);
  distFade *= 1.0 - smoothstep(36.0, 150.0, dist);
  if (uHasDetail > 0.5) {
    vec3 blend = abs(nWorld);
    vec2 detailUv = blend.y > 0.55 ? vFxWorldPos.xz : (blend.x > blend.z ? vFxWorldPos.zy : vFxWorldPos.xy);
    vec3 detail = texture2D(uDetailMap, detailUv / max(0.25, uTileMeters)).rgb;
    diffuseColor.rgb *= mix(vec3(1.0), detail, 0.55 + 0.45 * distFade);
  }
  vec2 xz = vFxWorldPos.xz;
  float n1 = fxFbm(xz * 0.085);
  float n2 = fxFbm(xz * 0.41 + 17.2);
  float cracks = smoothstep(0.62, 0.78, fxFbm(xz * 0.55)) * distFade;
  float patches = smoothstep(0.58, 0.72, fxNoise(xz * 0.07 + 3.1));
  float oil = smoothstep(0.7, 0.86, fxFbm(xz * 0.19 + 9.4)) * distFade;
  float rubberLine = exp(-pow(abs(fract(xz.x * 0.035) - 0.5) * 6.0, 2.0)) * 0.35;
  float streak = smoothstep(0.55, 0.9, fxFbm(vec2(xz.x * 0.12, vFxWorldPos.y * 0.35)));
  float edge = pow(1.0 - abs(nWorld.y), 1.6);

  if (uImperfection > 0.001) {
    if (uSurfaceKind < 1.5) {
      float grain = fxFbm(xz * 3.6);
      diffuseColor.rgb *= 0.86 + grain * 0.22 * distFade;
      diffuseColor.rgb *= 0.7;
      diffuseColor.rgb *= 1.0 - cracks * 0.22 * uImperfection;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.8, 0.76), patches * 0.35 * uImperfection);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.045, 0.04), oil * 0.45 * uImperfection);
      diffuseColor.rgb *= 1.0 - rubberLine * 0.18 * uImperfection;
    } else if (uSurfaceKind > 16.5 && uSurfaceKind < 17.5) {
      float worn = smoothstep(0.45, 0.8, n2) * distFade;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55, worn * 0.55 * uImperfection);
      diffuseColor.a *= 1.0 - worn * 0.25 * uImperfection;
    } else if (uSurfaceKind > 1.5 && uSurfaceKind < 5.5) {
      diffuseColor.rgb *= 1.0 - streak * 0.12 * uImperfection * (1.0 - up);
      diffuseColor.rgb *= 1.0 - edge * 0.08 * uImperfection;
    }
    if (uSurfaceKind > 10.5 && uSurfaceKind < 11.5) {
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.66, 0.55), uDirt * 0.55);
    }
  }

  if (uFacadeGrime > 0.001) {
    float grime = fxFbm(vec2(xz.x + xz.y, vFxWorldPos.y) * 0.035);
    float baseDirt = (1.0 - smoothstep(0.0, 18.0, vFxWorldPos.y)) * 0.18;
    diffuseColor.rgb *= 1.0 - (grime * 0.08 + baseDirt) * uFacadeGrime;
  }

  float wet = clamp(uWetness, 0.0, 1.0);
  if (wet > 0.001 && up > 0.35) {
    diffuseColor.rgb *= mix(1.0, 0.48, wet * up);
  }

  float snow = clamp(uSnow, 0.0, 1.0) * smoothstep(0.22, 0.7, up);
  if (snow > 0.001) {
    vec3 snowCol = vec3(0.86, 0.89, 0.93);
    diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snow * 0.92);
  }
}
`;

const FRAGMENT_ROUGHNESS = `
{
  float up = clamp(normalize(vFxWorldNormal).y, 0.0, 1.0);
  float wet = clamp(uWetness, 0.0, 1.0) * up;
  roughnessFactor = mix(roughnessFactor, max(0.08, roughnessFactor * 0.28), wet);
  float snow = clamp(uSnow, 0.0, 1.0) * smoothstep(0.35, 0.85, up);
  roughnessFactor = mix(roughnessFactor, 0.62, snow);
  if (uImperfection > 0.001 && uSurfaceKind < 1.5) {
    float oil = smoothstep(0.7, 0.86, fxFbm(vFxWorldPos.xz * 0.19 + 9.4));
    roughnessFactor = mix(roughnessFactor, 0.22, oil * 0.7 * uImperfection);
  }
}
`;

const FRAGMENT_METALNESS = `
{
  float up = clamp(normalize(vFxWorldNormal).y, 0.0, 1.0);
  float wet = clamp(uWetness, 0.0, 1.0) * up;
  if (uSurfaceKind < 1.5 || (uSurfaceKind > 1.5 && uSurfaceKind < 4.5)) {
    metalnessFactor = mix(metalnessFactor, min(0.18, metalnessFactor + 0.12), wet);
  }
}
`;

const FRAGMENT_SSS = `
#if NUM_DIR_LIGHTS > 0
{
  if (uSss > 0.001) {
    vec3 lightDir = normalize(directionalLights[0].direction);
    float back = pow(clamp(dot(geometryViewDir, -lightDir), 0.0, 1.0), 1.35);
    float wrap = clamp(dot(-geometryNormal, lightDir) * 0.5 + 0.5, 0.0, 1.0);
    float thickness = max(0.04, uThickness);
    float transmit = exp(-thickness * 2.4) * back * wrap;
    float shadow = 1.0;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    if (receiveShadow) {
      shadow = getShadow(
        directionalShadowMap[0],
        directionalLightShadows[0].shadowMapSize,
        directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias,
        directionalLightShadows[0].shadowRadius,
        vDirectionalShadowCoord[0]
      );
    }
    #endif
    vec3 scatterCol = directionalLights[0].color * diffuseColor.rgb;
    reflectedLight.indirectDiffuse += scatterCol * transmit * uSss * 0.85 * shadow;
    reflectedLight.directDiffuse += scatterCol * transmit * uSss * 0.25 * shadow;
  }
}
#endif
`;

export function patchMaterialShader(
  material: THREE.Material,
  uniforms: ShaderUniforms,
  surface: Surface | string,
): void {
  const std = material as THREE.MeshStandardMaterial;
  if (!("roughness" in std)) return;
  uniforms.uSurfaceKind.value = surfaceKindOf(surface);
  const previousCompile = std.onBeforeCompile;
  const previousKey = std.customProgramCacheKey.bind(std);
  std.onBeforeCompile = (shader, renderer) => {
    previousCompile?.call(std, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    injectVertex(shader);
    if (!shader.fragmentShader.includes("uSurfaceKind")) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${FRAGMENT_PARS}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>\n${FRAGMENT_ALBEDO}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGHNESS}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>\n${FRAGMENT_METALNESS}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>\n${FRAGMENT_SSS}`,
      );
    }
  };
  std.customProgramCacheKey = () => `${previousKey()}|${PATCH_KEY}|${surface}|detail`;
  std.needsUpdate = true;
  std.userData.fxUniforms = uniforms;
  std.userData.fxSurface = surface;
}

export function uniformsOf(material: THREE.Material): ShaderUniforms | null {
  const uniforms = material.userData.fxUniforms as ShaderUniforms | undefined;
  return uniforms ?? null;
}
