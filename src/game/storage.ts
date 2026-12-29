import { isTimeOfDay, isWeather, type TimeOfDay, type Weather } from "../sim/conditions";

export type Difficulty = "easy" | "medium" | "hard";
export type GraphicsQuality = "low" | "medium" | "high";

export interface ControlSettings {
  steerSensitivity: number;
  throttleKey: string;
  brakeKey: string;
  leftKey: string;
  rightKey: string;
}

export interface GameSettings {
  abs: boolean;
  tractionControl: boolean;
  stabilityControl: boolean;
  graphics: GraphicsQuality;
  difficulty: Difficulty;
  laps: number;
  carId: string;
  circuitId: string;
  controls: ControlSettings;
  weather: Weather;
  timeOfDay: TimeOfDay;
  weatherEffects: boolean;
  tires: boolean;
  fuel: boolean;
  drafting: boolean;
  damage: boolean;
  masterVolume: number;
  engineVolume: number;
  effectsVolume: number;
}

export interface GhostSample {
  t: number;
  x: number;
  z: number;
  yaw: number;
}

export interface BestLap {
  time: number;
  carId: string;
  ghost: GhostSample[];
}

export interface SaveData {
  version: 1;
  settings: GameSettings;
  bestLaps: Record<string, BestLap>;
}

export const DEFAULT_SETTINGS: GameSettings = {
  abs: true,
  tractionControl: true,
  stabilityControl: true,
  graphics: "high",
  difficulty: "medium",
  laps: 2,
  carId: "harbor-gt",
  circuitId: "financial-loop",
  controls: {
    steerSensitivity: 1,
    throttleKey: "KeyW",
    brakeKey: "KeyS",
    leftKey: "KeyA",
    rightKey: "KeyD",
  },
  weather: "dry",
  timeOfDay: "day",
  weatherEffects: true,
  tires: true,
  fuel: true,
  drafting: true,
  damage: true,
  masterVolume: 0.8,
  engineVolume: 0.7,
  effectsVolume: 0.65,
};

export function defaultSave(): SaveData {
  return { version: 1, settings: structuredClone(DEFAULT_SETTINGS), bestLaps: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readControls(value: unknown): ControlSettings {
  const fallback = DEFAULT_SETTINGS.controls;
  if (!isRecord(value)) return { ...fallback };
  const sensitivity = typeof value.steerSensitivity === "number" && Number.isFinite(value.steerSensitivity)
    ? Math.min(1.6, Math.max(0.4, value.steerSensitivity))
    : fallback.steerSensitivity;
  return {
    steerSensitivity: sensitivity,
    throttleKey: typeof value.throttleKey === "string" ? value.throttleKey : fallback.throttleKey,
    brakeKey: typeof value.brakeKey === "string" ? value.brakeKey : fallback.brakeKey,
    leftKey: typeof value.leftKey === "string" ? value.leftKey : fallback.leftKey,
    rightKey: typeof value.rightKey === "string" ? value.rightKey : fallback.rightKey,
  };
}

function readSettings(value: unknown): GameSettings {
  const fallback = DEFAULT_SETTINGS;
  if (!isRecord(value)) return structuredClone(fallback);
  const difficulty = value.difficulty === "easy" || value.difficulty === "hard" || value.difficulty === "medium"
    ? value.difficulty
    : fallback.difficulty;
  const graphics = value.graphics === "low" || value.graphics === "medium" || value.graphics === "high"
    ? value.graphics
    : fallback.graphics;
  const laps = typeof value.laps === "number" && Number.isFinite(value.laps)
    ? Math.min(5, Math.max(1, Math.round(value.laps)))
    : fallback.laps;
  const volume = (raw: unknown, fallbackVolume: number) =>
    typeof raw === "number" && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : fallbackVolume;
  return {
    abs: typeof value.abs === "boolean" ? value.abs : fallback.abs,
    tractionControl: typeof value.tractionControl === "boolean" ? value.tractionControl : fallback.tractionControl,
    stabilityControl: typeof value.stabilityControl === "boolean" ? value.stabilityControl : fallback.stabilityControl,
    graphics,
    difficulty,
    laps,
    carId: typeof value.carId === "string" ? value.carId : fallback.carId,
    circuitId: typeof value.circuitId === "string" ? value.circuitId : fallback.circuitId,
    controls: readControls(value.controls),
    weather: isWeather(value.weather) ? value.weather : fallback.weather,
    timeOfDay: isTimeOfDay(value.timeOfDay) ? value.timeOfDay : fallback.timeOfDay,
    weatherEffects: typeof value.weatherEffects === "boolean" ? value.weatherEffects : fallback.weatherEffects,
    tires: typeof value.tires === "boolean" ? value.tires : fallback.tires,
    fuel: typeof value.fuel === "boolean" ? value.fuel : fallback.fuel,
    drafting: typeof value.drafting === "boolean" ? value.drafting : fallback.drafting,
    damage: typeof value.damage === "boolean" ? value.damage : fallback.damage,
    masterVolume: volume(value.masterVolume, fallback.masterVolume),
    engineVolume: volume(value.engineVolume, fallback.engineVolume),
    effectsVolume: volume(value.effectsVolume, fallback.effectsVolume),
  };
}

function readGhost(value: unknown): GhostSample[] {
  if (!Array.isArray(value)) return [];
  const ghost: GhostSample[] = [];
  for (const sample of value) {
    if (!isRecord(sample)) continue;
    if (
      typeof sample.t === "number" &&
      typeof sample.x === "number" &&
      typeof sample.z === "number" &&
      typeof sample.yaw === "number" &&
      Number.isFinite(sample.t + sample.x + sample.z + sample.yaw)
    ) {
      ghost.push({ t: sample.t, x: sample.x, z: sample.z, yaw: sample.yaw });
    }
  }
  return ghost;
}

export function parseSave(raw: string | null): SaveData {
  if (!raw) return defaultSave();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return defaultSave();
    const bestLaps: Record<string, BestLap> = {};
    if (isRecord(parsed.bestLaps)) {
      for (const [key, value] of Object.entries(parsed.bestLaps)) {
        if (!isRecord(value) || typeof value.time !== "number" || !Number.isFinite(value.time) || value.time <= 0) continue;
        bestLaps[key] = {
          time: value.time,
          carId: typeof value.carId === "string" ? value.carId : DEFAULT_SETTINGS.carId,
          ghost: readGhost(value.ghost),
        };
      }
    }
    return { version: 1, settings: readSettings(parsed.settings), bestLaps };
  } catch {
    return defaultSave();
  }
}

export function serializeSave(data: SaveData): string {
  return JSON.stringify(data);
}

export const SAVE_KEY = "toronto-sky-race-v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadSave(storage: StorageLike | null): SaveData {
  if (!storage) return defaultSave();
  try {
    return parseSave(storage.getItem(SAVE_KEY));
  } catch {
    return defaultSave();
  }
}

export function writeSave(storage: StorageLike | null, data: SaveData): void {
  if (!storage) return;
  try {
    storage.setItem(SAVE_KEY, serializeSave(data));
  } catch {
    // Storage can be blocked. The race still runs with in-memory settings.
  }
}

export function bestLapKey(circuitId: string, carId: string): string {
  return `${circuitId}:${carId}`;
}
