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

/** Limits for eye adaptation. Night may not be lifted until it reads like day. */
export function exposureTune(time: TimeOfDay): { key: number; min: number; max: number } {
  if (time === "night") return { key: 0.14, min: 0.55, max: 0.85 };
  if (time === "dusk") return { key: 0.17, min: 0.7, max: 1.35 };
  return { key: 0.18, min: 0.7, max: 1.72 };
}

export const DOF_FILM_SIZE = 0.036;

export function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function signedCircleOfConfusion(
  depth: number,
  focus: number,
  focalLength: number,
  fStop: number,
  filmSize: number,
): number {
  const s1 = Math.max(finiteOr(depth, 1e-3), 1e-3);
  const s2 = Math.max(finiteOr(focus, 1e-3), 1e-3);
  const f = Math.max(finiteOr(focalLength, 1e-4), 1e-4);
  const n = Math.max(finiteOr(fStop, 0.7), 0.7);
  const film = Math.max(finiteOr(filmSize, DOF_FILM_SIZE), 1e-4);
  const coc = ((s1 - s2) / s2) * ((f * f) / (n * Math.max(s1 - f, 1e-3)));
  const signed = coc / film;
  return Number.isFinite(signed) ? signed : 0;
}

export function circleOfConfusion(
  depth: number,
  focus: number,
  focalLength: number,
  fStop: number,
  filmSize: number,
): number {
  return Math.abs(signedCircleOfConfusion(depth, focus, focalLength, fStop, filmSize));
}

export function cocBlurPixels(
  depth: number,
  focus: number,
  focalLength: number,
  fStop: number,
  filmSize: number,
  screenHeight: number,
  maxRadius: number,
): number {
  const coc = circleOfConfusion(depth, focus, focalLength, fStop, filmSize);
  const pixels = coc * Math.max(finiteOr(screenHeight, 1), 1);
  if (!Number.isFinite(pixels)) return 0;
  return clamp(pixels, 0, Math.max(finiteOr(maxRadius, 0), 0));
}

export function heightFogDensity(height: number, base: number, falloff: number): number {
  return base * Math.exp(-Math.max(height, 0) * falloff);
}

export function identityLutIndex(size: number, r: number, g: number, b: number): [number, number, number] {
  const max = size - 1;
  return [Math.round(r * max), Math.round(g * max), Math.round(b * max)];
}

export const LUT_SIZE = 32;

export interface GradeParams {
  film?: boolean;
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  saturation: number;
  contrast: number;
  temperature: number;
  tint: number;
  shadow: [number, number, number];
  highlight: [number, number, number];
}

// The film stock sets the split tones. Lighting changes the midtones and
// overcast conditions take precedence over direct sunlight.
function filmGrade(time: TimeOfDay, weather: Weather): GradeParams {
  const params: GradeParams = {
    film: true,
    lift: [0, 0, 0],
    gamma: [1, 1, 1],
    gain: [1, 1, 1],
    saturation: 1.02,
    contrast: 1,
    temperature: 0,
    tint: 0,
    shadow: [-0.006, 0.003, 0.005],
    highlight: [0.024, 0.007, -0.016],
  };
  if (weather === "rain") {
    params.temperature = -0.12;
    params.saturation = 0.91;
    params.gain = [0.94, 1, 1.05];
    params.highlight = [0.006, 0.008, 0.014];
  } else if (weather === "snow") {
    params.temperature = -0.08;
    params.saturation = 0.83;
    params.contrast = 0.96;
    params.gain = [0.98, 1.01, 1.06];
    params.highlight = [-0.005, 0.004, 0.012];
  } else if (time === "morning") {
    params.temperature = 0.09;
    params.gain = [1.04, 1.01, 0.97];
  } else if (time === "dusk") {
    params.temperature = 0.16;
    params.gain = [1.08, 1.02, 0.92];
    params.contrast = 0.94;
    params.highlight = [0.044, 0.014, -0.028];
  } else if (time === "blueHour") {
    params.temperature = -0.18;
    params.gain = [0.9, 0.98, 1.12];
  } else if (time === "night") {
    params.temperature = -0.1;
    params.gain = [0.94, 0.99, 1.08];
    params.saturation = 1.16;
    params.shadow = [-0.006, 0.002, 0.012];
    params.highlight = [0.04, 0.008, -0.024];
  }
  return params;
}

