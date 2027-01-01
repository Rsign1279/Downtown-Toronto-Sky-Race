import { softwareRenderer } from "../../render/software";
import * as THREE from "three";
import type { ShaderUniforms, Surface } from "./types";
import { SURFACE_KIND } from "./types";
import { LEAF_ALBEDO, LEAF_CORE, LEAF_FORWARD, LEAF_FORWARD_POWER, LEAF_RIM, LEAF_SKY, LEAF_THROUGH, LEAF_TINT, sssApplies } from "./translucency";
import {
  hasSkyMirror,
  PAINT_COVER_STEP,
  PAINTED_METALNESS_STEP,
  PAINTED_ROUGHNESS_STEP,
  RESPONSE_PARS,
  skyMirrorStep,
} from "./response";
import { wearMaps } from "./wearMaps";
import {
  injectRoadVertex,
  ROAD_ALBEDO_STEP,
  ROAD_METALNESS_STEP,
  ROAD_NORMAL_STEP,
  ROAD_PARS,
  ROAD_ROUGHNESS_STEP,
  type RoadTier,
} from "./roadShader";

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
    uSssReach: { value: 0.0025 },
    uEdgeWear: { value: 0 },
    uCrown: { value: new THREE.Vector2() },
    uThickness: { value: 0.35 },
    uFacadeGrime: { value: 0 },
    uDetailFade: { value: 1 },
    uTime: { value: 0 },
    uSurfaceKind: { value: 0 },
    uHasDetail: { value: 0 },
    uTileMeters: { value: 2 },
    uDetailMap: { value: fallbackDetail() },
    uRoadKind: { value: 0 },
    uRoadGrain: { value: wearMaps().grain },
    uRoadWear: { value: wearMaps().wear },
    uRoadIron: { value: wearMaps().iron },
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
uniform float uSssReach;
uniform float uEdgeWear;
uniform vec2 uCrown;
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
  for (int i = 0; i < 3; i++) {
    s += fxNoise(p) * a;
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

// The rounded nose of a kerb or barrier, found by its slope. The flat top keeps a little of it and the face none.
float fxNose(float rise) {
  return uEdgeWear * uImperfection * smoothstep(0.12, 0.4, rise) * (1.0 - 0.55 * smoothstep(0.9, 0.99, rise));
}

vec2 fxWarp(vec2 p) {
  vec2 warp = vec2(fxNoise(p * 0.027 + vec2(3.1, 8.4)), fxNoise(p * 0.027 + vec2(14.7, 1.9)));
  return p + (warp - 0.5) * 9.5;
}
`;

// CPU rasterizers skip the noise on everything but the road, which has its own baked wear.
const BAKED_WEAR = `
{
  float up = clamp(vFxWorldNormal.y, 0.0, 1.0);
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
  float midFade = distFade * (1.0 - smoothstep(48.0, 130.0, dist));
  float streak = smoothstep(0.55, 0.9, fxFbm(vec2(wxz.x * 0.12, vFxWorldPos.y * 0.35)));
  float edge = pow(1.0 - abs(nWorld.y), 1.45);
  float edgeDirt = edge * (0.42 + 0.58 * fxFbm(wxz * 0.19 + 12.8));

  if (uImperfection > 0.001) {
    if (uSurfaceKind > 1.5 && uSurfaceKind < 2.5) {
      float pour = fxFbm(wxz * 0.11 + 4.2);
      diffuseColor.rgb *= 0.95 + pour * 0.08 * midFade;
      diffuseColor.rgb *= 1.0 - edgeDirt * 0.48 * uImperfection;
      diffuseColor.rgb *= 1.0 - streak * 0.16 * uImperfection * (1.0 - up);
      float joint = 1.0 - smoothstep(0.02, 0.08, abs(fract(wxz.x * 0.5) - 0.5));
      diffuseColor.rgb *= 1.0 - joint * 0.12 * uImperfection * up;
      // Kerb stones hold the gutter's dirt everywhere but on the nose, which tyres and shoes keep clean.
      float grimy = uEdgeWear * uImperfection;
      diffuseColor.rgb *= 1.0 - grimy * mix(0.5, 0.12, up);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.75, 0.72), fxNose(up) * 0.9);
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
  if (uImperfection > 0.001 && uSurfaceKind > 1.5 && uSurfaceKind < 2.5) {
    float edgeR = pow(1.0 - abs(normalize(vFxWorldNormal).y), 1.45);
    float dirtR = edgeR * (0.42 + 0.58 * fxFbm(fxWarp(vFxWorldPos.xz) * 0.19 + 12.8));
    roughnessFactor = mix(roughnessFactor, min(0.96, roughnessFactor + 0.06), dirtR * 0.55 * uImperfection);
    roughnessFactor = mix(roughnessFactor, 0.38, fxNose(up) * 0.85);
  }
}
`;

const FRAGMENT_METALNESS = `
{
  float up = clamp(normalize(vFxWorldNormal).y, 0.0, 1.0);
  float wet = clamp(uWetness, 0.0, 1.0) * up;
  if (uSurfaceKind < 4.5) {
    metalnessFactor = mix(metalnessFactor, min(0.18, metalnessFactor + 0.12), wet);
  }
}
`;

// A card seen along its edge squeezes its leaves into a dark vertical streak. Its crossed twin faces the camera,
// so the thin one can go. Trunks sit in the same mesh and are told apart by colour: no bark is greener than it is red.
const LEAF_CARD_STEP = `
float fxLeaf = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) / max(diffuseColor.g, 0.001) * 8.0, 0.0, 1.0);
{
  vec3 face = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  float square = abs(dot(face, normalize(vViewPosition)));
  diffuseColor.a *= mix(1.0, smoothstep(0.12, 0.5, square), fxLeaf * uCrown.y);
  diffuseColor.rgb *= mix(1.0, ${LEAF_ALBEDO.toFixed(2)}, fxLeaf);
}
`;

// Flat cards each take the light as one panel. Leaning them on a round crown shades the tree as one body.
const CROWN_VERTEX = `
#include <beginnormal_vertex>
#ifdef USE_INSTANCING
  vec3 fxCrown = vec3(position.x, (position.y - uCrown.x) * 0.9 + 0.6, position.z);
  objectNormal = mix(objectNormal, normalize(fxCrown + 1e-4), uCrown.y * step(uCrown.x * 0.45, position.y));
