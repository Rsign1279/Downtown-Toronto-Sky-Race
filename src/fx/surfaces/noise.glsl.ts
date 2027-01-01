/**
 * GLSL noise chunks matching the TypeScript noise functions exactly.
 * CPU and GLSL versions must agree within 1/255 at test points.
 */

export const NOISE_GLSL_COMMON = /* glsl */ `
// Hash constants - must match TypeScript
const float HASH_K1 = 127.1;
const float HASH_K2 = 311.7;
const float HASH_K3 = 74.7;
const float HASH_SCALE = 43758.5453123;

float surfHash2(vec2 p) {
  return fract(sin(dot(p, vec2(HASH_K1, HASH_K2))) * HASH_SCALE);
}

float surfHash3(vec3 p) {
  return fract(sin(p.x * HASH_K1 + p.y * HASH_K2 + p.z * HASH_K3) * HASH_SCALE);
}

float surfHashSeeded(vec2 p, float seed) {
  return surfHash3(vec3(p, seed));
}

float surfFade(float t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

float surfFadeSimple(float t) {
  return t * t * (3.0 - 2.0 * t);
}
`;

export const NOISE_GLSL_VALUE = /* glsl */ `
float surfValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = surfHash2(i);
  float b = surfHash2(i + vec2(1.0, 0.0));
  float c = surfHash2(i + vec2(0.0, 1.0));
  float d = surfHash2(i + vec2(1.0, 1.0));
  return a + (b - a) * f.x + (c - a) * f.y + (a - b - c + d) * f.x * f.y;
}

float surfValueNoiseSeeded(vec2 p, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = surfHash3(vec3(i, seed));
  float b = surfHash3(vec3(i + vec2(1.0, 0.0), seed));
  float c = surfHash3(vec3(i + vec2(0.0, 1.0), seed));
  float d = surfHash3(vec3(i + vec2(1.0, 1.0), seed));
  return a + (b - a) * f.x + (c - a) * f.y + (a - b - c + d) * f.x * f.y;
}
`;

export const NOISE_GLSL_GRADIENT = /* glsl */ `
// Gradient table for simplex-like noise
vec2 surfGrad(int hash) {
  int h = hash & 7;
  if (h == 0) return vec2(1.0, 1.0);
  if (h == 1) return vec2(1.0, -1.0);
  if (h == 2) return vec2(-1.0, 1.0);
  if (h == 3) return vec2(-1.0, -1.0);
  if (h == 4) return vec2(1.0, 0.0);
  if (h == 5) return vec2(-1.0, 0.0);
  if (h == 6) return vec2(0.0, 1.0);
  return vec2(0.0, -1.0);
}

int surfPerm(int i) {
  // Inline permutation - simplified version
  float n = surfHash2(vec2(float(i), float(i) * 0.371)) * 256.0;
  return int(n) & 255;
}

float surfGradientNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  
  float u = surfFade(f.x);
  float v = surfFade(f.y);
  
  int ix = int(i.x) & 255;
  int iy = int(i.y) & 255;
  
  int aa = surfPerm(surfPerm(ix) + iy) & 7;
  int ba = surfPerm(surfPerm(ix + 1) + iy) & 7;
  int ab = surfPerm(surfPerm(ix) + iy + 1) & 7;
  int bb = surfPerm(surfPerm(ix + 1) + iy + 1) & 7;
  
  vec2 g00 = surfGrad(aa);
  vec2 g10 = surfGrad(ba);
  vec2 g01 = surfGrad(ab);
  vec2 g11 = surfGrad(bb);
  
  float n00 = dot(g00, f);
  float n10 = dot(g10, f - vec2(1.0, 0.0));
  float n01 = dot(g01, f - vec2(0.0, 1.0));
  float n11 = dot(g11, f - vec2(1.0, 1.0));
  
  float nx0 = mix(n00, n10, u);
  float nx1 = mix(n01, n11, u);
  float nxy = mix(nx0, nx1, v);
  
  return clamp(nxy * 0.5 + 0.5, 0.0, 1.0);
}
`;

export const NOISE_GLSL_FBM = /* glsl */ `
float surfFbm(vec2 p, int octaves, float lacunarity, float gain, float seed) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  float norm = 0.0;
  
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float noise = seed > -1e6 
      ? surfValueNoiseSeeded(p * freq, seed + float(i) * 17.3)
      : surfGradientNoise(p * freq);
    sum += noise * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  
  return sum / max(0.000001, norm);
}

float surfFbm2(vec2 p, int octaves) {
  return surfFbm(p, octaves, 2.0, 0.5, -1e7);
}

float surfFbmSeeded(vec2 p, int octaves, float seed) {
  return surfFbm(p, octaves, 2.0, 0.5, seed);
}
`;