export function gradeFor(time: TimeOfDay, weather: Weather, look: GradeLook): GradeParams {
  if (look === "film") return filmGrade(time, weather);
  const dusk = time === "dusk";
  const night = time === "night";
  const rain = weather === "rain";
  const snow = weather === "snow";

  let params: GradeParams;
  if (night) {
    params = {
      lift: [0.002, 0.004, 0.009],
      gamma: [1.02, 1.0, 0.96],
      gain: [0.9, 0.96, 1.1],
      saturation: 0.98,
      contrast: 0.96,
      temperature: -0.1,
      tint: 0.01,
      shadow: [-0.02, 0.0, 0.05],
      highlight: [0.04, 0.02, -0.01],
    };
  } else if (dusk) {
    params = {
      lift: [0.016, 0.016, 0.022],
      gamma: [1.0, 1.0, 1.02],
      gain: [1.02, 1.0, 0.98],
      saturation: 1.02,
      contrast: 1.02,
      temperature: 0.035,
      tint: 0.0,
      shadow: [-0.015, 0.0, 0.028],
      highlight: [0.03, 0.012, -0.012],
    };
  } else if (rain) {
    params = {
      lift: [0.014, 0.016, 0.02],
      gamma: [1.0, 1.01, 1.03],
      gain: [0.96, 0.98, 1.02],
      saturation: 0.9,
      contrast: 0.94,
      temperature: -0.05,
      tint: 0.0,
      shadow: [-0.01, 0.0, 0.02],
      highlight: [0.0, 0.005, 0.01],
    };
  } else if (snow) {
    params = {
      lift: [0.022, 0.024, 0.028],
      gamma: [1.02, 1.02, 1.03],
      gain: [1.01, 1.02, 1.04],
      saturation: 0.84,
      contrast: 0.93,
      temperature: -0.03,
      tint: 0.01,
      shadow: [-0.005, 0.0, 0.015],
      highlight: [0.01, 0.01, 0.015],
    };
  } else {
    params = {
      lift: [0.004, 0.006, 0.01],
      gamma: [0.98, 1.0, 1.02],
      gain: [1.06, 1.03, 0.98],
      saturation: 1.08,
      contrast: 1.08,
      temperature: 0.02,
      tint: 0.0,
      shadow: [-0.008, 0.0, 0.016],
      highlight: [0.018, 0.008, -0.006],
    };
  }

  if (look === "natural") {
    params.saturation = lerp(params.saturation, 1, 0.7);
    params.contrast = lerp(params.contrast, 1, 0.65);
    params.temperature *= 0.35;
    params.shadow = [params.shadow[0] * 0.4, params.shadow[1] * 0.4, params.shadow[2] * 0.4];
    params.highlight = [params.highlight[0] * 0.4, params.highlight[1] * 0.4, params.highlight[2] * 0.4];
  } else if (look === "vivid") {
    params.saturation *= 1.14;
    params.contrast *= 1.06;
    params.gain = [params.gain[0] * 1.04, params.gain[1] * 1.02, params.gain[2] * 1.0];
    params.shadow = [params.shadow[0] * 1.25, params.shadow[1] * 1.25, params.shadow[2] * 1.25];
    params.highlight = [params.highlight[0] * 1.2, params.highlight[1] * 1.2, params.highlight[2] * 1.2];
  } else {
    params.contrast *= 1.03;
    params.saturation *= 1.04;
  }
  return params;
}

