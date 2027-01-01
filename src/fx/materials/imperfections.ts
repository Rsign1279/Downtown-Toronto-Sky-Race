import type * as THREE from "three";
import { clamp01 } from "./noise";
import { CRACK_MASK, GRID_ANGLE, MACRO_METERS, PAINT_LOSS, PATCH_CELL, PATCH_SHARE, ROAD_ROUGH, roadWearPixels, WEAR_METERS, WHEEL_POLISH, WHEEL_WIDTH } from "./roadWear";
import { laneCount, LANE_METERS } from "../../render/roadSpace";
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

const fract = (value: number) => value - Math.floor(value);

/** Same hash as fxCell in the road shader. */
function cellHash(x: number, y: number): [number, number, number, number] {
  let q = [fract(x * 0.1031), fract(y * 0.103), fract(x * 0.0973), fract(y * 0.1099)] as const;
  const [a, b, c, d] = q;
  const k = a * (d + 33.33) + b * (c + 33.33) + c * (a + 33.33) + d * (b + 33.33);
  q = [a + k, b + k, c + k, d + k];
  const [r, s, t, u] = q;
  return [fract((r + s) * t), fract((r + t) * s), fract((s + t) * u), fract((t + u) * r)];
}

const smooth = (low: number, high: number, value: number) => {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};

function wearAt(u: number, v: number, channel: number): number {
  const { size, data } = roadWearPixels();
  const x = Math.floor(fract(u) * size);
  const y = Math.floor(fract(v) * size);
  return data[(y * size + x) * 4 + channel]! / 255;
}

/** World metres turned to the street grid, the space the shader uses where streets cross. */
function gridSpace(worldX: number, worldZ: number): [number, number] {
  const c = Math.cos(GRID_ANGLE);
  const s = Math.sin(GRID_ANGLE);
  return [worldX * c + worldZ * s, worldZ * c - worldX * s];
}

const macroTone = (worldX: number, worldZ: number) => wearAt(worldX / MACRO_METERS, worldZ / MACRO_METERS, 3);

/** Open crack strength on ground without a street direction, as the low preset draws it. */
export function crackAmount(worldX: number, worldZ: number): number {
  const [along, across] = gridSpace(worldX, worldZ);
  const macro = macroTone(worldX, worldZ);
  const pair = Math.floor((across + 6.3) / LANE_METERS * 0.5);
  return wearAt(along / WEAR_METERS, across / WEAR_METERS, 0) * smooth(CRACK_MASK[0], CRACK_MASK[1], macro)
    * pavingAge(along, pair, 9, macro);
}

/** How overdue a run of paving is for resurfacing. Cracks follow it, so some blocks are clean and others are not. */
export function pavingAge(along: number, lanePair: number, row: number, macro = 0.5): number {
  const hash = cellHash(Math.floor(along / 87 + 0.31 * lanePair), row);
  return Math.min(1, Math.max(0.08, smooth(0.15, 0.75, hash[1]) + (0.5 - macro) * 1.2));
}

export interface UtilityCut {
  /** Centre and half size in street space, along then across. */
  centre: [number, number];
  size: [number, number];
  tone: number;
}

/** The utility cut in one stretch of one side of a street, or null. Strip is the width of that side. */
export function utilityCut(cellX: number, cellY: number, strip: number): UtilityCut | null {
  const h = cellHash(cellX + 17, cellY + 17);
  if (h[0] >= PATCH_SHARE) return null;
  const k = cellHash(cellX + 71, cellY + 71);
  const size: [number, number] = h[1] < 0.3
    ? [0.32 + k[0] * 0.3, strip * 0.5]
    : [0.7 + k[0] * k[0] * 4.6, Math.min(strip * 0.5, 0.45 + k[1] * 1.05)];
  const roomX = Math.max(0, PATCH_CELL * 0.5 - size[0] - 0.06);
  const roomY = Math.max(0, strip * 0.5 - size[1]);
  return {
    centre: [(cellX + 0.5) * PATCH_CELL + (k[2] * 2 - 1) * roomX, (cellY + 0.5) * strip + (k[3] * 2 - 1) * roomY],
    size,
    tone: h[3] < 0.6 ? 0.58 + h[2] * 0.18 : 1.14 + h[2] * 0.16,
  };
}