export const NOISE_GLSL_RIDGED = /* glsl */ `
float surfRidgedNoise(vec2 p, int octaves, float lacunarity, float gain, float seed) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  float norm = 0.0;
  float weight = 1.0;
  
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float noise = seed > -1e6
      ? surfValueNoiseSeeded(p * freq, seed + float(i) * 23.7)
      : surfGradientNoise(p * freq);
    float signal = 1.0 - abs(noise * 2.0 - 1.0);
    signal = signal * signal * weight;
    weight = clamp(signal * 2.0, 0.0, 1.0);
    sum += signal * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  
  return sum / max(0.000001, norm);
}

float surfRidged2(vec2 p, int octaves) {
  return surfRidgedNoise(p, octaves, 2.0, 0.5, -1e7);
}
`;

export const NOISE_GLSL_DOMAIN_WARP = /* glsl */ `
vec2 surfDomainWarp(vec2 p, float strength, int octaves, float seed) {
  float warpX = surfFbmSeeded(p * 0.4 + vec2(3.1, 8.4), octaves, seed) - 0.5;
  float warpY = surfFbmSeeded(p * 0.4 + vec2(14.7, 1.9), octaves, seed) - 0.5;
  return p + vec2(warpX, warpY) * strength;
}

float surfWarpedFbm(vec2 p, float warpStrength, int octaves, float seed) {
  vec2 warped = surfDomainWarp(p * 0.05, warpStrength, octaves, seed);
  return surfFbmSeeded(warped * 20.0, octaves, seed);
}
`;

export const NOISE_GLSL_WORLEY = /* glsl */ `
// Worley noise returning f1, f2, cellId
vec3 surfWorley(vec2 p, float scale, float seed, float jitter) {
  vec2 pp = p * scale;
  vec2 cell = floor(pp);
  
  float f1 = 1e10;
  float f2 = 1e10;
  float cellId = 0.0;
  
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 c = cell + vec2(float(dx), float(dy));
      vec2 point = c + 0.5 + (vec2(
        surfHash3(vec3(c, seed)),
        surfHash3(vec3(c, seed + 7.3))
      ) - 0.5) * jitter;
      
      float dist = length(pp - point);
      
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        cellId = surfHash3(vec3(c, seed + 13.7));
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  
  return vec3(clamp(f1, 0.0, 1.0), clamp(f2, 0.0, 1.0), cellId);
}

float surfWorleyPuddle(vec2 p, float scale, float seed) {
  vec3 w = surfWorley(p, scale, seed, 0.8);
  return smoothstep(0.3, 0.05, w.x);
}

float surfWorleySnow(vec2 p, float scale, float seed) {
  vec3 w = surfWorley(p, scale, seed, 0.6);
  return smoothstep(0.0, 0.25, w.y - w.x);
}
`;

export const NOISE_GLSL_CURL = /* glsl */ `
vec2 surfCurlNoise(vec2 p, int octaves, float seed) {
  float eps = 0.01;
  float n1 = surfFbmSeeded(p + vec2(0.0, eps), octaves, seed);
  float n2 = surfFbmSeeded(p - vec2(0.0, eps), octaves, seed);
  float n3 = surfFbmSeeded(p + vec2(eps, 0.0), octaves, seed);
  float n4 = surfFbmSeeded(p - vec2(eps, 0.0), octaves, seed);
  
  float dx = (n1 - n2) / (2.0 * eps);
  float dy = (n3 - n4) / (2.0 * eps);
  
  return vec2(dx, -dy);
}

float surfSnowStreak(vec2 p, float windDir, int octaves, float seed) {
  vec2 curl = surfCurlNoise(p * 0.03, octaves, seed);
  float cosW = cos(windDir);
  float sinW = sin(windDir);
  float alignment = curl.x * cosW + curl.y * sinW;
  float stretch = surfFbmSeeded(vec2(p.x * 0.02 + alignment * 4.0, p.y * 0.08), min(octaves, 3), seed);
  return smoothstep(0.35, 0.65, stretch);
}
`;

export const NOISE_GLSL_SNOW_BREAKUP = /* glsl */ `
float surfSnowBreakup(vec2 p, float coverage, int octaves, float seed) {
  float base = surfFbmSeeded(p * 0.015, octaves, seed);
  float detail = surfFbmSeeded(p * 0.05, min(octaves, 3), seed + 11.0);
  float streak = surfSnowStreak(p, 0.2, 2, seed + 23.0);
  float combined = base * 0.5 + detail * 0.3 + streak * 0.2;
  return smoothstep(1.0 - coverage - 0.1, 1.0 - coverage + 0.1, combined);
}
`;

