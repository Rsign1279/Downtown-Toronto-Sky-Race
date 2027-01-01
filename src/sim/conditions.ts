export type Weather = "dry" | "rain" | "snow";
export type TimeOfDay = "morning" | "day" | "dusk" | "night";

export interface SimFeatures {
  weather: boolean;
  tires: boolean;
  fuel: boolean;
  drafting: boolean;
  damage: boolean;
}

export interface TrackState {
  weather: Weather;
  wetness: number;
  snowCover: number;
}

export const FEATURES_OFF: SimFeatures = {
  weather: false,
  tires: false,
  fuel: false,
  drafting: false,
  damage: false,
};

export const FEATURES_ON: SimFeatures = {
  weather: true,
  tires: true,
  fuel: true,
  drafting: true,
  damage: true,
};

export const OPTIMAL_TIRE_C = 86;
export const COLD_TIRE_C = 28;
export const FUEL_FRACTION = 0.034;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function defaultTrack(weather: Weather = "dry"): TrackState {
  if (weather === "rain") return { weather, wetness: 0.42, snowCover: 0 };
  if (weather === "snow") return { weather, wetness: 0.28, snowCover: 0.62 };
  return { weather: "dry", wetness: 0, snowCover: 0 };
}

export function stepTrack(track: TrackState, dt: number): TrackState {
  const next = { ...track };
  if (track.weather === "rain") {
    next.wetness = clamp01(track.wetness + dt * 0.085);
    next.snowCover = clamp01(track.snowCover - dt * 0.05);
  } else if (track.weather === "snow") {
    next.snowCover = clamp01(track.snowCover + dt * 0.06);
    next.wetness = clamp01(track.wetness + dt * 0.02);
  } else {
    next.wetness = clamp01(track.wetness - dt * 0.035);
    next.snowCover = clamp01(track.snowCover - dt * 0.028);
  }
  return next;
}

export function weatherGrip(track: TrackState): number {
  const wetLoss = 0.34 * track.wetness * (1 - 0.55 * track.snowCover);
  const snowLoss = 0.4 * track.snowCover;
  return Math.max(0.4, 1 - wetLoss - snowLoss);
}

export function weatherRolling(track: TrackState): number {
  return 1 + 0.35 * track.wetness + 1.15 * track.snowCover;
}

export function weatherBrakeScale(track: TrackState): number {
  return weatherGrip(track);
}

export function aiSpeedScale(track: TrackState): number {
  return Math.max(0.58, 0.98 * weatherGrip(track) + 0.02);
}

export function sprayAmount(track: TrackState, speedMs: number): number {
  if (speedMs < 6) return 0;
  const wet = Math.max(track.wetness, track.snowCover * 0.55);
  return clamp01(wet * Math.min(1, (speedMs - 6) / 22));
}

export function tireGripFactor(tempC: number, wear: number): number {
  const cold = clamp01((tempC - 22) / (OPTIMAL_TIRE_C - 22));
  const coldGrip = 0.84 + 0.16 * cold;
  const hot = tempC > 112 ? clamp01((tempC - 112) / 40) : 0;
  const hotGrip = 1 - 0.12 * hot;
  const wearGrip = 1 - 0.3 * clamp01(wear);
  return Math.max(0.45, coldGrip * hotGrip * wearGrip);
}

export function fuelCapacityKg(dryMass: number): number {
  return dryMass * FUEL_FRACTION;
}

export function fuelPower(fuelKg: number): number {
  if (fuelKg <= 0.02) return 0;
  if (fuelKg < 1.2) return fuelKg / 1.2;
  return 1;
}

export function damagePower(damage: number): number {
  return 1 - 0.42 * clamp01(damage);
}

export function damageSteer(damage: number): number {
  return 1 - 0.22 * clamp01(damage);
}

export function damageGrip(damage: number): number {
  return 1 - 0.16 * clamp01(damage);
}

