import type { GradeLook, Quality, TimeOfDay, Weather } from "./types";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function softThreshold(brightness: number, threshold: number, knee: number): number {
  const k = Math.max(knee, 1e-4);
  let soft = brightness - threshold + k;
  soft = clamp(soft, 0, 2 * k);
  soft = (soft * soft) / (4 * k);
  return Math.max(soft, brightness - threshold);
}

export function karisWeight(r: number, g: number, b: number): number {
  return 1 / (1 + luminance(r, g, b));
}

export function linearToSrgb(c: number): number {
  const x = clamp(c, 0, 1);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

export function srgbToLinear(c: number): number {
  const x = clamp(c, 0, 1);
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

function rrtAndOdtFit(x: number): number {
  const a = x * (x + 0.0245786) - 0.000090537;
  const b = x * (0.983729 * x + 0.432951) + 0.238081;
  return a / b;
}

export function acesFilmic(r: number, g: number, b: number, exposure: number): [number, number, number] {
  const scale = exposure / 0.6;
  let rr = r * scale;
  let gg = g * scale;
  let bb = b * scale;
  const ir = 0.59719 * rr + 0.35458 * gg + 0.04823 * bb;
  const ig = 0.076 * rr + 0.90834 * gg + 0.01566 * bb;
  const ib = 0.0284 * rr + 0.13383 * gg + 0.83777 * bb;
  rr = rrtAndOdtFit(ir);
  gg = rrtAndOdtFit(ig);
  bb = rrtAndOdtFit(ib);
  const or = 1.60475 * rr - 0.53108 * gg - 0.07367 * bb;
  const og = -0.10208 * rr + 1.10813 * gg - 0.00605 * bb;
  const ob = -0.00327 * rr - 0.07276 * gg + 1.07602 * bb;
  return [clamp(or, 0, 1), clamp(og, 0, 1), clamp(ob, 0, 1)];
}

export function adaptExposure(current: number, target: number, dt: number, tau: number): number {
  const t = 1 - Math.exp(-Math.max(dt, 0) / Math.max(tau, 1e-3));
  return lerp(current, target, t);
}

export function targetExposure(avgLuma: number, key = 0.18): number {
  const luma = Math.max(avgLuma, 1e-4);
  return clamp(key / luma, 0.62, 1.55);
}

export function circleOfConfusion(
  depth: number,
  focus: number,
  focalLength: number,
  fStop: number,
  filmSize: number,
): number {
  const s1 = Math.max(depth, 1e-3);
  const s2 = Math.max(focus, 1e-3);
  const f = Math.max(focalLength, 1e-4);
  const n = Math.max(fStop, 0.7);
  const coc = (Math.abs(s2 - s1) / s2) * ((f * f) / (n * Math.max(s1 - f, 1e-3)));
  return coc / Math.max(filmSize, 1e-4);
}

export function heightFogDensity(height: number, base: number, falloff: number): number {
  return base * Math.exp(-Math.max(height, 0) * falloff);
}

export function identityLutIndex(size: number, r: number, g: number, b: number): [number, number, number] {
  const max = size - 1;
  return [Math.round(r * max), Math.round(g * max), Math.round(b * max)];
}

export interface GradeParams {
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  saturation: number;
  contrast: number;
  temperature: number;
  tint: number;
}

export function gradeFor(time: TimeOfDay, weather: Weather, look: GradeLook): GradeParams {
  const dusk = time === "dusk";
  const night = time === "night";
  const rain = weather === "rain";
  const snow = weather === "snow";

  let params: GradeParams;
  if (night) {
    params = {
      lift: [0.01, 0.016, 0.03],
      gamma: [0.96, 0.98, 1.04],
      gain: [0.92, 0.96, 1.08],
      saturation: 0.92,
      contrast: 1.08,
      temperature: -0.08,
      tint: 0.02,
    };
  } else if (dusk) {
    params = {
      lift: [0.006, 0.01, 0.018],
      gamma: [1.0, 1.0, 1.02],
      gain: [1.03, 1.0, 0.98],
      saturation: 0.96,
      contrast: 1.05,
      temperature: 0.04,
      tint: 0.02,
    };
  } else if (rain) {
    params = {
      lift: [0.012, 0.014, 0.018],
      gamma: [0.98, 1.0, 1.03],
      gain: [0.94, 0.97, 1.02],
      saturation: 0.86,
      contrast: 0.96,
      temperature: -0.06,
      tint: 0.0,
    };
  } else if (snow) {
    params = {
      lift: [0.02, 0.022, 0.026],
      gamma: [1.02, 1.02, 1.04],
      gain: [1.02, 1.03, 1.06],
      saturation: 0.8,
      contrast: 0.94,
      temperature: -0.04,
      tint: 0.01,
    };
  } else {
    params = {
      lift: [0.008, 0.008, 0.01],
      gamma: [1.0, 1.0, 1.0],
      gain: [1.04, 1.02, 0.98],
      saturation: 1.1,
      contrast: 1.06,
      temperature: 0.02,
      tint: 0.0,
    };
  }

  if (look === "natural") {
    params.saturation = lerp(params.saturation, 1, 0.55);
    params.contrast = lerp(params.contrast, 1, 0.5);
    params.temperature *= 0.45;
  } else if (look === "vivid") {
    params.saturation *= 1.16;
    params.contrast *= 1.08;
    params.gain = [params.gain[0] * 1.03, params.gain[1] * 1.02, params.gain[2] * 1.01];
  } else {
    params.contrast *= 1.04;
    params.saturation *= 1.03;
  }
  return params;
}

export function applyGradeRgb(
  r: number,
  g: number,
  b: number,
  params: GradeParams,
): [number, number, number] {
  const apply = (c: number, lift: number, gamma: number, gain: number) => {
    const lifted = c * gain + lift;
    return Math.pow(Math.max(lifted, 0), 1 / Math.max(gamma, 0.2));
  };
  let rr = apply(r, params.lift[0], params.gamma[0], params.gain[0]);
  let gg = apply(g, params.lift[1], params.gamma[1], params.gain[1]);
  let bb = apply(b, params.lift[2], params.gamma[2], params.gain[2]);
  rr += params.temperature * 0.08;
  bb -= params.temperature * 0.08;
  gg += params.tint * 0.05;
  const luma = luminance(rr, gg, bb);
  rr = luma + (rr - luma) * params.saturation;
  gg = luma + (gg - luma) * params.saturation;
  bb = luma + (bb - luma) * params.saturation;
  const contrast = (c: number) => (c - 0.5) * params.contrast + 0.5;
  return [clamp(contrast(rr), 0, 1), clamp(contrast(gg), 0, 1), clamp(contrast(bb), 0, 1)];
}

export function buildLut(size: number, params: GradeParams | null): Float32Array {
  const data = new Float32Array(size * size * size * 4);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const rr = r / (size - 1);
        const gg = g / (size - 1);
        const bb = b / (size - 1);
        const graded = params ? applyGradeRgb(rr, gg, bb, params) : [rr, gg, bb];
        data[i++] = graded[0]!;
        data[i++] = graded[1]!;
        data[i++] = graded[2]!;
        data[i++] = 1;
      }
    }
  }
  return data;
}

