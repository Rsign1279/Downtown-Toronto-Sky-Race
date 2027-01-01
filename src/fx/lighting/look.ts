import type { LightingTimeOfDay, LightingWeather } from "./types";

export type Rgb = readonly [number, number, number];

/** Everything the sky, haze, and ambient light agree on for one time of day. Colours are linear radiance. */
export interface SkyLook {
  zenith: Rgb;
  /** About twenty degrees up. */
  middle: Rgb;
  /** The haze where the lake meets the sky. Fog uses the same colour, so the two never show an edge. */
  horizon: Rgb;
  /** Extra warmth low in the sky on the side the sun is on. */
  sunSide: Rgb;
  /** Glow close to the sun, and the strength of its disc. */
  glow: Rgb;
  disc: number;
  /** Cloud light: the sunlit part, the part lit by the sky, and the flat underside. */
  cloudSun: Rgb;
  cloudSky: Rgb;
  cloudBase: Rgb;
  /** What the ground sends back up, seen only by the environment map. */
  ground: Rgb;
  /** Strength of the environment map itself, and how far the scene turns it down. */
  envGain: number;
  environment: number;
  /** How strongly glass towers mirror the sky. */
  mirror: number;
  hemi: number;
  hemiSky: number;
  hemiGround: number;
}

/** How much of the sky's blue is taken out before it lights the street. Haze and pale walls do this outside. */
export const ENV_GREY = 0.66;

const MORNING: SkyLook = {
  zenith: [0.05, 0.16, 0.44],
  middle: [0.13, 0.31, 0.62],
  horizon: [0.29, 0.43, 0.59],
  sunSide: [0.34, 0.19, 0.045],
  glow: [0.7, 0.5, 0.28],
  disc: 26,
  cloudSun: [0.98, 0.76, 0.5],
  cloudSky: [0.32, 0.39, 0.5],
  cloudBase: [0.24, 0.28, 0.36],
  ground: [0.14, 0.13, 0.12],
  envGain: 4.0,
  environment: 0.24,
  mirror: 1.5,
  hemi: 0.55,
  hemiSky: 0xe4ecf6,
  hemiGround: 0x857a6c,
};

const DAY: SkyLook = {
  zenith: [0.045, 0.145, 0.43],
  middle: [0.11, 0.28, 0.62],
  horizon: [0.24, 0.41, 0.62],
  sunSide: [0.1, 0.07, 0.03],
  glow: [0.42, 0.38, 0.3],
  disc: 30,
  cloudSun: [0.98, 0.93, 0.85],
  cloudSky: [0.3, 0.36, 0.45],
  cloudBase: [0.2, 0.245, 0.32],
  ground: [0.16, 0.155, 0.145],
  envGain: 4.0,
  environment: 0.16,
  mirror: 1.5,
  hemi: 0.26,
  hemiSky: 0xeef3f8,
  hemiGround: 0x77736a,
};

const DUSK: SkyLook = {
  zenith: [0.035, 0.09, 0.25],
  middle: [0.12, 0.19, 0.34],
  horizon: [0.42, 0.325, 0.23],
  sunSide: [0.42, 0.17, 0.01],
  glow: [0.5, 0.23, 0.075],
  disc: 16,
  cloudSun: [0.85, 0.42, 0.19],
  cloudSky: [0.12, 0.14, 0.24],
  cloudBase: [0.15, 0.105, 0.135],
  ground: [0.09, 0.075, 0.07],
  envGain: 3.4,
  environment: 0.28,
  mirror: 1.5,
  hemi: 0.5,
  hemiSky: 0xb9c4e0,
  hemiGround: 0x6a5548,
};

const NIGHT: SkyLook = {
  zenith: [0.005, 0.0075, 0.014],
  middle: [0.011, 0.014, 0.022],
  horizon: [0.05, 0.046, 0.048],
  sunSide: [0, 0, 0],
  glow: [0, 0, 0],
  disc: 0,
  cloudSun: [0.006, 0.007, 0.01],
  cloudSky: [0.01, 0.0115, 0.016],
  cloudBase: [0.036, 0.032, 0.032],
  ground: [0.03, 0.024, 0.016],
  envGain: 2.4,
  environment: 0.5,
  mirror: 1,
  hemi: 0.14,
  hemiSky: 0x8c97ab,
  hemiGround: 0x5a4a36,
};

const DAY_RAIN: SkyLook = {
  ...DAY,
  zenith: [0.25, 0.28, 0.32],
  middle: [0.33, 0.37, 0.41],
  horizon: [0.43, 0.47, 0.51],
  sunSide: [0.02, 0.02, 0.015],
  glow: [0.05, 0.05, 0.05],
  disc: 0,
  cloudSun: [0.26, 0.26, 0.26],
  cloudSky: [0.44, 0.48, 0.53],
  cloudBase: [0.2, 0.225, 0.26],
  environment: 0.22,
  hemi: 0.42,
  hemiSky: 0xdfe5ea,
  envGain: 3.2,
};

const DAY_SNOW: SkyLook = {
  ...DAY_RAIN,
  zenith: [0.38, 0.41, 0.45],
  middle: [0.45, 0.48, 0.52],
  horizon: [0.55, 0.58, 0.62],
  cloudSky: [0.58, 0.61, 0.66],
  cloudBase: [0.33, 0.355, 0.39],
  environment: 0.2,
  hemi: 0.4,
};

const DUSK_RAIN: SkyLook = {
  ...DUSK,
  zenith: [0.12, 0.135, 0.175],
  middle: [0.17, 0.18, 0.215],
  horizon: [0.25, 0.25, 0.27],
  sunSide: [0.1, 0.045, 0.01],
  glow: [0.06, 0.04, 0.02],
  disc: 0,
  cloudSun: [0.2, 0.13, 0.09],
  cloudSky: [0.21, 0.215, 0.26],
  cloudBase: [0.115, 0.11, 0.13],
  environment: 0.3,
  hemi: 0.34,
};

const MORNING_RAIN: SkyLook = { ...DAY_RAIN, sunSide: [0.06, 0.045, 0.02], hemiSky: 0xdde2e6 };

/** Rain and snow hide the sun, so they share one sky per time of day. */
export function skyLookFor(time: LightingTimeOfDay, weather: LightingWeather): SkyLook {
  if (time === "night") {
    if (weather === "dry") return NIGHT;
    return {
      ...NIGHT,
      zenith: [0.011, 0.011, 0.014],
      middle: [0.016, 0.016, 0.019],
      horizon: [0.036, 0.034, 0.036],
      cloudSky: [0.013, 0.013, 0.016],
      cloudBase: [0.03, 0.026, 0.023],
    };
  }
  if (time === "dusk") return weather === "dry" ? DUSK : DUSK_RAIN;
  if (weather === "dry") return time === "morning" ? MORNING : DAY;
  if (weather === "snow") return DAY_SNOW;
  return time === "morning" ? MORNING_RAIN : DAY_RAIN;
}

/** The clear sky gradient by height, the same curve the dome shader draws. */
export function skyGradient(look: SkyLook, up: number): [number, number, number] {
  const y = Math.min(1, Math.max(0, up));
  const low = Math.exp(-y * 11);
  const high = 1 - Math.exp(-y * 2.6);
  return [0, 1, 2].map((i) => {
    const body = look.middle[i]! + (look.zenith[i]! - look.middle[i]!) * high;
    return body + (look.horizon[i]! - body) * low;
  }) as [number, number, number];
}