export function draftStrength(
  selfX: number,
  selfZ: number,
  selfYaw: number,
  otherX: number,
  otherZ: number,
): number {
  const dx = otherX - selfX;
  const dz = otherZ - selfZ;
  const forward = dx * Math.sin(selfYaw) + dz * Math.cos(selfYaw);
  const lateral = dx * Math.cos(selfYaw) - dz * Math.sin(selfYaw);
  if (forward < 3.2 || forward > 20 || Math.abs(lateral) > 2.3) return 0;
  const along = 1 - (forward - 3.2) / 16.8;
  const side = 1 - Math.abs(lateral) / 2.3;
  return clamp01(along * side);
}

export function draftDragScale(draft: number): number {
  return 1 - 0.34 * clamp01(draft);
}

export function impactDamage(closingSpeed: number): number {
  if (closingSpeed < 5.5) return 0;
  return clamp01((closingSpeed - 5.5) / 28);
}

/** Morning and day are bright enough to drive without headlights unless the weather closes in. */
export function headlightsNeeded(time: TimeOfDay, weather: Weather): boolean {
  return time === "dusk" || time === "night" || weather !== "dry";
}

export interface LightingState {
  sky: number;
  fog: number;
  sunColor: number;
  sunIntensity: number;
  hemiIntensity: number;
  sunHeight: number;
  windowGlow: number;
  streetGlow: number;
  headlight: number;
}

export function lightingFor(time: TimeOfDay, weather: Weather): LightingState {
  const overcast = weather === "dry" ? 1 : weather === "rain" ? 0.72 : 0.8;
  if (time === "night") {
    return {
      sky: weather === "snow" ? 0x1a2430 : 0x0b1220,
      fog: weather === "snow" ? 0x1c2834 : 0x0d1522,
      sunColor: 0x8ea4c8,
      sunIntensity: 0.28 * overcast,
      hemiIntensity: 0.62,
      sunHeight: 18,
      windowGlow: 0.85,
      streetGlow: 1,
      headlight: 1,
    };
  }
  if (time === "dusk") {
    return {
      sky: weather === "snow" ? 0xc9b7a4 : 0xd9895a,
      fog: weather === "rain" ? 0x8d6a58 : 0xc98462,
      sunColor: 0xffb477,
      sunIntensity: (weather === "dry" ? 1.2 : 0.45) * overcast,
      hemiIntensity: 0.48,
      sunHeight: 28,
      windowGlow: 0.42,
      streetGlow: 0.55,
      headlight: 0.7,
    };
  }
  if (time === "morning") {
    return {
      sky: weather === "snow" ? 0xd9dde2 : weather === "rain" ? 0x93a4b0 : 0xa9cce6,
      fog: weather === "snow" ? 0xd9dde2 : weather === "rain" ? 0x93a4b0 : 0xc6d8e4,
      sunColor: weather === "dry" ? 0xffdcae : 0xe9e6de,
      sunIntensity: weather === "dry" ? 1.72 : 0.8 * overcast,
      hemiIntensity: weather === "dry" ? 0.95 : 0.78,
      sunHeight: 78,
      windowGlow: 0.06,
      streetGlow: 0.08,
      headlight: weather === "dry" ? 0.15 : 0.45,
    };
  }
  return {
    sky: weather === "snow" ? 0xd5dde6 : weather === "rain" ? 0x8aa0b0 : 0x9ec4de,
    fog: weather === "snow" ? 0xd5dde6 : weather === "rain" ? 0x8aa0b0 : 0x9ec4de,
    sunColor: weather === "rain" ? 0xe7eef4 : 0xfff4e0,
    sunIntensity: weather === "dry" ? 1.35 : 0.85 * overcast,
    hemiIntensity: weather === "dry" ? 1.05 : 0.78,
    sunHeight: 120,
    windowGlow: 0.04,
    streetGlow: 0.08,
    headlight: weather === "dry" ? 0.15 : 0.45,
  };
}

export function isWeather(value: unknown): value is Weather {
  return value === "dry" || value === "rain" || value === "snow";
}

export function isTimeOfDay(value: unknown): value is TimeOfDay {
  return value === "morning" || value === "day" || value === "dusk" || value === "night";
}
