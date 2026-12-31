import * as THREE from "three";
import { DEPTH_HELPERS, FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { DOF_FILM_SIZE, dofMaxBlurPixels, dofTune, finiteOr, focusSlabMeters } from "./math";
import { qualityBudget, type DofMode, type Quality } from "./types";

const COC_FRAG = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uFocal;
uniform float uFStop;
uniform float uFilm;
uniform float uHeight;
uniform float uMaxCoc;
uniform float uSlab;
varying vec2 vUv;
${DEPTH_HELPERS}

void main() {
  float raw = texture2D(tDepth, vUv).r;
  float depth = linearDepth(raw, uNear, uFar);
  if (depth != depth || raw != raw) depth = uFocus;
  depth = clamp(depth, max(uNear, 1e-3), max(uFar, uNear + 1e-3));
  float focus = max(uFocus, 1e-3);
  float focal = max(uFocal, 1e-4);
  float fStop = max(uFStop, 0.7);
  float film = max(uFilm, 1e-4);
  float coc = ((depth - focus) / focus) * (focal * focal) / (fStop * max(depth - focal, 1e-3));
  coc = coc / film;
  if (coc != coc) coc = 0.0;
  float pixels = coc * max(uHeight, 1.0);
  if (abs(depth - focus) <= max(uSlab, 0.4)) pixels = 0.0;
  pixels = clamp(pixels, -uMaxCoc, uMaxCoc);
  gl_FragColor = vec4(pixels, abs(pixels), depth, 1.0);
}
`;

const NEAR_DILATE_FRAG = /* glsl */ `
uniform sampler2D tCoc;
uniform vec2 uTexel;
uniform float uMaxRadius;
uniform float uCocScale;
varying vec2 vUv;
void main() {
  vec4 center = texture2D(tCoc, vUv);
  float nearCoc = min(center.r, 0.0);
  float search = max(uMaxRadius * max(uCocScale, 1e-3), 1.0);
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float a = fi * 2.399963;
    float r = sqrt((fi + 0.5) / 16.0) * search;
    vec2 o = vec2(cos(a), sin(a)) * uTexel * r;
    nearCoc = min(nearCoc, texture2D(tCoc, vUv + o).r);
  }
  gl_FragColor = vec4(nearCoc, max(abs(nearCoc), center.g), center.b, 1.0);
}
`;

const FAR_BOKEH_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tCoc;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
uniform int uTaps;
varying vec2 vUv;
${DEPTH_HELPERS}

vec2 tapOffset(int i, int taps) {
  float fi = float(i);
  float n = float(taps);
  float a = fi * 2.399963;
  float r = sqrt((fi + 0.5) / n);
  return vec2(cos(a), sin(a)) * r;
}

void main() {
  vec4 cocSample = texture2D(tCoc, vUv);
  float coc = max(cocSample.r, 0.0);
  vec3 center = texture2D(tColor, vUv).rgb;
  if (center.r != center.r || center.g != center.g || center.b != center.b) center = vec3(0.0);
  float centerDepth = linearDepth(texture2D(tDepth, vUv).r, uNear, uFar);
  if (centerDepth != centerDepth) centerDepth = cocSample.b;
  if (coc < 1.45) {
    gl_FragColor = vec4(center, 1.0);
    return;
  }
  vec3 accum = center;
  float weight = 1.0;
  int taps = uTaps;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    vec2 offset = tapOffset(i, taps) * coc * uTexel;
    vec2 uv = clamp(vUv + offset, vec2(0.001), vec2(0.999));
    float sampleDepth = linearDepth(texture2D(tDepth, uv).r, uNear, uFar);
    if (sampleDepth != sampleDepth) continue;
    float sampleCoc = texture2D(tCoc, uv).r;
    if (sampleDepth + 0.35 < centerDepth) continue;
    if (sampleCoc < 0.25 && sampleDepth + 0.2 < centerDepth) continue;
    float cocWeight = smoothstep(0.15, 1.1, max(sampleCoc, 0.0) + coc * 0.35);
    float w = mix(0.12, 1.0, cocWeight);
    vec3 tap = texture2D(tColor, uv).rgb;
    if (tap.r != tap.r || tap.g != tap.g || tap.b != tap.b) continue;
    accum += tap * w;
    weight += w;
  }
  gl_FragColor = vec4(accum / max(weight, 1e-3), 1.0);
}
`;

