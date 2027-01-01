import * as THREE from "three";
import { FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { buildLut, exposureTune, gradeFor } from "./math";
import { qualityBudget, type GradeLook, type Quality, type TimeOfDay, type Weather } from "./types";

const LUMA_FRAG = /* glsl */ `
uniform sampler2D tColor;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  float luma = dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
  luma = clamp(luma, 0.0, 8.0);
  gl_FragColor = vec4(luma / 8.0, luma / 8.0, luma / 8.0, 1.0);
}
`;

const REDUCE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  float s = 0.0;
  s += texture2D(tColor, vUv + vec2(-1.0, -1.0) * uTexel).r;
  s += texture2D(tColor, vUv + vec2( 1.0, -1.0) * uTexel).r;
  s += texture2D(tColor, vUv + vec2(-1.0,  1.0) * uTexel).r;
  s += texture2D(tColor, vUv + vec2( 1.0,  1.0) * uTexel).r;
  s += texture2D(tColor, vUv).r * 2.0;
  gl_FragColor = vec4(vec3(s / 6.0), 1.0);
}
`;

const GRADE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tLut;
uniform sampler2D tExposure;
uniform float uExposure;
uniform float uLutSize;
uniform float uDither;
uniform vec2 uResolution;
uniform float uApplyLut;
uniform float uAuto;
varying vec2 vUv;

vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
}

vec3 acesFilmic(vec3 color, float exposure) {
  color *= exposure / 0.6;
  const mat3 acesIn = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOut = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color = acesIn * color;
  color = rrtAndOdtFit(color);
  color = acesOut * color;
  return clamp(color, 0.0, 1.0);
}

vec3 sampleLut(vec3 color) {
  float size = uLutSize;
  float slice = size * size;
  vec3 scaled = clamp(color, 0.0, 1.0) * (size - 1.0);
  float z = scaled.b;
  float z0 = floor(z);
  float z1 = min(z0 + 1.0, size - 1.0);
  float tz = z - z0;
  vec2 uv0 = vec2((scaled.r + z0 * size + 0.5) / slice, (scaled.g + 0.5) / size);
  vec2 uv1 = vec2((scaled.r + z1 * size + 0.5) / slice, (scaled.g + 0.5) / size);
  vec3 a = texture2D(tLut, uv0).rgb;
  vec3 b = texture2D(tLut, uv1).rgb;
  return mix(a, b, tz);
}

vec3 linearToSrgb(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, step(c, vec3(0.0031308)));
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec3 hdr = texture2D(tColor, vUv).rgb;
  hdr = max(hdr, vec3(0.0));
  float exposure = uExposure;
  if (uAuto > 0.5) {
    exposure = texture2D(tExposure, vec2(0.5)).r;
    if (exposure < 0.05) exposure = uExposure;
  }
  vec3 mapped = acesFilmic(hdr, exposure);
  // The grade is written for display values. Applied before this, its lift and contrast crushed shade to black.
  mapped = linearToSrgb(mapped);
  if (uApplyLut > 0.5) mapped = sampleLut(mapped);
  float dither = (ign(vUv * uResolution) - 0.5) * uDither;
  mapped += vec3(dither);
  gl_FragColor = vec4(clamp(mapped, 0.0, 1.0), 1.0);
}
`;

const ADAPT_FRAG = /* glsl */ `
uniform sampler2D tLuma;
uniform sampler2D tPrev;
uniform float uKey;
uniform vec2 uRange;
uniform float uDt;
varying vec2 vUv;
void main() {
  float avg = max(texture2D(tLuma, vec2(0.5)).r * 8.0, 0.02);
  float target = clamp(uKey / avg, uRange.x, uRange.y);
  float prev = texture2D(tPrev, vec2(0.5)).r;
  if (prev < 0.05) prev = 1.0;
  float tau = target > prev ? 0.85 : 0.45;
  float blend = 1.0 - exp(-max(uDt, 0.0) / tau);
  float next = mix(prev, target, blend);
  gl_FragColor = vec4(next, next, next, 1.0);
}
`;