const FILM_BLACK = srgbToLinear(7 / 255);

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
  // Fade the split and white balance near black to keep the toe neutral.
  const weight = params.film ? clamp(luminance(r, g, b) / 0.18, 0, 1) : 1;
  rr += params.temperature * 0.08 * weight;
  bb -= params.temperature * 0.08 * weight;
  gg += params.tint * 0.05;
  let luma = luminance(rr, gg, bb);
  const shadowW = weight * (1 - clamp((luma - 0.12) / 0.4, 0, 1));
  const highW = clamp((luma - 0.48) / 0.42, 0, 1);
  rr += params.shadow[0] * shadowW + params.highlight[0] * highW;
  gg += params.shadow[1] * shadowW + params.highlight[1] * highW;
  bb += params.shadow[2] * shadowW + params.highlight[2] * highW;
  luma = luminance(rr, gg, bb);
  rr = luma + (rr - luma) * params.saturation;
  gg = luma + (gg - luma) * params.saturation;
  bb = luma + (bb - luma) * params.saturation;
  if (params.film) {
    // Contrast pivots around scene gray without offsetting black. Match
    // the shoulder slope at the knee to retain detail in bright clouds.
    const response = (c: number) => {
      const x = 0.18 * Math.pow(Math.max(c, 0) / 0.18, params.contrast);
      const y = x <= 0.76 ? x : 1 - 0.24 * Math.exp((0.76 - x) / 0.24);
      return lerp(FILM_BLACK, 1, y);
    };
    return [response(rr), response(gg), response(bb)];
  }
  // Contrast keeps the original pivot at 0.5 from the lower midtones up, so highlights stay
  // separated from the paint around them. Below the knee a power toe carries shadows down to
  // black instead of letting the straight line cross below zero and crush them.
  const knee = 0.12;
  const line = (c: number) => (c - 0.5) * params.contrast + 0.5;
  const contrast = (c: number) => {
    const x = Math.max(c, 0);
    if (x >= knee) return line(x);
    const atKnee = line(knee);
    return atKnee > 0 ? atKnee * Math.pow(x / knee, 0.8) : 0.18 * Math.pow(x / 0.18, params.contrast);
  };
  const shoulder = (c: number) => {
    const x = contrast(c);
    return x < 0.82 ? x : 0.82 + (1 - Math.exp(-(x - 0.82) * 2.4)) * 0.18;
  };
  return [clamp(shoulder(rr), 0, 1), clamp(shoulder(gg), 0, 1), clamp(shoulder(bb), 0, 1)];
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
  // At the upper face, use fraction 1 of the final cell.
  const r0 = Math.min(Math.floor(rf), max - 1);
  const g0 = Math.min(Math.floor(gf), max - 1);
  const b0 = Math.min(Math.floor(bf), max - 1);
  const base = ((b0 * size + g0) * size + r0) * 4;
  // The three fractions in descending order select a tetrahedron.
  // Walk from 000 to 111 along those axes, one channel at a time.
  const axes = [
    { fraction: rf - r0, stride: 4 },
    { fraction: gf - g0, stride: 4 * size },
    { fraction: bf - b0, stride: 4 * size * size },
  ].sort((a, b) => b.fraction - a.fraction);
  const hi = axes[0]!, mid = axes[1]!, lo = axes[2]!;
  const first = base + hi.stride;
  const second = first + mid.stride;
  const last = second + lo.stride;
  const channel = (c: number) =>
    data[base + c]! * (1 - hi.fraction) +
    data[first + c]! * (hi.fraction - mid.fraction) +
    data[second + c]! * (mid.fraction - lo.fraction) +
    data[last + c]! * lo.fraction;
  return [channel(0), channel(1), channel(2)];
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
    return { fog: 0.006 * rainBoost * snowBoost, shafts: 0.04, cones: 0.28 * rainBoost, aerial: 0.34 };
  }
  if (time === "dusk") {
    return { fog: 0.005 * rainBoost, shafts: 0.42, cones: 0.14 * rainBoost, aerial: 0.38 };
  }
  if (weather !== "dry") {
    return { fog: 0.009 * rainBoost * snowBoost, shafts: 0.16, cones: 0.08, aerial: 0.5 };
  }
  return { fog: 0.0016, shafts: 0.28, cones: 0.02, aerial: 0.16 };
}

export function dofTune(
  quality: Quality,
  driving: boolean,
  cinematic: boolean,
  focusDistance = 12,
  closeCamera = false,
  scenic = false,
): { fStop: number; focal: number } {
  const focus = Math.max(finiteOr(focusDistance, 12), 1.2);
  if (focus > 72 || (scenic && focus > 32)) return { fStop: 11, focal: 0.04 };
  if (driving && !cinematic) return { fStop: 14, focal: 0.035 };
  if (cinematic && closeCamera) return { fStop: 5.6, focal: 0.04 };
  if (cinematic) {
    if (quality === "low") return { fStop: 2.8, focal: 0.055 };
    if (quality === "medium") return { fStop: 2.4, focal: 0.06 };
    return { fStop: 2.2, focal: 0.062 };
  }
  if (quality === "low") return { fStop: 5.6, focal: 0.04 };
  return { fStop: 4.0, focal: 0.045 };
}

export function dofMaxBlurPixels(
  quality: Quality,
  driving: boolean,
  cinematic: boolean,
  screenHeight: number,
  focusDistance = 12,
  closeCamera = false,
  scenic = false,
): number {
  const height = Math.max(finiteOr(screenHeight, 1080), 1);
  const scale = height / 1080;
  const focus = Math.max(finiteOr(focusDistance, 12), 1.2);
  if (focus > 72 || (scenic && focus > 32)) return Math.max(1.2, 2.4 * scale);
  if (driving && !cinematic) return Math.max(1.15, 2.1 * scale);
  if (cinematic && closeCamera) return Math.max(4, 7 * scale);
  if (cinematic) {
    if (quality === "low") return Math.max(8, 14 * scale);
    if (quality === "medium") return Math.max(11, 16 * scale);
    return Math.max(12, 16 * scale);
  }
  return Math.max(4, 8 * scale);
}

export function focusSlabMeters(focusDistance: number): number {
  const focus = Math.max(finiteOr(focusDistance, 12), 1.2);
  return Math.max(2.45, focus * 0.2);
}
