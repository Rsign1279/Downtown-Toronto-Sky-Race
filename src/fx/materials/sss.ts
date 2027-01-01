import type * as THREE from "three";
import { uniformsOf } from "./shader";
import { LEAF_CORE, LEAF_FORWARD, LEAF_FORWARD_POWER, LEAF_RIM, LEAF_THROUGH, sssApplies } from "./translucency";

export { LEAF_CORE, LEAF_FORWARD, LEAF_FORWARD_POWER, LEAF_RIM, LEAF_THROUGH, LEAF_TINT, SSS_SURFACES, sssApplies } from "./translucency";

/**
 * Metres of leaves the light may cross: the tree's own crown and the next one or two in the row, which let sun through
 * between them. A building still blocks it, since the shadow map holds its sunny face, and that is further up the ray.
 */
export const CROWN_REACH = 30;

export function thicknessFor(surface: string): number {
  if (surface === "foliage") return 0.08;
  if (surface === "fabric") return 0.12;
  if (surface === "plastic") return 0.16;
  if (surface === "skin") return 0.28;
  if (surface === "snow") return 0.42;
  return 0.6;
}

export function transmission(thickness: number, backlight: number, occluded: boolean): number {
  if (occluded) return 0;
  if (backlight <= 0) return 0;
  const t = Math.max(0.04, thickness);
  return Math.exp(-t * 2.4) * Math.min(1, backlight);
}

/**
 * What FRAGMENT_SSS adds for one light, as an albedo: compare it with leaf colour times the light's cosine.
 * Every dot product uses the rounded crown normal: with the light, with the camera, and camera with light.
 */
export function leafGlow(
  normalDotLight: number,
  normalDotView: number,
  viewDotLight: number,
  thickness: number,
  lit = 1,
): [number, number, number] {
  const behind = Math.min(1, Math.max(0, 0.45 - normalDotLight * 0.6));
  const forward = LEAF_FORWARD * Math.max(0, -viewDotLight) ** LEAF_FORWARD_POWER;
  const thin = LEAF_CORE + LEAF_RIM * (1 - Math.min(1, Math.abs(normalDotView))) ** 2;
  const amount = Math.exp(-Math.max(0.04, thickness) * 2.4) * behind * forward * thin * lit;
  return [LEAF_THROUGH[0] * amount, LEAF_THROUGH[1] * amount, LEAF_THROUGH[2] * amount];
}

interface SunLight {
  isDirectionalLight?: boolean;
  visible: boolean;
  intensity: number;
  castShadow: boolean;
  shadow?: { camera: { near: number; far: number } };
}

/**
 * With shadow cascades the plain sun is switched off and the cascade lights shine instead,
 * so the gate has to look at whichever lights are really on.
 */
export function activeSun(scene: THREE.Scene, sun: THREE.DirectionalLight): { intensity: number; crownReach: number } {
  let light = sun as SunLight;
  for (const child of scene.children as unknown as SunLight[]) {
    if (child.isDirectionalLight && child.visible && child.intensity > (light.visible ? light.intensity : 0)) light = child;
  }
  const camera = light.shadow?.camera;
  const range = camera ? camera.far - camera.near : 1800;
  return { intensity: light.intensity, crownReach: CROWN_REACH / Math.max(1, range) };
}

export function sssGate(sunIntensity: number, timeOfDay: "morning" | "day" | "dusk" | "night"): number {
  if (timeOfDay === "night" || sunIntensity < 0.4) return 0;
  if (timeOfDay === "dusk") return Math.min(1, Math.max(0, (sunIntensity - 0.4) / 0.5)) * 0.95;
  return Math.min(1, Math.max(0, (sunIntensity - 0.4) / 0.7));
}

export function enableSss(material: THREE.Material, surface: string, on: boolean): void {
  const uniforms = uniformsOf(material);
  if (!uniforms) return;
  uniforms.uSss.value = on && sssApplies(surface) ? 1 : 0;
  uniforms.uThickness.value = thicknessFor(surface);
}
