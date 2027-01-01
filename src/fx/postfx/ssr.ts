import * as THREE from "three";
import { FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { qualityBudget, type Quality, type Weather } from "./types";

export function ssrStrength(wetness: number, cameraHeight: number, weather: Weather): number {
  if (!Number.isFinite(wetness) || !Number.isFinite(cameraHeight) || weather === "snow") return 0;
  const { smoothstep } = THREE.MathUtils;
  return smoothstep(wetness, 0.08, 0.48) * smoothstep(cameraHeight, 0.05, 0.45)
    * (1 - smoothstep(cameraHeight, 6, 20));
}

const COMMON = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uInverseProjection;
uniform mat4 uCameraWorld;

vec3 positionAt(vec2 uv, float depth) {
  vec4 p = uInverseProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

vec3 surface(vec2 uv) {
  return positionAt(uv, texture2D(tDepth, uv).r);
}

// The roads are ribbons at y=0.035 m. Exclude ground, sidewalks, lake and tall geometry.
float roadMask(vec3 world) {
  return 1.0 - smoothstep(0.007, 0.018, abs(world.y - 0.035));
}
`;

const TRACE = COMMON + /* glsl */ `
uniform mat4 uProjection;
uniform int uSteps;
uniform float uStrength;

// Use the nearer neighbour on each axis to avoid tilting the normal at silhouettes.
vec3 tangentAt(vec3 p, vec2 uv, vec2 delta) {
  vec3 a = p - surface(uv - delta);
  vec3 b = surface(uv + delta) - p;
  return dot(a,a) < dot(b,b) ? a : b;
}

float edgeFade(vec2 uv) {
  vec2 edge = min(uv, 1.0 - uv);
  return smoothstep(0.0, 0.045, min(edge.x, edge.y));
}

void main() {
  gl_FragColor = vec4(0.0);
  vec2 pixel = 1.0 / vec2(textureSize(tDepth, 0));
  vec2 uv = (floor(vUv / pixel) + 0.5) * pixel;
  float depth = texture2D(tDepth, uv).r;
  if (depth >= 1.0) return;
  vec3 p = positionAt(uv, depth);
  vec3 world = (uCameraWorld * vec4(p, 1.0)).xyz;
  float mask = roadMask(world);
  if (mask <= 0.0 || p.z < -65.0) return;
  vec3 n = cross(tangentAt(p, uv, vec2(pixel.x, 0.0)), tangentAt(p, uv, vec2(0.0, pixel.y)));
  if (dot(n,n) < 1e-16) return;
  n = normalize(n);
  float up = (mat3(uCameraWorld) * n).y;
  mask *= smoothstep(0.85, 0.98, up);
  if (mask <= 0.0) return;

  vec3 incident = normalize(p);
  vec3 ray = reflect(incident, n);
  if (ray.z >= -0.02) return;
  // Project both endpoints. Screen coordinates and window depth interpolate linearly together.
  vec4 clip = uProjection * vec4(p + 155.0 * ray, 1.0);
  vec3 start = vec3(uv, depth);
  vec3 stride = (clip.xyz / clip.w * 0.5 + 0.5 - start) / float(uSteps);
  vec3 front = start;
  for (int i = 0; i < uSteps; ++i) {
    vec3 back = front + stride;
    if (edgeFade(back.xy) <= 0.0) return;
    if (back.z >= texture2D(tDepth, back.xy).r) {
      for (int j = 0; j < 4; ++j) {
        vec3 mid = 0.5 * (front + back);
        if (mid.z >= texture2D(tDepth, mid.xy).r) back = mid;
        else front = mid;
      }
      vec3 hit = surface(back.xy);
      float error = hit.z - positionAt(back.xy, back.z).z;
      float confidence = 1.0 - smoothstep(0.15, 0.35 - hit.z * 0.075, error);
      confidence *= smoothstep(0.08, 0.45, p.z - hit.z);
      confidence *= edgeFade(back.xy) * edgeFade(uv) * (1.0 - smoothstep(35.0, 65.0, -p.z));
      // Wet asphalt, with smoother pools fixed in world space.
      float pools = smoothstep(-0.6, 0.55, sin(world.x * 1.8 + world.z) * cos(world.z * 1.4));
      float roughness = mix(0.32, 0.075, pools * uStrength);
      float fresnel = pow(1.0 - clamp(dot(-incident, n), 0.0, 1.0), 4.0);
      float weight = confidence * mask * uStrength * mix(0.59, 0.96, fresnel) * (1.0 - roughness);
      vec2 radius = vec2(0.0, pixel.y * roughness * 5.0);
      vec3 color = texture2D(tColor, back.xy).rgb * 0.5
        + (texture2D(tColor, back.xy + radius).rgb + texture2D(tColor, back.xy - radius).rgb) * 0.25;
      gl_FragColor = vec4(color * weight, weight);
      return;
    }
    front = back;
  }
}
`;

const RESOLVE = COMMON + /* glsl */ `
uniform sampler2D tReflection;
void main() {
  vec4 base = texture2D(tColor, vUv);
  gl_FragColor = base;
  vec3 world = (uCameraWorld * vec4(surface(vUv), 1.0)).xyz;
  float mask = roadMask(world);
  if (mask <= 0.0) return;
  // Premultiplied confidence keeps misses transparent during filtered upsampling.
  vec2 d = 0.65 / vec2(textureSize(tReflection, 0));
  vec4 reflected = texture2D(tReflection, vUv) * 0.5;
  reflected += (texture2D(tReflection, vUv + vec2(d.x, 0.0))
              + texture2D(tReflection, vUv - vec2(d.x, 0.0))
              + texture2D(tReflection, vUv + vec2(0.0, d.y))
              + texture2D(tReflection, vUv - vec2(0.0, d.y))) * 0.125;
  gl_FragColor.rgb = base.rgb * (1.0 - mask * reflected.a) + mask * reflected.rgb;
}
`;

export class SsrPass {
  private readonly pass = new FullscreenPass();
  private readonly reflection = makeColorTarget(1, 1);
  private readonly common = {
    tColor: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uCameraWorld: { value: new THREE.Matrix4() },
    uInverseProjection: { value: new THREE.Matrix4() },
  };
  private readonly trace = makeShader(TRACE, {
    ...this.common, uProjection: { value: new THREE.Matrix4() }, uSteps: { value: 0 }, uStrength: { value: 0 },
  });
  private readonly resolve = makeShader(RESOLVE, { ...this.common, tReflection: { value: this.reflection.texture } });

  apply(renderer: THREE.WebGLRenderer, color: THREE.Texture, depth: THREE.DepthTexture,
    camera: THREE.PerspectiveCamera, output: THREE.WebGLRenderTarget, quality: Quality, strength: number): void {
    const { ssrScale, ssrSteps } = qualityBudget(quality);
    resizeTarget(this.reflection, output.width * ssrScale, output.height * ssrScale);
    this.common.tColor.value = color;
    this.common.tDepth.value = depth;
    this.common.uCameraWorld.value.copy(camera.matrixWorld);
    this.common.uInverseProjection.value.copy(camera.projectionMatrixInverse);
    this.trace.uniforms.uProjection!.value.copy(camera.projectionMatrix);
    this.trace.uniforms.uSteps!.value = ssrSteps;
    this.trace.uniforms.uStrength!.value = strength;
    this.pass.draw(renderer, this.trace, this.reflection);
    this.pass.draw(renderer, this.resolve, output);
  }

  dispose(): void {
    this.reflection.dispose();
    this.trace.dispose();
    this.resolve.dispose();
    this.pass.dispose();
  }
}