const LUT_SIZE = 16;

export class GradePass {
  enabled = true;
  look: GradeLook = "cinematic";
  exposure = 1;
  lastMs = 0;
  private quality: Quality;
  private time: TimeOfDay = "day";
  private weather: Weather = "dry";
  private readonly blit: FullscreenPass;
  private luma: THREE.WebGLRenderTarget;
  private reduceA: THREE.WebGLRenderTarget;
  private reduceB: THREE.WebGLRenderTarget;
  private exposureA: THREE.WebGLRenderTarget;
  private exposureB: THREE.WebGLRenderTarget;
  private readonly lumaMat: THREE.ShaderMaterial;
  private readonly reduceMat: THREE.ShaderMaterial;
  private readonly adaptMat: THREE.ShaderMaterial;
  private readonly gradeMat: THREE.ShaderMaterial;
  private lut: THREE.DataTexture;
  private identityLut: THREE.DataTexture;
  private width = 1;
  private height = 1;
  private exposeFlip = false;

  constructor(quality: Quality) {
    this.quality = quality;
    this.blit = new FullscreenPass();
    const size = qualityBudget(quality).exposureSize;
    this.luma = makeColorTarget(size, size);
    this.reduceA = makeColorTarget(Math.max(4, size / 4), Math.max(4, size / 4));
    this.reduceB = makeColorTarget(4, 4);
    this.exposureA = makeColorTarget(1, 1);
    this.exposureB = makeColorTarget(1, 1);
    this.lumaMat = makeShader(LUMA_FRAG, { tColor: { value: null } });
    this.reduceMat = makeShader(REDUCE_FRAG, {
      tColor: { value: null },
      uTexel: { value: new THREE.Vector2() },
    });
    this.adaptMat = makeShader(ADAPT_FRAG, {
      tLuma: { value: null },
      tPrev: { value: null },
      uKey: { value: 0.18 },
      uRange: { value: new THREE.Vector2(0.7, 1.72) },
      uDt: { value: 1 / 60 },
    });
    this.identityLut = makeLutTexture(null);
    this.lut = makeLutTexture(gradeFor(this.time, this.weather, this.look));
    this.gradeMat = makeShader(GRADE_FRAG, {
      tColor: { value: null },
      tLut: { value: this.lut },
      tExposure: { value: this.exposureA.texture },
      uExposure: { value: 1 },
      uLutSize: { value: LUT_SIZE },
      uDither: { value: 1.6 / 255 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uApplyLut: { value: 1 },
      uAuto: { value: 1 },
    });
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    const size = qualityBudget(this.quality).exposureSize;
    resizeTarget(this.luma, size, size);
    resizeTarget(this.reduceA, Math.max(4, size / 4), Math.max(4, size / 4));
  }

  setLook(look: GradeLook): void {
    this.look = look;
    this.refreshLut();
  }

  setConditions(time: TimeOfDay, weather: Weather): void {
    if (this.time === time && this.weather === weather) return;
    this.time = time;
    this.weather = weather;
    this.refreshLut();
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.gradeMat.uniforms.uResolution!.value.set(this.width, this.height);
  }

  apply(
    renderer: THREE.WebGLRenderer,
    input: THREE.Texture,
    output: THREE.WebGLRenderTarget | null,
    dt: number,
    identity = false,
  ): void {
    const t0 = performance.now();
    if (this.enabled && !identity) this.measureExposure(renderer, input, dt);
    this.gradeMat.uniforms.tColor!.value = input;
    this.gradeMat.uniforms.tLut!.value = identity ? this.identityLut : this.lut;
    this.gradeMat.uniforms.tExposure!.value = (this.exposeFlip ? this.exposureB : this.exposureA).texture;
    this.gradeMat.uniforms.uExposure!.value = this.enabled ? this.exposure : 1;
    this.gradeMat.uniforms.uApplyLut!.value = this.enabled && !identity ? 1 : identity ? 1 : 0;
    this.gradeMat.uniforms.uDither!.value = this.enabled ? 1 / 255 : 0;
    this.gradeMat.uniforms.uAuto!.value = this.enabled ? 1 : 0;
    if (!this.enabled) {
      this.gradeMat.uniforms.uApplyLut!.value = 0;
      this.gradeMat.uniforms.uExposure!.value = 1;
    }
    this.blit.draw(renderer, this.gradeMat, output);
    this.lastMs = performance.now() - t0;
  }

  dispose(): void {
    this.luma.dispose();
    this.reduceA.dispose();
    this.reduceB.dispose();
    this.exposureA.dispose();
    this.exposureB.dispose();
    this.lumaMat.dispose();
    this.reduceMat.dispose();
    this.adaptMat.dispose();
    this.gradeMat.dispose();
    this.lut.dispose();
    this.identityLut.dispose();
    this.blit.dispose();
  }

  private refreshLut(): void {
    this.lut.dispose();
    this.lut = makeLutTexture(gradeFor(this.time, this.weather, this.look));
    this.gradeMat.uniforms.tLut!.value = this.lut;
  }

  private measureExposure(renderer: THREE.WebGLRenderer, input: THREE.Texture, dt: number): void {
    this.lumaMat.uniforms.tColor!.value = input;
    this.blit.draw(renderer, this.lumaMat, this.luma);
    this.reduceMat.uniforms.tColor!.value = this.luma.texture;
    this.reduceMat.uniforms.uTexel!.value.set(1 / this.luma.width, 1 / this.luma.height);
    this.blit.draw(renderer, this.reduceMat, this.reduceA);
    this.reduceMat.uniforms.tColor!.value = this.reduceA.texture;
    this.reduceMat.uniforms.uTexel!.value.set(1 / this.reduceA.width, 1 / this.reduceA.height);
    this.blit.draw(renderer, this.reduceMat, this.reduceB);

    const prev = this.exposeFlip ? this.exposureB : this.exposureA;
    const next = this.exposeFlip ? this.exposureA : this.exposureB;
    this.adaptMat.uniforms.tLuma!.value = this.reduceB.texture;
    this.adaptMat.uniforms.tPrev!.value = prev.texture;
    const tune = exposureTune(this.time);
    this.adaptMat.uniforms.uKey!.value = tune.key;
    this.adaptMat.uniforms.uRange!.value.set(tune.min, tune.max);
    this.adaptMat.uniforms.uDt!.value = Math.max(dt, 1 / 60);
    this.blit.draw(renderer, this.adaptMat, next);
    this.exposeFlip = !this.exposeFlip;
  }
}

function makeLutTexture(params: ReturnType<typeof gradeFor> | null): THREE.DataTexture {
  const data = buildLut(LUT_SIZE, params);
  const packed = new Uint8Array(LUT_SIZE * LUT_SIZE * LUT_SIZE * 4);
  const slice = LUT_SIZE * LUT_SIZE;
  for (let b = 0; b < LUT_SIZE; b++) {
    for (let g = 0; g < LUT_SIZE; g++) {
      for (let r = 0; r < LUT_SIZE; r++) {
        const src = ((b * LUT_SIZE + g) * LUT_SIZE + r) * 4;
        const dst = (g * slice + b * LUT_SIZE + r) * 4;
        packed[dst] = Math.round((data[src] ?? 0) * 255);
        packed[dst + 1] = Math.round((data[src + 1] ?? 0) * 255);
        packed[dst + 2] = Math.round((data[src + 2] ?? 0) * 255);
        packed[dst + 3] = 255;
      }
    }
  }
  const texture = new THREE.DataTexture(packed, LUT_SIZE * LUT_SIZE, LUT_SIZE, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  texture.flipY = false;
  return texture;
}
