import { softwareRenderer } from "../../render/software";
import * as THREE from "three";
import type { ShaderUniforms, Surface } from "./types";
import { SURFACE_KIND } from "./types";
import { wearMaps } from "./wearMaps";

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
    uSssGate: { value: 0 },
    uThickness: { value: 0.35 },
    uFacadeGrime: { value: 0 },
    uDetailFade: { value: 1 },
    uTime: { value: 0 },
    uSurfaceKind: { value: 0 },
    uHasDetail: { value: 0 },
    uTileMeters: { value: 2 },
    uDetailMap: { value: fallbackDetail() },
    uHasWear: { value: 0 },
    uAsphaltMap: { value: wearMaps().asphalt },
    uAsphaltRough: { value: wearMaps().asphaltRough },
    uDamageMap: { value: wearMaps().damage },
    uDamageOpacity: { value: wearMaps().damageOpacity },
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
uniform float uSssGate;
uniform float uThickness;
uniform float uFacadeGrime;
uniform float uDetailFade;
uniform float uTime;
uniform float uSurfaceKind;
uniform float uHasDetail;
uniform float uTileMeters;
uniform sampler2D uDetailMap;
uniform float uHasWear;
uniform sampler2D uAsphaltMap;
uniform sampler2D uAsphaltRough;
uniform sampler2D uDamageMap;
uniform sampler2D uDamageOpacity;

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
  for (int i = 0; i < 3; i++) {
    s += fxNoise(p) * a;
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

vec2 fxWarp(vec2 p) {
  vec2 warp = vec2(fxNoise(p * 0.027 + vec2(3.1, 8.4)), fxNoise(p * 0.027 + vec2(14.7, 1.9)));
  return p + (warp - 0.5) * 9.5;
}

float fxCrack(vec2 w) {
  float crackA = fxFbm(w * 0.37 + 2.4);
  float crackB = fxNoise(vec2(w.x * 0.21 + w.y * 0.33, w.y * 0.19 - w.x * 0.28) + 11.6);
  float ridgeA = 1.0 - abs(crackA * 2.0 - 1.0);
  float ridgeB = 1.0 - abs(crackB * 2.0 - 1.0);
  float crackMask = smoothstep(0.38, 0.62, fxNoise(w * 0.068 + 5.8));
  float cracks = max(smoothstep(0.78, 0.93, ridgeA), smoothstep(0.80, 0.94, ridgeB) * 0.85);
  float lip = max(smoothstep(0.80, 0.88, ridgeA), smoothstep(0.82, 0.90, ridgeB) * 0.7) * crackMask;
  return clamp(cracks * crackMask * 1.25 + lip * 0.15, 0.0, 1.0);
}

float fxPatch(vec2 w) {
  return smoothstep(0.54, 0.64, fxNoise(w * 0.048 + vec2(3.1, 7.4)));
}

float fxOil(vec2 w) {
  return smoothstep(0.48, 0.66, fxFbm(w * 0.09 + vec2(9.4, 2.2)));
}

float fxPolish(vec2 w) {
  float streakX = fxNoise(vec2(w.x * 0.032, w.y * 0.26) + 4.6);
  float streakZ = fxNoise(vec2(w.x * 0.26, w.y * 0.032) + 9.1);
  float tire = smoothstep(0.60, 0.79, max(streakX, streakZ));
  return tire * (0.55 + 0.45 * fxNoise(w * 0.055 + 1.7));
}
`;

// CPU rasterizers use the baked wear maps in place of multi-octave noise.
const BAKED_WEAR = `
{
  vec2 p = vFxWorldPos.xz;
  float up = clamp(vFxWorldNormal.y, 0.0, 1.0);
  if (uHasWear > 0.5) {
    vec3 wear = texture2D(uAsphaltMap, p / 5.0).rgb;
    float damage = texture2D(uDamageOpacity, p / 12.0).r;
    diffuseColor.rgb *= mix(vec3(1.0), wear + 0.3, 0.55 * uImperfection);
    diffuseColor.rgb *= 1.0 - damage * 0.3 * uImperfection;
  }
  diffuseColor.rgb *= 1.0 - 0.25 * uWetness * up - uDirt * 0.2;
  diffuseColor.rgb *= 1.0 - 0.15 * uFacadeGrime * exp(-abs(vFxWorldPos.y) * 0.12);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.94), up * uSnow);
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
  vec2 wxz = fxWarp(xz);
  float wetNow = clamp(uWetness, 0.0, 1.0);
  float hfFade = distFade * (1.0 - smoothstep(22.0, 78.0, dist));
  float midFade = distFade * (1.0 - smoothstep(48.0, 130.0, dist));
  float cracks = fxCrack(wxz) * hfFade;
  float patches = fxPatch(wxz);
  float patchSeam = max(0.0, patches - smoothstep(0.76, 0.82, fxNoise(wxz * 0.048 + vec2(3.1, 7.4))));
  float patchTone = fxHash(floor(wxz * 0.048 + vec2(3.1, 7.4)));
  float oil = fxOil(wxz) * mix(0.40, 1.0, midFade);
  float polish = fxPolish(wxz) * midFade;
  float streak = smoothstep(0.55, 0.9, fxFbm(vec2(wxz.x * 0.12, vFxWorldPos.y * 0.35)));
  float edge = pow(1.0 - abs(nWorld.y), 1.45);
  float edgeDirt = edge * (0.42 + 0.58 * fxFbm(wxz * 0.19 + 12.8));

  if (uImperfection > 0.001) {
    if (uSurfaceKind < 1.5) {
      float grain = fxFbm(wxz * 3.4);
      diffuseColor.rgb *= 0.90 + grain * 0.16 * hfFade;
      diffuseColor.rgb *= 0.72;
      diffuseColor.rgb *= 1.0 - cracks * (0.78 + wetNow * 0.12) * uImperfection;
      diffuseColor.rgb *= 1.0 + cracks * 0.08 * uImperfection;
      vec3 patchCol = diffuseColor.rgb * mix(vec3(1.34, 1.26, 1.12), vec3(0.58, 0.56, 0.52), patchTone);
      diffuseColor.rgb = mix(diffuseColor.rgb, patchCol, patches * 0.88 * uImperfection);
      diffuseColor.rgb *= 1.0 - patchSeam * 0.36 * uImperfection;
      vec3 oilCol = mix(vec3(0.03, 0.026, 0.022), vec3(0.012, 0.011, 0.01), wetNow * up);
      diffuseColor.rgb = mix(diffuseColor.rgb, oilCol, oil * mix(0.74, 0.9, wetNow * up) * uImperfection);
      diffuseColor.rgb *= 1.0 - polish * 0.34 * uImperfection;
      if (uHasWear > 0.5) {
        vec3 photo = texture2D(uAsphaltMap, wxz / 2.5).rgb;
        photo = pow(max(photo, vec3(0.001)), vec3(1.35)) * 1.85;
        diffuseColor.rgb *= mix(vec3(1.0), photo, 0.78 * max(hfFade, 0.45) * uImperfection);
        vec2 cell = floor(wxz / 8.5);
        float pick = fxHash(cell);
        if (pick > 0.34) {
          vec2 local = fract(wxz / 8.5);
          float angle = fxHash(cell + 4.7) * 6.28318;
          float cs = cos(angle);
          float sn = sin(angle);
          local = vec2(local.x * cs - local.y * sn, local.x * sn + local.y * cs) * 0.5 + 0.5;
          float mask = texture2D(uDamageOpacity, local).r;
          vec3 damage = texture2D(uDamageMap, local).rgb * vec3(0.34, 0.33, 0.31);
          float place = smoothstep(0.34, 0.55, pick) * max(midFade, 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, damage, mask * place * 0.86 * uImperfection);
        }
      }
    } else if (uSurfaceKind > 16.5 && uSurfaceKind < 17.5) {
      float worn = 0.22 + 0.78 * smoothstep(0.28, 0.62, fxFbm(wxz * 0.48 + 17.2));
      worn = max(worn, smoothstep(0.40, 0.72, fxFbm(wxz * 1.35 + 6.4)) * 0.9);
      worn *= max(hfFade, 0.7);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.10, 0.09), min(1.0, 0.35 + worn) * uImperfection);
      diffuseColor.a *= 1.0 - worn * 0.35 * uImperfection;
    } else if (uSurfaceKind > 1.5 && uSurfaceKind < 2.5) {
      float pour = fxFbm(wxz * 0.11 + 4.2);
      diffuseColor.rgb *= 0.95 + pour * 0.08 * midFade;
      diffuseColor.rgb *= 1.0 - edgeDirt * 0.48 * uImperfection;
      diffuseColor.rgb *= 1.0 - streak * 0.16 * uImperfection * (1.0 - up);
      float joint = 1.0 - smoothstep(0.02, 0.08, abs(fract(wxz.x * 0.5) - 0.5));
      diffuseColor.rgb *= 1.0 - joint * 0.12 * uImperfection * up;
    } else if (uSurfaceKind > 2.5 && uSurfaceKind < 4.5) {
      float baseDirt = (1.0 - smoothstep(0.0, 3.2, vFxWorldPos.y)) * 0.28;
      diffuseColor.rgb *= 1.0 - streak * 0.28 * uImperfection * (1.0 - up);
      diffuseColor.rgb *= 1.0 - edge * 0.16 * uImperfection;
      diffuseColor.rgb *= 1.0 - baseDirt * uImperfection;
    }
    if (uSurfaceKind > 10.5 && uSurfaceKind < 11.5) {
      float lower = 1.0 - smoothstep(0.15, 0.9, vFxWorldPos.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.36, 0.28), min(1.0, uDirt * 2.2) * (0.55 + lower * 0.45));
    }
  }

  if (uFacadeGrime > 0.001) {
    float grime = fxFbm(vec2(xz.x + xz.y, vFxWorldPos.y) * 0.035);
    float rainStreak = smoothstep(0.48, 0.86, fxFbm(vec2((xz.x + xz.y) * 0.22, vFxWorldPos.y * 0.08)));
    float baseDirt = (1.0 - smoothstep(0.0, 18.0, vFxWorldPos.y)) * 0.28;
    diffuseColor.rgb *= 1.0 - (grime * 0.12 + rainStreak * 0.16 + baseDirt) * uFacadeGrime;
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
  if (uImperfection > 0.001) {
    vec2 xzR = vFxWorldPos.xz;
    float distR = length(cameraPosition - vFxWorldPos);
    float distFadeR = clamp(uDetailFade, 0.0, 1.0) * (1.0 - smoothstep(36.0, 150.0, distR));
    float hfFadeR = distFadeR * (1.0 - smoothstep(22.0, 78.0, distR));
    float midFadeR = distFadeR * (1.0 - smoothstep(48.0, 130.0, distR));
    if (uSurfaceKind < 1.5) {
      vec2 wxzR = fxWarp(xzR);
      float cracksR = fxCrack(wxzR) * hfFadeR;
      float patchesR = fxPatch(wxzR);
      float oilR = fxOil(wxzR) * mix(0.40, 1.0, midFadeR);
      float polishR = fxPolish(wxzR) * midFadeR;
      roughnessFactor = mix(roughnessFactor, min(0.98, roughnessFactor + 0.08), cracksR * 0.7 * uImperfection);
      roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.94, patchesR * 0.45 * uImperfection);
      roughnessFactor = mix(roughnessFactor, max(0.18, roughnessFactor * 0.72), polishR * 0.55 * uImperfection);
      if (uHasWear > 0.5) {
        float photoRough = texture2D(uAsphaltRough, wxzR / 2.5).r;
        roughnessFactor = mix(roughnessFactor, photoRough, 0.45 * uImperfection);
      }
      float oilRough = mix(0.26, 0.08, wet);
      roughnessFactor = mix(roughnessFactor, oilRough, oilR * mix(0.72, 0.92, wet) * uImperfection);
    } else if (uSurfaceKind > 16.5 && uSurfaceKind < 17.5) {
      vec2 wornUv = fxWarp(xzR);
      float wornR = smoothstep(0.42, 0.76, fxFbm(wornUv * 0.48 + 17.2));
      wornR = max(wornR, smoothstep(0.58, 0.86, fxFbm(wornUv * 1.35 + 6.4)) * 0.72);
      wornR *= hfFadeR;
      roughnessFactor = mix(roughnessFactor, min(0.92, roughnessFactor + 0.18), wornR * 0.7 * uImperfection);
    } else if (uSurfaceKind > 1.5 && uSurfaceKind < 2.5) {
      float edgeR = pow(1.0 - abs(normalize(vFxWorldNormal).y), 1.45);
      float dirtR = edgeR * (0.42 + 0.58 * fxFbm(fxWarp(xzR) * 0.19 + 12.8));
      roughnessFactor = mix(roughnessFactor, min(0.96, roughnessFactor + 0.06), dirtR * 0.55 * uImperfection);
    }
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
  if (uSss > 0.001 && uSssGate > 0.001) {
    vec3 lightDir = normalize(directionalLights[0].direction);
    float back = pow(clamp(dot(geometryViewDir, -lightDir), 0.0, 1.0), 1.9);
    float wrap = clamp(dot(-geometryNormal, lightDir) * 0.35 + 0.2, 0.0, 1.0);
    float fresnel = pow(1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0), 1.6);
    float thickness = max(0.04, uThickness);
    float transmit = exp(-thickness * 2.8) * back * wrap * (0.55 + 0.45 * fresnel);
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
    float amount = transmit * uSss * uSssGate * shadow;
    reflectedLight.indirectDiffuse += scatterCol * amount * 1.7;
    reflectedLight.directDiffuse += scatterCol * amount * 0.65;
  }
}
#endif
`;

// glTF packs roughness and metalness into one image, but three binds it once for each.
// Reading it once keeps wear, shadows and packed maps within 16 texture units.
const PACKED_METALNESS = `
float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  metalnessFactor *= texelRoughness.b;
#endif
`;

export function sharesPackedMap(material: THREE.MeshStandardMaterial): boolean {
  const { roughnessMap, metalnessMap } = material;
  if (!roughnessMap || !metalnessMap) return false;
  if (roughnessMap === metalnessMap) return true;
  if (roughnessMap.matrixAutoUpdate) roughnessMap.updateMatrix();
  if (metalnessMap.matrixAutoUpdate) metalnessMap.updateMatrix();
  return roughnessMap.source === metalnessMap.source &&
    roughnessMap.channel === metalnessMap.channel &&
    roughnessMap.matrix.equals(metalnessMap.matrix);
}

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
    const baked = Boolean(renderer && softwareRenderer(renderer));
    if (baked) {
      // Accumulate the same shadowed lights with a cheaper roughness-dependent specular lobe.
      shader.fragmentShader = shader.fragmentShader.replace("#include <lights_physical_pars_fragment>", `
        #include <lights_physical_pars_fragment>
        #undef RE_Direct
        #define RE_Direct directPreview
        void directPreview(const in IncidentLight light, const in vec3 pos, const in vec3 n,
            const in vec3 viewDir, const in vec3 coatNormal, const in PhysicalMaterial m,
            inout ReflectedLight result) {
          // Lamps and street spots stay in the scene at zero intensity by day.
          if (max(light.color.r, max(light.color.g, light.color.b)) <= 0.0) return;
          vec3 irradiance = max(dot(n, light.direction), 0.0) * light.color;
          vec3 h = normalize(viewDir + light.direction);
          float power = max(2.0, 2.0 / max(m.roughness * m.roughness, 0.015) - 2.0);
          float highlight = pow(max(dot(n, h), 0.0), power) * (power + 2.0) * 0.125;
          result.directDiffuse += irradiance * RECIPROCAL_PI * m.diffuseContribution;
          result.directSpecular += irradiance * RECIPROCAL_PI * highlight * mix(vec3(0.04), m.diffuseColor, m.metalness);
        }
      `);
    }
    Object.assign(shader.uniforms, uniforms);
    injectVertex(shader);
    if (!shader.fragmentShader.includes("uSurfaceKind")) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${FRAGMENT_PARS}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>\n${baked ? BAKED_WEAR : FRAGMENT_ALBEDO}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${baked ? "roughnessFactor *= 1.0 - 0.65 * uWetness;" : FRAGMENT_ROUGHNESS}`,
      );
      const packed = sharesPackedMap(std);
      if (packed) shader.fragmentShader = shader.fragmentShader.replace("#include <metalnessmap_pars_fragment>", "");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <metalnessmap_fragment>",
        `${packed ? PACKED_METALNESS : "#include <metalnessmap_fragment>"}\n${FRAGMENT_METALNESS}`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>\n${FRAGMENT_SSS}`,
      );
    }
  };
  std.customProgramCacheKey = () => `${previousKey()}|${PATCH_KEY}|detail|wear11|sss5${sharesPackedMap(std) ? "|packed" : ""}`;
  std.needsUpdate = true;
  // Three clones userData via JSON. Keep live samplers out of that serialization.
  Object.defineProperty(std.userData, "fxUniforms", { value: uniforms, configurable: true });
  std.userData.fxSurface = surface;
}

export function uniformsOf(material: THREE.Material): ShaderUniforms | null {
  const uniforms = material.userData.fxUniforms as ShaderUniforms | undefined;
  return uniforms ?? null;
}
