import * as THREE from "three";
import { FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { buildLut, exposureTune, gradeFor, LUT_SIZE } from "./math";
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
uniform highp sampler3D tLut;
uniform sampler2D tExposure;
uniform float uExposure;
uniform float uGrain;
uniform float uVignette;
uniform float uFrame;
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
  ivec3 last = textureSize(tLut, 0) - 1;
  vec3 scaled = clamp(color, 0.0, 1.0) * vec3(last);
  ivec3 base = min(ivec3(scaled), last - 1);
  vec3 f = scaled - vec3(base);
  // Rank each axis by the number of smaller fractions. Break ties
  // in RGB order, matching the stable sort in the CPU sampler.
  float rg = step(f.g, f.r);
  float rb = step(f.b, f.r);
  float gb = step(f.b, f.g);
  vec3 ranks = vec3(rg + rb, 1.0 - rg + gb, 2.0 - rb - gb);
  vec3 first = step(vec3(2.0), ranks);
  vec3 second = step(vec3(1.0), ranks);
  float hi = dot(f, first);
  float mid = dot(f, second - first);
  float lo = dot(f, 1.0 - second);
  return texelFetch(tLut, base, 0).rgb * (1.0 - hi)
       + texelFetch(tLut, base + ivec3(first), 0).rgb * (hi - mid)
       + texelFetch(tLut, base + ivec3(second), 0).rgb * (mid - lo)
       + texelFetch(tLut, base + 1, 0).rgb * lo;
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
  if (uApplyLut > 0.5) mapped = sampleLut(mapped);
  if (uVignette > 0.0) {
    vec2 p = vUv * 2.0 - 1.0;
    mapped *= 1.0 - uVignette * smoothstep(0.2, 2.0, dot(p, p));
  }
  mapped = linearToSrgb(mapped);
  if (uGrain > 0.0) {
    vec3 seed = fract(vec3(gl_FragCoord.xy, uFrame) * vec3(0.1031, 0.1030, 0.0973));
    seed += dot(seed, seed.yzx + 33.33);
    float noise = fract((seed.x + seed.y) * seed.z) - 0.5;
    float gray = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
    mapped = mapped + noise * uGrain * (4.0 * gray * (1.0 - gray));
  }
  // Keep the film toe lifted whenever the grading LUT runs, including presets with grain off.
  if (uApplyLut > 0.5) {
    mapped = max(vec3(6.0 / 255.0), mapped);
  }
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

export class GradePass {
  enabled = true;
  grain = false;
  vignette = false;
  private frame = 0;
  look: GradeLook = "cinematic";
  exposure = 1;
  lastMs = 0;
  private quality: Quality;
  private time: TimeOfDay = "day";
  private exposureTime: TimeOfDay = "day";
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
  private lut: THREE.Data3DTexture;
  private identityLut: THREE.Data3DTexture;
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
      uGrain: { value: 0 },
      uVignette: { value: 0 },
      uFrame: { value: 0 },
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
    if (this.look === look) return;
    this.look = look;
    this.refreshLut();
  }

  setConditions(time: TimeOfDay, weather: Weather, exposureTime: TimeOfDay = time): void {
    // A manual grading preset should not change how the eye adapts to the scene.
    this.exposureTime = exposureTime;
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
    this.gradeMat.uniforms.uApplyLut!.value = this.enabled ? 1 : 0;
    this.gradeMat.uniforms.uDither!.value = this.enabled ? 1 / 255 : 0;
    this.gradeMat.uniforms.uAuto!.value = this.enabled ? 1 : 0;
    const film = this.enabled && !identity && this.look === "film" && this.quality !== "low";
    this.gradeMat.uniforms.uGrain!.value = film && this.grain ? 4 / 255 : 0;
    this.gradeMat.uniforms.uVignette!.value = film && this.vignette ? 0.12 : 0;
    if (film && this.grain) {
      this.frame = (this.frame + 1) % 1024;
      this.gradeMat.uniforms.uFrame!.value = this.frame;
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
    const tune = exposureTune(this.exposureTime);
    this.adaptMat.uniforms.uKey!.value = tune.key;
    this.adaptMat.uniforms.uRange!.value.set(tune.min, tune.max);
    this.adaptMat.uniforms.uDt!.value = Math.max(dt, 1 / 60);
    this.blit.draw(renderer, this.adaptMat, next);
    this.exposeFlip = !this.exposeFlip;
  }
}

function makeLutTexture(params: ReturnType<typeof gradeFor> | null): THREE.Data3DTexture {
  const data = buildLut(LUT_SIZE, params);
  // The red-fastest RGBA lattice already matches WebGL's 3D texture layout.
  const packed = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) packed[i] = THREE.DataUtils.toHalfFloat(data[i]!);
  const texture = new THREE.Data3DTexture(packed, LUT_SIZE, LUT_SIZE, LUT_SIZE);
  texture.type = THREE.HalfFloatType;
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}