export function sampleLut(data: Float32Array, size: number, r: number, g: number, b: number): [number, number, number] {
  const max = size - 1;
  const rf = clamp(r, 0, 1) * max;
  const gf = clamp(g, 0, 1) * max;
  const bf = clamp(b, 0, 1) * max;
  const r0 = Math.floor(rf);
  const g0 = Math.floor(gf);
  const b0 = Math.floor(bf);
  const r1 = Math.min(r0 + 1, max);
  const g1 = Math.min(g0 + 1, max);
  const b1 = Math.min(b0 + 1, max);
  const rt = rf - r0;
  const gt = gf - g0;
  const bt = bf - b0;
  const at = (ri: number, gi: number, bi: number, c: number) => data[((bi * size + gi) * size + ri) * 4 + c] ?? 0;
  const lerp3 = (c: number) => {
    const c00 = lerp(at(r0, g0, b0, c), at(r1, g0, b0, c), rt);
    const c10 = lerp(at(r0, g1, b0, c), at(r1, g1, b0, c), rt);
    const c01 = lerp(at(r0, g0, b1, c), at(r1, g0, b1, c), rt);
    const c11 = lerp(at(r0, g1, b1, c), at(r1, g1, b1, c), rt);
    return lerp(lerp(c00, c10, gt), lerp(c01, c11, gt), bt);
  };
  return [lerp3(0), lerp3(1), lerp3(2)];
}