#endif
`;
// Those normals already point out of the crown, so the back of a card must not turn them round.
const CROWN_NORMAL = `
#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
  normal *= mix(1.0, faceDirection, step(0.5, uCrown.y * fxLeaf));
  nonPerturbedNormal = normal;
#endif
`;

// leafGlow in sss.ts is the same sum on the CPU.
const sssStep = (leaf: boolean) => `
#if NUM_DIR_LIGHTS > 0
if (uSss > 0.001 && uSssGate > 0.001) {
  vec3 lightDir = directionalLights[0].direction;
  float ahead = clamp(-dot(geometryViewDir, lightDir), 0.0, 1.0);
  float behind = clamp(0.45 - dot(geometryNormal, lightDir) * 0.6, 0.0, 1.0);
  float amount = exp(-max(0.04, uThickness) * 2.4) * behind * uSss * uSssGate;
  float reach = 0.0;
  vec3 through = diffuseColor.rgb;
  ${leaf ? `float rim = 1.0 - clamp(abs(dot(geometryNormal, geometryViewDir)), 0.0, 1.0);
    amount *= ${LEAF_FORWARD.toFixed(2)} * pow(ahead, ${LEAF_FORWARD_POWER.toFixed(1)}) * (${LEAF_CORE.toFixed(2)} + ${LEAF_RIM.toFixed(2)} * rim * rim);
    vec3 tint = vec3(${LEAF_TINT.map((value) => value.toFixed(2)).join(", ")}) * fxLeaf;
    // Pale young leaves pass more than dark ones, which keeps single leaves apart in the glow.
    through = vec3(${LEAF_THROUGH.map((value) => value.toFixed(3)).join(", ")}) * fxLeaf * clamp(0.5 + diffuseColor.g * 4.0, 0.5, 1.5);
    reach = uSssReach;
    // The open sky shines on the far side too, and some of it comes through.
    reflectedLight.indirectDiffuse *= 1.0 + tint * ${LEAF_SKY.toFixed(2)} * uSss * uSssGate;` : "amount *= 0.3;"}
  if (amount > 0.004) {
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    if (receiveShadow) {
      // Reading the depth a few crowns away keeps a tree from hiding its own leaves. Buildings still do.
      amount *= getShadow(
        directionalShadowMap[0],
        directionalLightShadows[0].shadowMapSize,
        directionalLightShadows[0].shadowIntensity,
        directionalLightShadows[0].shadowBias - reach,
        directionalLightShadows[0].shadowRadius,
        vDirectionalShadowCoord[0]
      );
    }
    #endif
    reflectedLight.directDiffuse += directionalLights[0].color * RECIPROCAL_PI * through * amount;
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
  roadTier: RoadTier = 1,
): void {
  const std = material as THREE.MeshStandardMaterial;
  if (!("roughness" in std)) return;
  uniforms.uSurfaceKind.value = surfaceKindOf(surface);
  const road = surface === "asphalt" || surface === "paint";
  const translucent = sssApplies(surface);
  const leaf = surface === "foliage";
  // Scanned props bring their own metalness map, so only plain ones need the paint guess.
  const painted = surface === "metal" && !std.metalnessMap?.image;
  // Skyline walls carry their own mirror map at its own level.
  const mirror = hasSkyMirror(surface) && !std.userData.windows && !std.userData.skylineFacade;
  if (surface === "paint") uniforms.uRoadKind.value = 1;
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
      const tier = baked ? 0 : roadTier;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>\n${FRAGMENT_PARS}${road ? `#define FX_ROAD_TIER ${tier}\n${ROAD_PARS}` : ""}${painted ? RESPONSE_PARS : ""}`,
      );
      if (road) {
        injectRoadVertex(shader);
        // Vertex colour carries the paint and asphalt tint, so wear goes on after it.
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <color_fragment>", `#include <color_fragment>\n${ROAD_ALBEDO_STEP}`)
          .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${ROAD_NORMAL_STEP}`);
      } else {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          `#include <map_fragment>\n${baked ? BAKED_WEAR : FRAGMENT_ALBEDO}`,
        );
      }
      const painting = painted ? [PAINTED_ROUGHNESS_STEP, PAINTED_METALNESS_STEP] : ["", ""];
      const roughness = road ? ROAD_ROUGHNESS_STEP : baked ? "roughnessFactor *= 1.0 - 0.65 * uWetness;" : FRAGMENT_ROUGHNESS;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${painting[0]}\n${roughness}`,
      );
      const packed = sharesPackedMap(std);
      if (packed) shader.fragmentShader = shader.fragmentShader.replace("#include <metalnessmap_pars_fragment>", "");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <metalnessmap_fragment>",
        `${packed ? PACKED_METALNESS : "#include <metalnessmap_fragment>"}\n${painting[1]}\n${road ? ROAD_METALNESS_STEP : FRAGMENT_METALNESS}`,
      );
      if (painted) {
        shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>\n${PAINT_COVER_STEP}`);
      }
      if (mirror) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_maps>",
          `#include <lights_fragment_maps>\n${skyMirrorStep(surface)}`,
        );
      }
      if (leaf) {
        shader.vertexShader = `uniform vec2 uCrown;\n${shader.vertexShader.replace("#include <beginnormal_vertex>", CROWN_VERTEX)}`;
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <color_fragment>", `#include <color_fragment>\n${LEAF_CARD_STEP}`)
          .replace("#include <normal_fragment_begin>", CROWN_NORMAL)
          // Leaves behind the crown's outline would otherwise catch a full grazing mirror of the sky and turn to frost.
          .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.specularF90 = 0.15;");
      }
      if (translucent) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>\n${sssStep(leaf)}`,
        );
      }
    }
  };
  std.customProgramCacheKey = () => `${previousKey()}|${PATCH_KEY}|detail|wear15|${translucent ? (leaf ? "leaf9" : "sss7") : "solid"}${painted ? "|painted" : ""}${mirror ? `|mirror-${surface}` : ""}${road ? `|road${roadTier}` : ""}${sharesPackedMap(std) ? "|packed" : ""}`;
  std.needsUpdate = true;
  // Three clones userData via JSON. Keep live samplers out of that serialization.
  Object.defineProperty(std.userData, "fxUniforms", { value: uniforms, configurable: true });
  std.userData.fxSurface = surface;
}

export function uniformsOf(material: THREE.Material): ShaderUniforms | null {
  const uniforms = material.userData.fxUniforms as ShaderUniforms | undefined;
  return uniforms ?? null;
}
