import * as THREE from "three";
import { floorHeight } from "./data";
import type { FacadeKind, SkylineQuality, TimeOfDay } from "./types";

export interface FacadeMaterial extends THREE.MeshStandardMaterial {
  userData: {
    windows?: boolean;
    skylineFacade?: boolean;
    floorH?: number;
    bayW?: number;
    nightBoost?: number;
    shader?: unknown;
  };
}

const KIND_INDEX: Record<FacadeKind, number> = {
  glass: 0,
  condo: 1,
  concrete: 2,
  masonry: 3,
  brick: 4,
};

export function createFacadeMaterial(kind: FacadeKind, quality: SkylineQuality): FacadeMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: kind === "glass" ? 0.28 : kind === "condo" ? 0.42 : 0.78,
    metalness: kind === "glass" ? 0.34 : kind === "condo" ? 0.12 : 0.04,
    emissive: 0xffd7a0,
    emissiveIntensity: 0.02,
  }) as FacadeMaterial;
  material.userData.windows = true;
  material.userData.skylineFacade = true;
  material.userData.floorH = floorHeight(kind);
  material.userData.bayW = kind === "condo" ? 2.6 : kind === "glass" ? 2.2 : 3.1;
  material.userData.nightBoost = 0;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorH = { value: material.userData.floorH ?? 3.3 };
    shader.uniforms.uBayW = { value: material.userData.bayW ?? 2.6 };
    shader.uniforms.uKind = { value: KIND_INDEX[kind] };
    shader.uniforms.uNight = { value: 0 };
    shader.uniforms.uDetail = { value: quality === "low" ? 0.35 : quality === "medium" ? 0.7 : 1 };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSkyWorld;\nvarying vec3 vSkyNormal;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvSkyWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSkyNormal = normalize(mat3(modelMatrix) * objectNormal);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vSkyWorld;
varying vec3 vSkyNormal;
uniform float uFloorH;
uniform float uBayW;
uniform float uKind;
uniform float uNight;
uniform float uDetail;
float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec3 n = normalize(vSkyNormal);
  float wall = 1.0 - abs(n.y);
  float along = abs(n.x) > abs(n.z) ? vSkyWorld.z : vSkyWorld.x;
  float floorH = max(2.6, uFloorH);
  float bayW = max(1.8, uBayW);
  float fy = fract(vSkyWorld.y / floorH);
  float fx = fract(along / bayW);
  float pane = step(0.16, fx) * step(fx, 0.84) * step(0.2, fy) * step(fy, 0.78);
  float slab = step(fy, 0.12);
  float balcony = uKind > 0.5 && uKind < 1.5 ? step(0.78, fy) * step(fy, 0.92) : 0.0;
  float brick = uKind > 3.5 ? 0.08 * sin(vSkyWorld.y * 18.0) * sin(along * 9.0) : 0.0;
  float diagrid = uKind < 0.5 ? 0.04 * abs(sin((along + vSkyWorld.y) * 0.35)) : 0.0;
  vec3 glassTint = uKind < 1.5 ? vec3(0.18, 0.28, 0.34) : vec3(0.12, 0.12, 0.13);
  diffuseColor.rgb = mix(diffuseColor.rgb, glassTint, pane * wall * 0.55 * uDetail);
  diffuseColor.rgb *= 1.0 - slab * wall * 0.12 - balcony * wall * 0.08;
  diffuseColor.rgb += brick * wall + diagrid * wall;
  float lit = step(0.62, skyHash(vec2(floor(along / bayW), floor(vSkyWorld.y / floorH))));
  float night = pane * wall * lit * uNight;
  diffuseColor.rgb += vec3(1.0, 0.82, 0.52) * night * 0.15;
}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
{
  vec3 n = normalize(vSkyNormal);
  float wall = 1.0 - abs(n.y);
  float along = abs(n.x) > abs(n.z) ? vSkyWorld.z : vSkyWorld.x;
  float floorH = max(2.6, uFloorH);
  float bayW = max(1.8, uBayW);
  float fy = fract(vSkyWorld.y / floorH);
  float fx = fract(along / bayW);
  float pane = step(0.16, fx) * step(fx, 0.84) * step(0.2, fy) * step(fy, 0.78);
  float lit = step(0.62, skyHash(vec2(floor(along / bayW), floor(vSkyWorld.y / floorH))));
  totalEmissiveRadiance += vec3(1.0, 0.84, 0.55) * pane * wall * lit * uNight;
}`,
      );
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => `skyline-facade-${kind}-${quality}`;
  return material;
}

export function setFacadeNight(material: THREE.Material, timeOfDay: TimeOfDay): void {
  const facade = material as FacadeMaterial;
  if (!facade.userData?.skylineFacade) return;
  const night = timeOfDay === "night" ? 1.15 : timeOfDay === "dusk" ? 0.45 : 0.04;
  facade.userData.nightBoost = night;
  facade.emissiveIntensity = timeOfDay === "night" ? 0.85 : timeOfDay === "dusk" ? 0.28 : 0.03;
  const shader = facade.userData.shader as { uniforms?: { uNight?: { value: number } } } | undefined;
  if (shader?.uniforms?.uNight) shader.uniforms.uNight.value = night;
}