export function bloomTune(time: TimeOfDay, weather: Weather): { threshold: number; intensity: number; radius: number } {
  if (time === "night") {
    return { threshold: 1.08, intensity: weather === "rain" ? 0.72 : 0.54, radius: 0.92 };
  }
  if (time === "dusk") {
    return { threshold: 1.16, intensity: weather === "rain" ? 0.58 : 0.42, radius: 0.86 };
  }
  if (weather === "rain") return { threshold: 1.22, intensity: 0.3, radius: 0.8 };
  if (weather === "snow") return { threshold: 1.28, intensity: 0.24, radius: 0.76 };
  return { threshold: 1.38, intensity: 0.14, radius: 0.7 };
}

export function haloFalloff(radius: number, sigma: number): number {
  const s = Math.max(sigma, 1e-3);
  return Math.exp(-(radius * radius) / (2 * s * s));
}

export function preserveHue(r: number, g: number, b: number, scale: number): [number, number, number] {
  return [r * scale, g * scale, b * scale];
}

export function hdrEmitterBoost(
  kind: "window" | "lamp" | "signal" | "head" | "tail" | "sign" | "tower" | "emissive",
  time: TimeOfDay,
  weather: Weather,
): number {
  const night = time === "night";
  const dusk = time === "dusk";
  const rain = weather === "rain";
  if (kind === "window") return night ? 2.35 : dusk ? 1.7 : rain ? 1.15 : 1.0;
  if (kind === "lamp") return night ? (rain ? 5.4 : 4.4) : dusk ? 3.1 : rain ? 2.0 : 1.15;
  if (kind === "signal") return night ? 4.2 : dusk ? 3.0 : 2.1;
  if (kind === "head") return night ? (rain ? 5.6 : 4.6) : dusk ? 3.2 : rain ? 2.4 : 1.25;
  if (kind === "tail") return night ? 6.2 : dusk ? 4.2 : 2.8;
  if (kind === "sign") return night ? 2.6 : dusk ? 1.9 : 1.05;
  if (kind === "tower") return night ? 5.2 : dusk ? 3.4 : 1.3;
  return night ? 3.2 : dusk ? 2.2 : 1.3;
}

export function volumeTune(time: TimeOfDay, weather: Weather, wetness: number): {
  fog: number;
  shafts: number;
  cones: number;
  aerial: number;
} {
  const rainBoost = weather === "rain" ? 1.45 + wetness * 0.4 : 1;
  const snowBoost = weather === "snow" ? 1.25 : 1;
  if (time === "night") {
    return { fog: 0.007 * rainBoost * snowBoost, shafts: 0.05, cones: 0.42 * rainBoost, aerial: 0.28 };
  }
  if (time === "dusk") {
    return { fog: 0.004 * rainBoost, shafts: 0.16, cones: 0.18 * rainBoost, aerial: 0.26 };
  }
  if (weather !== "dry") {
    return { fog: 0.008 * rainBoost * snowBoost, shafts: 0.12, cones: 0.1, aerial: 0.42 };
  }
  return { fog: 0.0016, shafts: 0.18, cones: 0.02, aerial: 0.16 };
}

export function dofTune(quality: Quality, driving: boolean, cinematic: boolean): { fStop: number; focal: number } {
  if (!cinematic && driving) return { fStop: 11, focal: 0.035 };
  if (quality === "low") return { fStop: cinematic ? 2.8 : 5.6, focal: 0.04 };
  return { fStop: cinematic ? 1.8 : 4.0, focal: 0.045 };
}
