import * as THREE from "three";
import { DEPTH_HELPERS, FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { clamp, finiteOr } from "./math";
import type { FxState, PostfxToggles, Quality } from "./types";

const budgets = {
  low: { taps: 8, scale: 0.5 },
  medium: { taps: 12, scale: 0.65 },
  high: { taps: 16, scale: 0.8 },
};

export function motionBudget(quality: Quality) {
  return budgets[quality];
}

export function motionStrength(state: FxState): number {
  if (state.inMenu || state.cameraMode === "overhead") return 0;
  const speed = clamp((finiteOr(state.speedKmh, 0) - 60) / 190, 0, 1);
  return speed * (state.cameraMode === "cockpit" ? 0.22 : 1);
}

const COMMON = /* glsl */ `
${DEPTH_HELPERS}
varying vec2 vUv;
uniform sampler2D tColor, tDepth;
uniform mat4 reprojection;
uniform vec2 size, planes;
uniform float exposure;
uniform bool chase;

vec2 motionPixels(out float z) {
  // Current clip to previous clip, with perspective divide after reprojection.
  float d = texture2D(tDepth, vUv).r;
  z = linearDepth(d, planes.x, planes.y);
  vec4 old = reprojection * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  if (old.w <= 0.0 || d >= 1.0) return vec2(0.0);
  vec2 delta = (vUv - (old.xy / old.w * 0.5 + 0.5)) * size;
  // Compensate for perspective compression over long software-rendered frames.
  delta *= exposure * clamp(old.w, 0.5, 8.0);
  if (chase) {
    vec2 center = abs(vUv - vec2(0.5, 0.34));
    // The vertical FOV stays fixed, so the car fills more of a narrow viewport.
    center.x *= min(1.0, size.x / size.y);
    float mask = smoothstep(0.18, 0.26, max(center.x, center.y));
    delta *= max(mask, smoothstep(15.0, 22.0, z));
  } else {
    delta *= smoothstep(2.0, 4.0, z);
  }
  return delta * min(1.0, 32.0 / max(length(delta), 0.001));
}
`;

const GATHER = /* glsl */ `
${COMMON}
uniform int taps;
void main() {
  float z;
  vec2 velocity = motionPixels(z);
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  if (length(velocity) > 0.5) {
    for (int i = 0; i < 16; ++i) {
      if (i >= taps) break;
      float t = (float(i) + 0.5) / float(taps) - 0.5;
      vec2 uv = vUv + velocity * t / size;
      float sampleZ = linearDepth(texture2D(tDepth, uv).r, planes.x, planes.y);
      float error = abs(sampleZ - z) / z;
      float w = 1.0 - smoothstep(0.06, 0.18, error);
      sum += texture2D(tColor, uv).rgb * w;
      weight += w;
    }
  }
  vec3 color = weight > 0.001 ? sum / weight : texture2D(tColor, vUv).rgb;
  gl_FragColor = vec4(color, z);
}
`;

// Resolve against full resolution depth to keep silhouettes and static pixels sharp.
const RESOLVE = /* glsl */ `
${COMMON}
uniform sampler2D tBlur;
void main() {
  float z;
  float weight = smoothstep(0.5, 2.0, length(motionPixels(z)));
  vec4 blur = texture2D(tBlur, vUv);
  weight *= 1.0 - smoothstep(0.05, 0.16, abs(blur.a - z) / z);
  gl_FragColor = vec4(mix(texture2D(tColor, vUv).rgb, blur.rgb, weight), 1.0);
}
`;

export class MotionBlurPass {
  strength = 0;
  private readonly projection = new THREE.Matrix4();
  private readonly previous = new THREE.Matrix4();
  private readonly current = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private mode = "";
  private replay = false;
  private readonly target = makeColorTarget(1, 1);
  private readonly pass = new FullscreenPass();
  private readonly uniforms = {
    tDepth: { value: null as THREE.Texture | null },
    tColor: { value: null as THREE.Texture | null },
    tBlur: { value: this.target.texture },
    size: { value: new THREE.Vector2() },
    planes: { value: new THREE.Vector2() },
    reprojection: { value: new THREE.Matrix4() },
    exposure: { value: 0 },
    taps: { value: 8 },
    chase: { value: false },
  };
  private readonly gather = makeShader(GATHER, this.uniforms);
  private readonly resolve = makeShader(RESOLVE, this.uniforms);

  reset(): void {
    this.mode = "";
    this.strength = 0;
  }

  apply(renderer: THREE.WebGLRenderer, source: THREE.WebGLRenderTarget, depth: THREE.Texture,
    camera: THREE.PerspectiveCamera, output: THREE.WebGLRenderTarget, quality: Quality,
    settings: PostfxToggles, state: FxState, dt: number): boolean {
    this.strength = 0;
    if (state.inMenu) {
      this.reset();
      return false;
    }
    this.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const cut = this.mode !== state.cameraMode || this.replay !== state.inReplay ||
      !this.projection.equals(camera.projectionMatrix) ||
      this.orientation.angleTo(camera.quaternion) > Math.PI / 4 ||
      this.position.distanceTo(camera.position) > 5 + state.speedKmh / 3.6 * dt * 1.8;
    const active = !cut && dt > 0 && settings.motionBlur && settings.shutterAngle > 0 &&
      !this.previous.equals(this.current);
    const u = this.uniforms;
    this.strength = active ? motionStrength(state) : 0;
    if (this.strength > 0) {
      u.reprojection.value.copy(this.current).invert().premultiply(this.previous);
    }
    // Track the last presented camera even when the effect costs zero draws.
    this.previous.copy(this.current);
    this.projection.copy(camera.projectionMatrix);
    this.position.copy(camera.position);
    this.orientation.copy(camera.quaternion);
    this.mode = state.cameraMode;
    this.replay = state.inReplay;
    if (!this.strength) return false;

    const { taps, scale } = motionBudget(quality);
    const { width, height } = source;
    resizeTarget(this.target, width * scale, height * scale);
    u.tDepth.value = depth;
    u.tColor.value = source.texture;
    u.size.value.set(width, height);
    u.planes.value.set(camera.near, camera.far);
    u.taps.value = taps;
    u.chase.value = state.cameraMode === "chase";
    // A fixed 24 fps shutter reference keeps exposure independent of display rate.
    u.exposure.value = this.strength * settings.shutterAngle / (360 * 24 * Math.max(dt, 1 / 240));
    this.pass.draw(renderer, this.gather, this.target);
    this.pass.draw(renderer, this.resolve, output);
    return true;
  }

  dispose(): void {
    this.pass.dispose();
    this.target.dispose();
    this.gather.dispose();
    this.resolve.dispose();
  }
}
