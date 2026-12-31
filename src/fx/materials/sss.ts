import type * as THREE from "three";
import { uniformsOf } from "./shader";

export const SSS_SURFACES = ["foliage", "snow", "skin", "fabric", "plastic"] as const;

export function sssApplies(surface: string): boolean {
  return (SSS_SURFACES as readonly string[]).includes(surface);
}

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
