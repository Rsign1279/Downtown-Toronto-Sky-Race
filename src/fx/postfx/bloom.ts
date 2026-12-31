import * as THREE from "three";
import { FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { bloomTune } from "./math";
import { qualityBudget, type Quality, type TimeOfDay, type Weather } from "./types";

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform float uThreshold;
uniform float uKnee;
uniform float uClamp;
varying vec2 vUv;

vec3 fireflyClamp(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  float scale = peak > uClamp ? uClamp / peak : 1.0;
  return c * scale;
}

void main() {
  vec3 color = fireflyClamp(texture2D(tColor, vUv).rgb);
  if (color.r != color.r || color.g != color.g || color.b != color.b) color = vec3(0.0);
  color = min(color, vec3(32.0));
  float brightness = max(color.r, max(color.g, color.b));
  float knee = max(uKnee, 1e-4);
  float soft = brightness - uThreshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee);
  float contrib = max(soft, brightness - uThreshold);
  contrib /= max(brightness, 1e-4);
  vec3 halo = color * contrib;
  gl_FragColor = vec4(halo, 1.0);
}
`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uTexel;
uniform float uKaris;
varying vec2 vUv;

vec3 tap(vec2 uv) {
  return texture2D(tColor, uv).rgb;
}

float karis(vec3 c) {
  return mix(1.0, 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))), uKaris);
}

void main() {
  vec2 uv = vUv;
  vec2 t = uTexel;
  vec3 a = tap(uv + vec2(-2.0, 2.0) * t);
  vec3 b = tap(uv + vec2( 0.0, 2.0) * t);
  vec3 c = tap(uv + vec2( 2.0, 2.0) * t);
  vec3 d = tap(uv + vec2(-2.0, 0.0) * t);
  vec3 e = tap(uv);
  vec3 f = tap(uv + vec2( 2.0, 0.0) * t);
  vec3 g = tap(uv + vec2(-2.0,-2.0) * t);
  vec3 h = tap(uv + vec2( 0.0,-2.0) * t);
  vec3 i = tap(uv + vec2( 2.0,-2.0) * t);
  vec3 j = tap(uv + vec2(-1.0, 1.0) * t);
  vec3 k = tap(uv + vec2( 1.0, 1.0) * t);
  vec3 l = tap(uv + vec2(-1.0,-1.0) * t);
  vec3 m = tap(uv + vec2( 1.0,-1.0) * t);

  vec3 g0 = (a + b + d + e) * 0.25;
  vec3 g1 = (b + c + e + f) * 0.25;
  vec3 g2 = (d + e + g + h) * 0.25;
  vec3 g3 = (e + f + h + i) * 0.25;
  vec3 g4 = (j + k + l + m) * 0.25;
  float w0 = karis(g0) * 0.125;
  float w1 = karis(g1) * 0.125;
  float w2 = karis(g2) * 0.125;
  float w3 = karis(g3) * 0.125;
  float w4 = karis(g4) * 0.5;
  float wSum = max(w0 + w1 + w2 + w3 + w4, 1e-4);
  vec3 color = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / wSum;
  gl_FragColor = vec4(color, 1.0);
}
`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tPrev;
uniform vec2 uTexel;
uniform float uRadius;
varying vec2 vUv;

