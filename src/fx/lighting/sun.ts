import type { LightingTimeOfDay, LightingWeather } from "./types";

/** Downtown Toronto, degrees. Matches the baked city origin. */
export const TORONTO_LAT = 43.6453;
export const TORONTO_LON = -79.3806;

export interface SunAngles {
  /** Elevation above the horizon, radians. Negative at night. */
  elevation: number;
  /** Azimuth clockwise from north, radians. 0 = north, PI/2 = east. */
  azimuth: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Plausible Toronto sun angles for the game times.
 * Morning is 07:31 EDT around the solstice, in the east-northeast. Day is late morning, dusk is golden hour in the west, night is a dim moon.
 * +x east, +y up, +z north.
 */
export function sunAnglesFor(timeOfDay: LightingTimeOfDay): SunAngles {
  if (timeOfDay === "dusk") {
    return { elevation: (8.5 * Math.PI) / 180, azimuth: (248 * Math.PI) / 180 };
  }
  if (timeOfDay === "night") {
    return { elevation: (-12 * Math.PI) / 180, azimuth: (310 * Math.PI) / 180 };
  }
  if (timeOfDay === "morning") {
    return { elevation: (19 * Math.PI) / 180, azimuth: (78 * Math.PI) / 180 };
  }
  return { elevation: (52 * Math.PI) / 180, azimuth: (148 * Math.PI) / 180 };
}

function directionFrom(elevation: number, azimuth: number): Vec3 {
  const ce = Math.cos(elevation);
  return {
    x: Math.sin(azimuth) * ce,
    y: Math.sin(elevation),
    z: Math.cos(azimuth) * ce,
  };
}

/** Unit vector pointing from the ground toward the sun, including below the horizon at night. */
export function skySunDirectionFor(timeOfDay: LightingTimeOfDay): Vec3 {
  const { elevation, azimuth } = sunAnglesFor(timeOfDay);
  return directionFrom(elevation, azimuth);
}

/** Unit vector pointing from the ground toward the sun, or a dim moon at night. */
export function sunDirectionFor(timeOfDay: LightingTimeOfDay): Vec3 {
  if (timeOfDay === "night") return directionFrom((28 * Math.PI) / 180, (40 * Math.PI) / 180);
  return skySunDirectionFor(timeOfDay);
}

export function weatherClouds(weather: LightingWeather): { coverage: number; density: number; overcast: number } {
  if (weather === "rain") return { coverage: 0.86, density: 0.78, overcast: 1 };
  if (weather === "snow") return { coverage: 0.74, density: 0.7, overcast: 0.85 };
  return { coverage: 0.38, density: 0.42, overcast: 0 };
}

export function skyExposureScale(timeOfDay: LightingTimeOfDay, weather: LightingWeather): number {
  const clouds = weatherClouds(weather);
  const time = timeOfDay === "night" ? 0.22 : timeOfDay === "dusk" ? 0.62 : 1;
  return time * (1 - clouds.overcast * 0.28);
}