export const NOISE_GLSL_PUDDLE = /* glsl */ `
float surfPuddleShape(vec2 p, float wetness, int octaves, float seed) {
  float cells = surfWorleyPuddle(p, 0.12, seed);
  vec2 warped = surfDomainWarp(p * 0.04, 12.0, 2, seed + 5.0);
  float warpedCells = surfWorleyPuddle(warped * 25.0, 0.12, seed);
  float combined = cells * 0.4 + warpedCells * 0.6;
  return smoothstep(0.9 - wetness * 0.8, 0.95 - wetness * 0.6, combined);
}
`;

export const NOISE_GLSL_SEED = /* glsl */ `
float surfSeedFromPosition(vec3 pos) {
  return surfHash3(floor(pos * 0.1)) * 1000.0;
}

float surfSeedFromInstanceMatrix(mat4 m) {
  return surfSeedFromPosition(vec3(m[3][0], m[3][1], m[3][2]));
}
`;

// Combined chunk with all noise functions
export const NOISE_GLSL_FULL = /* glsl */ `
${NOISE_GLSL_COMMON}
${NOISE_GLSL_VALUE}
${NOISE_GLSL_GRADIENT}
${NOISE_GLSL_FBM}
${NOISE_GLSL_RIDGED}
${NOISE_GLSL_DOMAIN_WARP}
${NOISE_GLSL_WORLEY}
${NOISE_GLSL_CURL}
${NOISE_GLSL_SNOW_BREAKUP}
${NOISE_GLSL_PUDDLE}
${NOISE_GLSL_SEED}
`;

// Optimized subset for low quality
export const NOISE_GLSL_LOW = /* glsl */ `
${NOISE_GLSL_COMMON}
${NOISE_GLSL_VALUE}

float surfFbm2(vec2 p, int octaves) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  float norm = 0.0;
  for (int i = 0; i < 2; i++) {
    sum += surfValueNoise(p * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.0;
  }
  return sum / norm;
}

float surfFbmSeeded(vec2 p, int octaves, float seed) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  float norm = 0.0;
  for (int i = 0; i < 2; i++) {
    sum += surfValueNoiseSeeded(p * freq, seed + float(i) * 17.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.0;
  }
  return sum / norm;
}

// Simplified ridged noise for low quality (uses value noise)
float surfRidgedNoise(vec2 p, int octaves, float lacunarity, float gain, float seed) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  float norm = 0.0;
  for (int i = 0; i < 2; i++) {
    float noise = surfValueNoiseSeeded(p * freq, seed + float(i) * 23.7);
    float signal = 1.0 - abs(noise * 2.0 - 1.0);
    sum += signal * signal * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

vec2 surfDomainWarp(vec2 p, float strength, int octaves, float seed) {
  float warpX = surfFbmSeeded(p * 0.4 + vec2(3.1, 8.4), 2, seed) - 0.5;
  float warpY = surfFbmSeeded(p * 0.4 + vec2(14.7, 1.9), 2, seed) - 0.5;
  return p + vec2(warpX, warpY) * strength;
}

float surfSnowBreakup(vec2 p, float coverage, int octaves, float seed) {
  float noise = surfValueNoiseSeeded(p * 0.02, seed) * 0.6 + surfValueNoiseSeeded(p * 0.06, seed + 5.0) * 0.4;
  return smoothstep(1.0 - coverage - 0.12, 1.0 - coverage + 0.12, noise);
}

float surfPuddleShape(vec2 p, float wetness, int octaves, float seed) {
  float noise = surfValueNoiseSeeded(p * 0.08, seed);
  return smoothstep(0.85 - wetness * 0.7, 0.92 - wetness * 0.5, noise);
}

// Simplified dirt mask for low quality
float surfDirtMask(vec2 p, int octaves, float seed) {
  float noise = surfValueNoiseSeeded(p * 0.03, seed);
  return smoothstep(0.4, 0.7, noise);
}
`;

// Medium quality subset (includes ridged noise for normal detail)
export const NOISE_GLSL_MEDIUM = /* glsl */ `
${NOISE_GLSL_COMMON}
${NOISE_GLSL_VALUE}
${NOISE_GLSL_FBM}
${NOISE_GLSL_RIDGED}
${NOISE_GLSL_DOMAIN_WARP}
${NOISE_GLSL_WORLEY}
${NOISE_GLSL_SNOW_BREAKUP}
${NOISE_GLSL_PUDDLE}
${NOISE_GLSL_SEED}
`;

export function getNoiseGlsl(quality: "low" | "medium" | "high"): string {
  if (quality === "low") return NOISE_GLSL_LOW;
  if (quality === "medium") return NOISE_GLSL_MEDIUM;
  return NOISE_GLSL_FULL;
}