void main() {
  vec2 t = uTexel * uRadius;
  vec3 color = texture2D(tColor, vUv).rgb * 4.0;
  color += texture2D(tColor, vUv + vec2(-1.0, 0.0) * t).rgb * 2.0;
  color += texture2D(tColor, vUv + vec2( 1.0, 0.0) * t).rgb * 2.0;
  color += texture2D(tColor, vUv + vec2( 0.0, 1.0) * t).rgb * 2.0;
  color += texture2D(tColor, vUv + vec2( 0.0,-1.0) * t).rgb * 2.0;
  color += texture2D(tColor, vUv + vec2(-1.0, 1.0) * t).rgb;
  color += texture2D(tColor, vUv + vec2( 1.0, 1.0) * t).rgb;
  color += texture2D(tColor, vUv + vec2(-1.0,-1.0) * t).rgb;
  color += texture2D(tColor, vUv + vec2( 1.0,-1.0) * t).rgb;
  color *= 1.0 / 16.0;
  vec3 prev = texture2D(tPrev, vUv).rgb;
  gl_FragColor = vec4(prev + color, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform float uIntensity;
varying vec2 vUv;

void main() {
  vec3 scene = texture2D(tColor, vUv).rgb;
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 color = scene + bloom * uIntensity;
  gl_FragColor = vec4(color, 1.0);
}
`;

export class BloomPass {
  enabled = true;
  private quality: Quality;
  private width = 1;
  private height = 1;
  private mips: THREE.WebGLRenderTarget[] = [];
  private ups: THREE.WebGLRenderTarget[] = [];
  private bright: THREE.WebGLRenderTarget;
  private readonly blit: FullscreenPass;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private threshold = 1.05;
  private intensity = 0.32;
  private radius = 0.72;
  lastMs = 0;

  constructor(quality: Quality) {
    this.quality = quality;
    this.blit = new FullscreenPass();
    this.bright = makeColorTarget(1, 1);
    this.brightMat = makeShader(BRIGHT_FRAG, {
      tColor: { value: null },
      uThreshold: { value: this.threshold },
      uKnee: { value: 0.55 },
      uClamp: { value: 16 },
    });
    this.downMat = makeShader(DOWN_FRAG, {
      tColor: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uKaris: { value: 1 },
    });
    this.upMat = makeShader(UP_FRAG, {
      tColor: { value: null },
      tPrev: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uRadius: { value: 1 },
    });
    this.compositeMat = makeShader(COMPOSITE_FRAG, {
      tColor: { value: null },
      tBloom: { value: null },
      uIntensity: { value: this.intensity },
    });
    this.rebuild();
  }

  get mipCount(): number {
    return this.mips.length;
  }

  setQuality(quality: Quality): void {
    if (this.quality === quality) return;
    this.quality = quality;
    this.rebuild();
    this.resize(this.width, this.height);
  }

  setConditions(time: TimeOfDay, weather: Weather): void {
    const tune = bloomTune(time, weather);
    this.threshold = tune.threshold;
    this.intensity = tune.intensity;
    this.radius = tune.radius;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    let w = Math.max(1, Math.floor(this.width / 2));
    let h = Math.max(1, Math.floor(this.height / 2));
    resizeTarget(this.bright, w, h);
    w = Math.max(1, Math.floor(w / 2));
    h = Math.max(1, Math.floor(h / 2));
    for (const mip of this.mips) {
      resizeTarget(mip, w, h);
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
    }
    for (let i = 0; i < this.ups.length; i++) {
      const mip = this.mips[i]!;
      resizeTarget(this.ups[i]!, i === this.ups.length - 1 ? this.bright.width : mip.width, i === this.ups.length - 1 ? this.bright.height : mip.height);
    }
  }

  apply(renderer: THREE.WebGLRenderer, input: THREE.Texture, output: THREE.WebGLRenderTarget): void {
    const t0 = performance.now();
    if (!this.enabled) {
      this.compositeMat.uniforms.tColor!.value = input;
      this.compositeMat.uniforms.tBloom!.value = input;
      this.compositeMat.uniforms.uIntensity!.value = 0;
      this.blit.draw(renderer, this.compositeMat, output);
      this.lastMs = performance.now() - t0;
      return;
    }

    this.brightMat.uniforms.tColor!.value = input;
    this.brightMat.uniforms.uThreshold!.value = this.threshold;
    this.blit.draw(renderer, this.brightMat, this.bright);

    let src: THREE.Texture = this.bright.texture;
    let srcW = this.bright.width;
    let srcH = this.bright.height;
    for (let i = 0; i < this.mips.length; i++) {
      const mip = this.mips[i]!;
      this.downMat.uniforms.tColor!.value = src;
      this.downMat.uniforms.uTexel!.value.set(1 / Math.max(srcW, 1), 1 / Math.max(srcH, 1));
      this.downMat.uniforms.uKaris!.value = i === 0 ? 1 : 0.35;
      this.blit.draw(renderer, this.downMat, mip);
      src = mip.texture;
      srcW = mip.width;
      srcH = mip.height;
    }

    let lower = this.mips[this.mips.length - 1]!;
    for (let i = this.mips.length - 2; i >= 0; i--) {
      const dest = this.ups[i]!;
      const base = this.mips[i]!;
      this.upMat.uniforms.tColor!.value = lower.texture;
      this.upMat.uniforms.tPrev!.value = base.texture;
      this.upMat.uniforms.uTexel!.value.set(1 / Math.max(lower.width, 1), 1 / Math.max(lower.height, 1));
      this.upMat.uniforms.uRadius!.value = this.radius;
      this.blit.draw(renderer, this.upMat, dest);
      lower = dest;
    }
    const last = this.ups[this.mips.length - 1]!;
    this.upMat.uniforms.tColor!.value = lower.texture;
    this.upMat.uniforms.tPrev!.value = this.bright.texture;
    this.upMat.uniforms.uTexel!.value.set(1 / Math.max(lower.width, 1), 1 / Math.max(lower.height, 1));
    this.upMat.uniforms.uRadius!.value = this.radius;
    this.blit.draw(renderer, this.upMat, last);

    this.compositeMat.uniforms.tColor!.value = input;
    this.compositeMat.uniforms.tBloom!.value = last.texture;
    this.compositeMat.uniforms.uIntensity!.value = this.intensity;
    this.blit.draw(renderer, this.compositeMat, output);
    this.lastMs = performance.now() - t0;
  }

  dispose(): void {
    this.bright.dispose();
    for (const mip of this.mips) mip.dispose();
    for (const up of this.ups) up.dispose();
    this.brightMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.compositeMat.dispose();
    this.blit.dispose();
  }

  private rebuild(): void {
    for (const mip of this.mips) mip.dispose();
    for (const up of this.ups) up.dispose();
    const count = qualityBudget(this.quality).bloomMips;
    this.mips = Array.from({ length: count }, () => makeColorTarget(1, 1));
    this.ups = Array.from({ length: count }, () => makeColorTarget(1, 1));
  }
}
