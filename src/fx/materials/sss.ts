import type * as THREE from "three";
import { uniformsOf } from "./shader";
import { LEAF_FORWARD, LEAF_FORWARD_POWER, LEAF_TINT, sssApplies } from "./translucency";

export { LEAF_FORWARD, LEAF_FORWARD_POWER, LEAF_TINT, SSS_SURFACES, sssApplies } from "./translucency";

/** Metres of a tree's own crown that light is allowed to cross. Buildings further up the ray still block it. */
export const CROWN_REACH = 4.5;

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
 * What FRAGMENT_SSS adds for one light, as a share of the leaf colour lit head on.
 * normalDotLight is for the side facing the camera, viewDotLight is the direction to the camera against the one to the sun.
 */
export function leafGlow(normalDotLight: number, viewDotLight: number, thickness: number, lit = 1): [number, number, number] {
  const behind = Math.min(1, Math.max(0, 0.2 - normalDotLight * 0.8));
  const forward = 0.35 + LEAF_FORWARD * Math.max(0, -viewDotLight) ** LEAF_FORWARD_POWER;
  const amount = Math.exp(-Math.max(0.04, thickness) * 2.4) * behind * forward * lit;
  return [LEAF_TINT[0] * amount, LEAF_TINT[1] * amount, LEAF_TINT[2] * amount];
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
  if (timeOfDay === "dusk") return Math.min(1, Math.max(0, (sunIntensity - 0.4) / 0.5)) * 0.72;
  return Math.min(1, Math.max(0, (sunIntensity - 0.4) / 0.7));
}

export function enableSss(material: THREE.Material, surface: string, on: boolean): void {
  const uniforms = uniformsOf(material);
  if (!uniforms) return;
  uniforms.uSss.value = on && sssApplies(surface) ? 1 : 0;
  uniforms.uThickness.value = thicknessFor(surface);
}