/** 1 inside a utility cut. Street space, metres along and across from the centre line. */
export function streetPatchAmount(along: number, across: number, halfWidth: number): number {
  const cut = utilityCut(Math.floor(along / PATCH_CELL), Math.floor(across / halfWidth), halfWidth);
  if (!cut) return 0;
  return Math.abs(along - cut.centre[0]) <= cut.size[0] && Math.abs(across - cut.centre[1]) <= cut.size[1] ? 1 : 0;
}

export function patchAmount(worldX: number, worldZ: number): number {
  const [along, across] = gridSpace(worldX, worldZ);
  return streetPatchAmount(along, across, 6.3);
}

export function oilAmount(worldX: number, worldZ: number): number {
  const n = noise(worldX * 0.22 + 4, worldZ * 0.22 + 4);
  return clamp01((n - 0.62) / 0.2);
}

/** Share of road paint lost to the stones below at mid stone height, away from traffic. */
export function wornPaintAmount(worldX: number, worldZ: number): number {
  const [along, across] = gridSpace(worldX, worldZ);
  const cloud = wearAt(along / WEAR_METERS, across / WEAR_METERS, 3);
  const flake = wearAt(along / 2.9, across / 2.9, 3);
  const loss = PAINT_LOSS[0] + PAINT_LOSS[1] * smooth(0.3, 0.66, cloud);
  const film = 0.92 + (smooth(loss - 0.16, loss + 0.16, flake * 0.62 + 0.5 * 0.38) - 0.92) * 0.92;
  return clamp01(1 - film * (1 - crackAmount(worldX, worldZ) * 0.9));
}

/** Roughness of plain dry asphalt across a street, without the noise on top. */
export function streetRoughness(across: number, halfWidth = LANE_METERS * 1.5): number {
  const { wheel, oil } = lanePosition(across, halfWidth);
  return ROAD_ROUGH - wheel * WHEEL_POLISH - oil * 0.14;
}

/** Distance from the middle of the lane, and where that puts the tyres and the oil drips. */
export function lanePosition(across: number, halfWidth: number): { inLane: number; wheel: number; oil: number } {
  if (Math.abs(across) > halfWidth) return { inLane: 0, wheel: 0, oil: 0 };
  const lanes = laneCount(halfWidth * 2);
  const width = (halfWidth * 2) / lanes;
  const inLane = (fract((across + halfWidth) / width) - 0.5) * width;
  const track = (Math.abs(inLane) - 0.83) / WHEEL_WIDTH;
  const drip = inLane / 0.36;
  return { inLane, wheel: Math.exp(-track * track), oil: Math.exp(-drip * drip) };
}

/** How much oil and, close to a stop line, rubber darkens the lane. Across is metres from the centre of the street. */
export function racingLineDarkness(across: number, toStopLine: number, halfWidth = LANE_METERS * 1.5): number {
  const { wheel, oil } = lanePosition(across, halfWidth);
  const rubber = wheel * (1 - smooth(1, 15, toStopLine));
  return clamp01(1 - (1 - oil * 0.32) * (1 - rubber * 0.5));
}

export interface RoadCost {
  /** Most texture reads one road pixel can make. */
  reads: number;
  /** Texture units the road needs, before shadows and reflections. */
  samplers: number;
  /** Relief from cracks and tar, which adds two reads. */
  crackRelief: boolean;
}

export function roadCost(quality: Quality): RoadCost {
  if (quality === "low") return { reads: 4, samplers: 3, crackRelief: false };
  if (quality === "medium") return { reads: 5, samplers: 3, crackRelief: false };
  return { reads: 7, samplers: 3, crackRelief: true };
}

export function applyDirtToMaterial(material: THREE.Material, dirt: number): void {
  const uniforms = uniformsOf(material);
  if (uniforms) uniforms.uDirt.value = dirt;
}
