import * as THREE from "three";
import { DEPTH_HELPERS, FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { dofTune } from "./math";
import { qualityBudget, type DofMode, type Quality } from "./types";

const COC_FRAG = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uFocal;
uniform float uFStop;
uniform float uMaxCoc;
varying vec2 vUv;
${DEPTH_HELPERS}

void main() {
  float depth = linearDepth(texture2D(tDepth, vUv).r, uNear, uFar);
  float coc = ((depth - uFocus) / max(depth, 1e-3)) * (uFocal * uFocal) / (uFStop * max(uFocus - uFocal, 1e-3));
  coc = clamp(coc * 180.0, -uMaxCoc, uMaxCoc);
  gl_FragColor = vec4(coc, abs(coc), depth, 1.0);
}
`;

const NEAR_DILATE_FRAG = /* glsl */ `
uniform sampler2D tCoc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec4 center = texture2D(tCoc, vUv);
  float nearCoc = min(center.r, 0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 o = vec2(cos(a), sin(a)) * uTexel * 3.0;
    nearCoc = min(nearCoc, texture2D(tCoc, vUv + o).r);
  }
  gl_FragColor = vec4(nearCoc, max(abs(nearCoc), center.g), center.b, 1.0);
}
`;

const BOKEH_FRAG = /* glsl */ `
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
  float coc = cocSample.r;
  float absCoc = abs(coc);
  vec3 center = texture2D(tColor, vUv).rgb;
  float centerDepth = linearDepth(texture2D(tDepth, vUv).r, uNear, uFar);
  if (absCoc < 0.35) {
    gl_FragColor = vec4(center, 1.0);
    return;
  }
  vec3 accum = center;
  float weight = 1.0;
  int taps = uTaps;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    vec2 offset = tapOffset(i, taps) * absCoc * uTexel * 18.0;
    vec2 uv = clamp(vUv + offset, vec2(0.001), vec2(0.999));
    float sampleDepth = linearDepth(texture2D(tDepth, uv).r, uNear, uFar);
    float sampleCoc = texture2D(tCoc, uv).r;
    float depthDelta = abs(sampleDepth - centerDepth);
    float edge = smoothstep(centerDepth * 0.08 + 0.6, centerDepth * 0.02 + 0.15, depthDelta);
    float cocWeight = smoothstep(0.2, 1.2, abs(sampleCoc) + absCoc);
    float w = mix(0.08, 1.0, edge) * cocWeight;
    if (sampleDepth > centerDepth + 0.8 && coc > 0.0) w *= 0.15;
    accum += texture2D(tColor, uv).rgb * w;
    weight += w;
  }
  gl_FragColor = vec4(accum / max(weight, 1e-3), 1.0);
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
  private readonly blit: FullscreenPass;
  private coc: THREE.WebGLRenderTarget;
  private nearCoc: THREE.WebGLRenderTarget;
  private blurred: THREE.WebGLRenderTarget;
  private readonly cocMat: THREE.ShaderMaterial;
  private readonly dilateMat: THREE.ShaderMaterial;
  private readonly bokehMat: THREE.ShaderMaterial;
  private readonly copyMat: THREE.ShaderMaterial;
  private focusSmooth = 18;

  constructor(quality: Quality) {
    this.quality = quality;
    this.blit = new FullscreenPass();
    this.coc = makeColorTarget(1, 1);
    this.nearCoc = makeColorTarget(1, 1);
    this.blurred = makeColorTarget(1, 1);
    this.cocMat = makeShader(COC_FRAG, {
      tDepth: { value: null },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uFocus: { value: 18 },
      uFocal: { value: 0.04 },
      uFStop: { value: 8 },
      uMaxCoc: { value: 1 },
    });
    this.dilateMat = makeShader(NEAR_DILATE_FRAG, {
      tCoc: { value: null },
      uTexel: { value: new THREE.Vector2() },
    });
    this.bokehMat = makeShader(BOKEH_FRAG, {
      tColor: { value: null },
      tCoc: { value: null },
      tDepth: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uTaps: { value: qualityBudget(quality).dofTaps },
    });
    this.copyMat = makeShader(COPY_FRAG, { tColor: { value: null } });
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.bokehMat.uniforms.uTaps!.value = qualityBudget(quality).dofTaps;
  }

  setMode(mode: DofMode): void {
    this.mode = mode;
  }

  setUsage(driving: boolean, cinematic: boolean): void {
    this.driving = driving;
    this.cinematic = cinematic;
  }

  setFocus(distance: number, dt: number): void {
    const target = Math.max(1.2, distance);
    const blend = 1 - Math.exp(-Math.max(dt, 0) / 0.18);
    this.focusSmooth += (target - this.focusSmooth) * blend;
    this.focusDistance = this.focusSmooth;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const scale = this.quality === "low" ? 0.5 : 0.75;
    resizeTarget(this.coc, this.width * scale, this.height * scale);
    resizeTarget(this.nearCoc, this.width * scale, this.height * scale);
    resizeTarget(this.blurred, this.width, this.height);
  }

  apply(
    renderer: THREE.WebGLRenderer,
    input: THREE.Texture,
    depth: THREE.DepthTexture,
    camera: THREE.PerspectiveCamera,
    output: THREE.WebGLRenderTarget,
  ): void {
    const t0 = performance.now();
    const active = this.enabled && this.mode !== "off" && !(this.driving && this.mode === "subtle" && !this.cinematic && this.quality === "low");
    const subtleDrive = this.driving && this.mode === "subtle" && !this.cinematic;
    if (!active || (subtleDrive && this.mode === "off")) {
      this.copyMat.uniforms.tColor!.value = input;
      this.blit.draw(renderer, this.copyMat, output);
      this.lastMs = performance.now() - t0;
      return;
    }
    if (!this.enabled || this.mode === "off") {
      this.copyMat.uniforms.tColor!.value = input;
      this.blit.draw(renderer, this.copyMat, output);
      this.lastMs = performance.now() - t0;
      return;
    }

    const tune = dofTune(this.quality, this.driving, this.cinematic || this.mode === "cinematic");
    const maxCoc = subtleDrive ? 0.22 : this.mode === "cinematic" || this.cinematic ? 1.35 : 0.7;
    this.cocMat.uniforms.tDepth!.value = depth;
    this.cocMat.uniforms.uNear!.value = camera.near;
    this.cocMat.uniforms.uFar!.value = camera.far;
    this.cocMat.uniforms.uFocus!.value = this.focusDistance;
    this.cocMat.uniforms.uFocal!.value = tune.focal;
    this.cocMat.uniforms.uFStop!.value = subtleDrive ? 9.5 : tune.fStop;
    this.cocMat.uniforms.uMaxCoc!.value = maxCoc;
    this.blit.draw(renderer, this.cocMat, this.coc);

    this.dilateMat.uniforms.tCoc!.value = this.coc.texture;
    this.dilateMat.uniforms.uTexel!.value.set(1 / this.coc.width, 1 / this.coc.height);
    this.blit.draw(renderer, this.dilateMat, this.nearCoc);

    this.bokehMat.uniforms.tColor!.value = input;
    this.bokehMat.uniforms.tCoc!.value = this.nearCoc.texture;
    this.bokehMat.uniforms.tDepth!.value = depth;
    this.bokehMat.uniforms.uTexel!.value.set(1 / this.width, 1 / this.height);
    this.bokehMat.uniforms.uNear!.value = camera.near;
    this.bokehMat.uniforms.uFar!.value = camera.far;
    this.blit.draw(renderer, this.bokehMat, output);
    this.lastMs = performance.now() - t0;
  }

  dispose(): void {
    this.coc.dispose();
    this.nearCoc.dispose();
    this.blurred.dispose();
    this.cocMat.dispose();
    this.dilateMat.dispose();
    this.bokehMat.dispose();
    this.copyMat.dispose();
    this.blit.dispose();
  }
}