const NEAR_BOKEH_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tCoc;
uniform sampler2D tNearCoc;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
uniform int uTaps;
varying vec2 vUv;
${DEPTH_HELPERS}

vec2 tapOffset(int i, int taps) {
  float fi = float(i);
  float n = float(taps);
  float a = fi * 2.399963;
  float r = sqrt((fi + 0.5) / n);
  return vec2(cos(a), sin(a)) * r;
}

void main() {
  vec4 cocSample = texture2D(tCoc, vUv);
  float nearCoc = min(texture2D(tNearCoc, vUv).r, 0.0);
  float radius = abs(nearCoc);
  vec3 center = texture2D(tColor, vUv).rgb;
  if (center.r != center.r || center.g != center.g || center.b != center.b) center = vec3(0.0);
  float centerDepth = linearDepth(texture2D(tDepth, vUv).r, uNear, uFar);
  if (centerDepth != centerDepth) centerDepth = cocSample.b;
  bool inFocus = abs(cocSample.r) < 1.45;
  bool nearPixel = cocSample.r < -1.2;
  if (radius < 0.8 || (inFocus && !nearPixel)) {
    gl_FragColor = vec4(center, 1.0);
    return;
  }
  vec3 accum = center;
  float weight = 1.0;
  int taps = uTaps;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    vec2 offset = tapOffset(i, taps) * radius * uTexel;
    vec2 uv = clamp(vUv + offset, vec2(0.001), vec2(0.999));
    float sampleDepth = linearDepth(texture2D(tDepth, uv).r, uNear, uFar);
    if (sampleDepth != sampleDepth) continue;
    float sampleCoc = texture2D(tCoc, uv).r;
    float nearer = sampleDepth + 0.25 < centerDepth ? 1.0 : 0.0;
    float nearWeight = smoothstep(0.1, 0.9, max(-sampleCoc, 0.0) + radius * 0.25);
    float w = mix(0.18, 1.0, max(nearWeight, nearer * 0.65));
    if (abs(sampleCoc) < 0.35 && sampleDepth > centerDepth + 0.4) w *= 0.55;
    vec3 tap = texture2D(tColor, uv).rgb;
    if (tap.r != tap.r || tap.g != tap.g || tap.b != tap.b) continue;
    accum += tap * w;
    weight += w;
  }
  gl_FragColor = vec4(accum / max(weight, 1e-3), 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tFar;
uniform sampler2D tNear;
uniform sampler2D tCoc;
uniform sampler2D tNearCoc;
varying vec2 vUv;
void main() {
  vec3 sharp = texture2D(tColor, vUv).rgb;
  vec3 farBlur = texture2D(tFar, vUv).rgb;
  vec3 nearBlur = texture2D(tNear, vUv).rgb;
  vec4 cocSample = texture2D(tCoc, vUv);
  float farCoc = max(cocSample.r, 0.0);
  float nearCoc = min(texture2D(tNearCoc, vUv).r, 0.0);
  bool inFocus = abs(cocSample.r) < 1.45;
  bool nearPixel = cocSample.r < -1.2;
  vec3 color = sharp;
  float farMix = smoothstep(1.35, 4.2, farCoc);
  if (!inFocus) color = mix(color, farBlur, farMix);
  float nearMix = smoothstep(1.2, 3.6, abs(nearCoc));
  if (!(inFocus && !nearPixel)) color = mix(color, nearBlur, nearMix);
  if (color.r != color.r || color.g != color.g || color.b != color.b) color = sharp;
  gl_FragColor = vec4(color, 1.0);
}
`;

const COPY_FRAG = /* glsl */ `
uniform sampler2D tColor;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tColor, vUv);
}
`;

export class DofPass {
  enabled = true;
  mode: DofMode = "subtle";
  focusDistance = 18;
  lastMs = 0;
  private quality: Quality;
  private width = 1;
  private height = 1;
  private driving = true;
  private cinematic = false;
  private closeCamera = false;
  private scenic = false;
  private readonly blit: FullscreenPass;
  private coc: THREE.WebGLRenderTarget;
  private nearCoc: THREE.WebGLRenderTarget;
  private nearDilated: THREE.WebGLRenderTarget;
  private blurred: THREE.WebGLRenderTarget;
  private nearBlur: THREE.WebGLRenderTarget;
  private readonly cocMat: THREE.ShaderMaterial;
  private readonly dilateMat: THREE.ShaderMaterial;
  private readonly farMat: THREE.ShaderMaterial;
  private readonly nearMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly copyMat: THREE.ShaderMaterial;
  private focusSmooth = 18;

  constructor(quality: Quality) {
    this.quality = quality;
    this.blit = new FullscreenPass();
    this.coc = makeColorTarget(1, 1);
    this.nearCoc = makeColorTarget(1, 1);
    this.nearDilated = makeColorTarget(1, 1);
    this.blurred = makeColorTarget(1, 1);
    this.nearBlur = makeColorTarget(1, 1);
    this.cocMat = makeShader(COC_FRAG, {
      tDepth: { value: null },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uFocus: { value: 18 },
      uFocal: { value: 0.04 },
      uFStop: { value: 8 },
      uFilm: { value: DOF_FILM_SIZE },
      uHeight: { value: 1 },
      uMaxCoc: { value: 1 },
      uSlab: { value: 2.45 },
    });
    this.dilateMat = makeShader(NEAR_DILATE_FRAG, {
      tCoc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uMaxRadius: { value: 8 },
      uCocScale: { value: 0.75 },
    });
    this.farMat = makeShader(FAR_BOKEH_FRAG, {
      tColor: { value: null },
      tCoc: { value: null },
      tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uTaps: { value: qualityBudget(quality).dofTaps },
    });
    this.nearMat = makeShader(NEAR_BOKEH_FRAG, {
      tColor: { value: null },
      tCoc: { value: null },
      tNearCoc: { value: null },
      tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uTaps: { value: qualityBudget(quality).dofTaps },
    });
    this.compositeMat = makeShader(COMPOSITE_FRAG, {
      tColor: { value: null },
      tFar: { value: null },
      tNear: { value: null },
      tCoc: { value: null },
      tNearCoc: { value: null },
    });
    this.copyMat = makeShader(COPY_FRAG, { tColor: { value: null } });
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    const taps = qualityBudget(quality).dofTaps;
    this.farMat.uniforms.uTaps!.value = taps;
    this.nearMat.uniforms.uTaps!.value = taps;
  }

  setMode(mode: DofMode): void {
    this.mode = mode;
  }

  setUsage(driving: boolean, cinematic: boolean, closeCamera = false, scenic = false): void {
    this.driving = driving;
    this.cinematic = cinematic;
    this.closeCamera = closeCamera;
    this.scenic = scenic;
  }

  setFocus(distance: number, dt: number, snap = false): void {
    const fallback = Number.isFinite(this.focusSmooth) ? this.focusSmooth : 12;
    const target = Math.max(1.2, finiteOr(distance, fallback));
    const jump = Math.abs(target - this.focusSmooth);
    const rel = jump / Math.max(this.focusSmooth, 1);
    if (snap || jump > 8 || rel > 0.4 || !(dt > 0) || !Number.isFinite(this.focusSmooth)) {
      this.focusSmooth = target;
    } else {
      const tau = jump > 2.5 ? 0.055 : 0.13;
      const step = Math.min(Math.max(dt, 0), 0.08);
      const blend = 1 - Math.exp(-step / tau);
      this.focusSmooth += (target - this.focusSmooth) * blend;
    }
    if (!Number.isFinite(this.focusSmooth)) this.focusSmooth = target;
    this.focusDistance = this.focusSmooth;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(finiteOr(width, 1)));
    this.height = Math.max(1, Math.floor(finiteOr(height, 1)));
    const scale = this.quality === "low" ? 0.5 : 0.75;
    resizeTarget(this.coc, this.width * scale, this.height * scale);
    resizeTarget(this.nearCoc, this.width * scale, this.height * scale);
    resizeTarget(this.nearDilated, this.width * scale, this.height * scale);
    resizeTarget(this.blurred, this.width, this.height);
    resizeTarget(this.nearBlur, this.width, this.height);
  }

  apply(
    renderer: THREE.WebGLRenderer,
    input: THREE.Texture,
    depth: THREE.DepthTexture,
    camera: THREE.PerspectiveCamera,
    output: THREE.WebGLRenderTarget,
  ): void {
    const t0 = performance.now();
    const cinematic = this.cinematic || this.mode === "cinematic";
    const subtleDrive = this.driving && this.mode === "subtle" && !cinematic;
    const skipLowDrive = subtleDrive && this.quality === "low";
    const active = this.enabled && this.mode !== "off" && !skipLowDrive;
    if (!active) {
      this.copyMat.uniforms.tColor!.value = input;
      this.blit.draw(renderer, this.copyMat, output);
      this.lastMs = performance.now() - t0;
      return;
    }

    const near = Math.max(finiteOr(camera.near, 0.1), 1e-3);
    const far = Math.max(finiteOr(camera.far, 4200), near + 1e-2);
    const focus = Math.max(1.2, finiteOr(this.focusDistance, 12));
    const tune = dofTune(this.quality, this.driving, cinematic, focus, this.closeCamera, this.scenic);
    const maxCoc = dofMaxBlurPixels(this.quality, this.driving, cinematic, this.height, focus, this.closeCamera, this.scenic);
    const cocScale = this.coc.width / Math.max(this.width, 1);

    this.cocMat.uniforms.tDepth!.value = depth;
    this.cocMat.uniforms.uNear!.value = near;
    this.cocMat.uniforms.uFar!.value = far;
    this.cocMat.uniforms.uFocus!.value = focus;
    this.cocMat.uniforms.uSlab!.value = focusSlabMeters(focus);
    this.cocMat.uniforms.uFocal!.value = Math.max(finiteOr(tune.focal, 0.04), 1e-4);
    this.cocMat.uniforms.uFStop!.value = Math.max(finiteOr(subtleDrive ? Math.max(tune.fStop, 12) : tune.fStop, 8), 0.7);
    this.cocMat.uniforms.uFilm!.value = DOF_FILM_SIZE;
    this.cocMat.uniforms.uHeight!.value = this.height;
    this.cocMat.uniforms.uMaxCoc!.value = maxCoc;
    this.blit.draw(renderer, this.cocMat, this.coc);

    this.dilateMat.uniforms.uTexel!.value.set(1 / Math.max(this.coc.width, 1), 1 / Math.max(this.coc.height, 1));
    this.dilateMat.uniforms.uMaxRadius!.value = maxCoc;
    this.dilateMat.uniforms.uCocScale!.value = cocScale;
    this.dilateMat.uniforms.tCoc!.value = this.coc.texture;
    this.blit.draw(renderer, this.dilateMat, this.nearCoc);
    this.dilateMat.uniforms.tCoc!.value = this.nearCoc.texture;
    this.blit.draw(renderer, this.dilateMat, this.nearDilated);

    const taps = qualityBudget(this.quality).dofTaps;
    this.farMat.uniforms.tColor!.value = input;
    this.farMat.uniforms.tCoc!.value = this.coc.texture;
    this.farMat.uniforms.tDepth!.value = depth;
    this.farMat.uniforms.uTexel!.value.set(1 / this.width, 1 / this.height);
    this.farMat.uniforms.uNear!.value = near;
    this.farMat.uniforms.uFar!.value = far;
    this.farMat.uniforms.uTaps!.value = taps;
    this.blit.draw(renderer, this.farMat, this.blurred);

    this.nearMat.uniforms.tColor!.value = input;
    this.nearMat.uniforms.tCoc!.value = this.coc.texture;
    this.nearMat.uniforms.tNearCoc!.value = this.nearDilated.texture;
    this.nearMat.uniforms.tDepth!.value = depth;
    this.nearMat.uniforms.uTexel!.value.set(1 / this.width, 1 / this.height);
    this.nearMat.uniforms.uNear!.value = near;
    this.nearMat.uniforms.uFar!.value = far;
    this.nearMat.uniforms.uTaps!.value = taps;
    this.blit.draw(renderer, this.nearMat, this.nearBlur);

    this.compositeMat.uniforms.tColor!.value = input;
    this.compositeMat.uniforms.tFar!.value = this.blurred.texture;
    this.compositeMat.uniforms.tNear!.value = this.nearBlur.texture;
    this.compositeMat.uniforms.tCoc!.value = this.coc.texture;
    this.compositeMat.uniforms.tNearCoc!.value = this.nearDilated.texture;
    this.blit.draw(renderer, this.compositeMat, output);
    this.lastMs = performance.now() - t0;
  }

  dispose(): void {
    this.coc.dispose();
    this.nearCoc.dispose();
    this.nearDilated.dispose();
    this.blurred.dispose();
    this.nearBlur.dispose();
    this.cocMat.dispose();
    this.dilateMat.dispose();
    this.farMat.dispose();
    this.nearMat.dispose();
    this.compositeMat.dispose();
    this.copyMat.dispose();
    this.blit.dispose();
  }
}
