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
  state.amount = clamp01(state.amount + dt * (0.028 + speed * 0.07) * weatherBoost * wet);
  return state.amount;
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const a = hash2(x0, y0);
  const b = hash2(x0 + 1, y0);
  const c = hash2(x0, y0 + 1);
  const d = hash2(x0 + 1, y0 + 1);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function crackAmount(worldX: number, worldZ: number): number {
  const ridge = Math.abs(noise(worldX * 0.85, worldZ * 0.85) - 0.5);
  return clamp01(1 - Math.min(1, Math.max(0, (ridge - 0.012) / 0.033)));
}

export function patchAmount(worldX: number, worldZ: number): number {
  const cellX = Math.floor(worldX * 0.085);
  const cellZ = Math.floor(worldZ * 0.085);
  const id = hash2(cellX, cellZ);
  const localX = worldX * 0.085 - cellX - 0.5;
  const localZ = worldZ * 0.085 - cellZ - 0.5;
  const box = Math.abs(localX) <= 0.28 + id * 0.12 && Math.abs(localZ) <= 0.18 + hash2(cellX + 3.1, cellZ) * 0.16;
  return box && id > 0.72 ? 1 : 0;
}

export function oilAmount(worldX: number, worldZ: number): number {
  const n = noise(worldX * 0.22 + 4, worldZ * 0.22 + 4);
  return clamp01((n - 0.62) / 0.2);
}

export function wornPaintAmount(worldX: number, worldZ: number): number {
  return clamp01((noise(worldX * 0.55, worldZ * 0.55) - 0.38) / 0.4);
}

export function racingLineDarkness(worldX: number, worldZ: number): number {
  const streak = Math.abs(noise(worldX * 0.05, worldZ * 0.28) - 0.5);
  const center = Math.exp(-worldX * worldX * 0.02);
  return clamp01((1 - Math.min(1, streak / 0.16)) * 0.35 * (0.55 + 0.45 * center));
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
