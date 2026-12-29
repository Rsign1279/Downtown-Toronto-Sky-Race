import type * as THREE from "three";
import { clamp01 } from "./noise";
import { uniformsOf } from "./shader";
import type { Quality } from "./types";

export interface DirtState {
  amount: number;
}

export function createDirtState(): DirtState {
  return { amount: 0 };
}

export function resetDirt(state: DirtState): void {
  state.amount = 0;
}

export function dirtAmount(state: DirtState): number {
  return state.amount;
}

export function stepDirt(
  state: DirtState,
  dt: number,
  speedKmh: number,
  weather: "dry" | "rain" | "snow",
  wetness: number,
  enabled: boolean,
): number {
  if (!enabled) {
    state.amount = 0;
    return 0;
  }
  const weatherBoost = weather === "rain" ? 1.55 : weather === "snow" ? 1.35 : 1;
  const speed = clamp01(speedKmh / 140);
  const wet = 0.65 + wetness * 0.7;
  state.amount = clamp01(state.amount + dt * (0.012 + speed * 0.045) * weatherBoost * wet);
  return state.amount;
}

export function racingLineDarkness(worldX: number, worldZ: number): number {
  const lane = Math.abs(worldX);
  const along = 0.55 + 0.45 * Math.sin(worldZ * 0.08);
  return clamp01(Math.exp(-lane * lane * 0.08) * 0.35 * along);
}

export function imperfectionCost(quality: Quality): { shaderOctaves: number } {
  if (quality === "low") return { shaderOctaves: 2 };
  if (quality === "medium") return { shaderOctaves: 3 };
  return { shaderOctaves: 4 };
}

export function applyDirtToMaterial(material: THREE.Material, dirt: number): void {
  const uniforms = uniformsOf(material);
  if (uniforms) uniforms.uDirt.value = dirt;
}
