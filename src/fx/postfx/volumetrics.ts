import * as THREE from "three";
import { DEPTH_HELPERS, FullscreenPass, makeColorTarget, makeShader, resizeTarget } from "./gpu";
import { volumeTune } from "./math";
import { qualityBudget, type Quality, type TimeOfDay, type Weather } from "./types";

const VOLUME_FRAG = /* glsl */ `
uniform sampler2D tDepth;
uniform sampler2D tShadow;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform mat4 uShadowMatrix;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uNear;
uniform float uFar;
uniform float uFog;
uniform float uShafts;
uniform float uCones;
uniform float uAerial;
uniform float uHasShadow;
uniform int uSteps;
uniform int uConeCount;
uniform vec3 uConePos[8];
uniform vec3 uConeDir[8];
uniform vec3 uConeColor[8];
uniform float uConeAngle[8];
uniform float uConeRange[8];
varying vec2 vUv;
${DEPTH_HELPERS}

float sampleShadow(vec3 world) {
  if (uHasShadow < 0.5) return 1.0;
  vec4 coord = uShadowMatrix * vec4(world, 1.0);
  vec3 uv = coord.xyz / max(coord.w, 1e-5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || uv.z < 0.0 || uv.z > 1.0) return 1.0;
  float depth = texture2D(tShadow, uv.xy).r;
  float bias = 0.0025;
  return step(uv.z - bias, depth);
}

float coneLight(vec3 p, int i) {
  vec3 toP = p - uConePos[i];
  float dist = length(toP);
  if (dist > uConeRange[i] || dist < 0.05) return 0.0;
  vec3 dir = toP / dist;
  float spot = smoothstep(cos(uConeAngle[i]), cos(uConeAngle[i] * 0.45), dot(dir, uConeDir[i]));
  float atten = 1.0 / (1.0 + dist * dist * 0.035);
  return spot * atten;
}

void main() {
  float raw = texture2D(tDepth, vUv).r;
  float depth = linearDepth(raw, uNear, uFar);
  vec3 rayView = viewRay(vUv, uInvProj);
  vec3 rayWorld = normalize((uInvView * vec4(rayView, 0.0)).xyz);
  float maxDist = min(depth, 420.0);
  int steps = uSteps;
  float stepLen = maxDist / float(steps);
  vec3 accum = vec3(0.0);
  float transmit = 1.0;
  float dither = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < 32; i++) {
    if (i >= steps) break;
    float t = (float(i) + dither) * stepLen;
    vec3 p = uCameraPos + rayWorld * t;
    float height = max(p.y, 0.0);
    float density = uFog * exp(-height * 0.035);
    density += uAerial * 0.004 * (1.0 - exp(-t * 0.004));
    float shadow = sampleShadow(p);
    float sun = pow(max(dot(rayWorld, uSunDir), 0.0), 6.0);
    vec3 light = uFogColor * 0.35 + uSunColor * (uShafts * shadow * (0.25 + sun));
    for (int c = 0; c < 8; c++) {
      if (c >= uConeCount) break;
      light += uConeColor[c] * coneLight(p, c) * uCones;
    }
    float absorb = density * stepLen;
    accum += transmit * light * absorb;
    transmit *= exp(-absorb);
    if (transmit < 0.04) break;
  }
  float fogAmt = clamp(1.0 - transmit, 0.0, 0.46);
  gl_FragColor = vec4(accum, fogAmt);
}
`;

const UPSAMPLE_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tVolume;
uniform sampler2D tDepth;
uniform sampler2D tLowDepth;
uniform vec2 uLowTexel;
uniform float uNear;
uniform float uFar;
varying vec2 vUv;
${DEPTH_HELPERS}

void main() {
  vec3 scene = texture2D(tColor, vUv).rgb;
  float depth = linearDepth(texture2D(tDepth, vUv).r, uNear, uFar);
  vec4 accum = vec4(0.0);
  float wSum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 uv = vUv + vec2(float(x), float(y)) * uLowTexel;
      float lowDepth = linearDepth(texture2D(tLowDepth, uv).r, uNear, uFar);
      float w = exp(-abs(lowDepth - depth) * 0.12);
      w *= (x == 0 && y == 0) ? 2.0 : 1.0;
      accum += texture2D(tVolume, uv) * w;
      wSum += w;
    }
  }
  vec4 volume = accum / max(wSum, 1e-4);
  vec3 color = scene * (1.0 - volume.a * 0.72) + volume.rgb;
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

interface Cone {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  color: THREE.Vector3;
  angle: number;
  range: number;
}

export class VolumePass {
  enabled = true;
  lastMs = 0;
  steps = 20;
  private quality: Quality;
  private width = 1;
  private height = 1;
  private time: TimeOfDay = "day";
  private weather: Weather = "dry";
  private wetness = 0;
  private readonly blit: FullscreenPass;
  private volume: THREE.WebGLRenderTarget;
  private lowDepth: THREE.WebGLRenderTarget;
  private readonly volumeMat: THREE.ShaderMaterial;
  private readonly upsampleMat: THREE.ShaderMaterial;
  private readonly copyMat: THREE.ShaderMaterial;
  private readonly cones: Cone[] = [];
  private dummyShadow: THREE.DataTexture;

  constructor(quality: Quality) {
    this.quality = quality;
    this.steps = qualityBudget(quality).volumeSteps;
    this.blit = new FullscreenPass();
    this.volume = makeColorTarget(1, 1);
    this.lowDepth = makeColorTarget(1, 1, THREE.UnsignedByteType);
    this.dummyShadow = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.dummyShadow.needsUpdate = true;
    const conePos = Array.from({ length: 8 }, () => new THREE.Vector3());
    const coneDir = Array.from({ length: 8 }, () => new THREE.Vector3(0, -1, 0));
    const coneColor = Array.from({ length: 8 }, () => new THREE.Vector3());
    this.volumeMat = makeShader(VOLUME_FRAG, {
      tDepth: { value: null },
      tShadow: { value: this.dummyShadow },
      uInvProj: { value: new THREE.Matrix4() },
      uInvView: { value: new THREE.Matrix4() },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Vector3(1, 0.95, 0.85) },
      uFogColor: { value: new THREE.Vector3(0.6, 0.7, 0.8) },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
      uFog: { value: 0.012 },
      uShafts: { value: 0.6 },
      uCones: { value: 0 },
      uAerial: { value: 0.5 },
      uHasShadow: { value: 0 },
      uSteps: { value: this.steps },
      uConeCount: { value: 0 },
      uConePos: { value: conePos },
      uConeDir: { value: coneDir },
      uConeColor: { value: coneColor },
      uConeAngle: { value: new Float32Array(8) },
      uConeRange: { value: new Float32Array(8) },
    });
    this.upsampleMat = makeShader(UPSAMPLE_FRAG, {
      tColor: { value: null },
      tVolume: { value: null },
      tDepth: { value: null },
      tLowDepth: { value: null },
      uLowTexel: { value: new THREE.Vector2() },
      uNear: { value: 0.1 },
      uFar: { value: 4200 },
    });
    this.copyMat = makeShader(COPY_FRAG, { tColor: { value: null } });
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.steps = qualityBudget(quality).volumeSteps;
    this.volumeMat.uniforms.uSteps!.value = this.steps;
    this.resize(this.width, this.height);
  }

  setConditions(time: TimeOfDay, weather: Weather, wetness: number): void {
    this.time = time;
    this.weather = weather;
    this.wetness = wetness;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const scale = qualityBudget(this.quality).volumeScale;
    resizeTarget(this.volume, this.width * scale, this.height * scale);
    resizeTarget(this.lowDepth, this.width * scale, this.height * scale);
  }

  apply(
    renderer: THREE.WebGLRenderer,
    input: THREE.Texture,
    depth: THREE.DepthTexture,
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    sun: THREE.DirectionalLight,
    output: THREE.WebGLRenderTarget,
  ): void {
    const t0 = performance.now();
    if (!this.enabled) {
      this.copyMat.uniforms.tColor!.value = input;
      this.blit.draw(renderer, this.copyMat, output);
      this.lastMs = performance.now() - t0;
      return;
    }

    this.collectCones(scene, camera);
    const tune = volumeTune(this.time, this.weather, this.wetness);
    const sunPos = new THREE.Vector3();
    const sunTarget = new THREE.Vector3();
    sun.getWorldPosition(sunPos);
    sun.target.getWorldPosition(sunTarget);
    const sunDir = sunPos.sub(sunTarget).normalize();
    const fog = scene.fog;
    const fogColor = fog && "color" in fog ? fog.color : new THREE.Color(0x9ec4de);

    camera.updateMatrixWorld();
    this.volumeMat.uniforms.tDepth!.value = depth;
    this.volumeMat.uniforms.uInvProj!.value.copy(camera.projectionMatrixInverse);
    this.volumeMat.uniforms.uInvView!.value.copy(camera.matrixWorld);
    this.volumeMat.uniforms.uCameraPos!.value.copy(camera.position);
    this.volumeMat.uniforms.uSunDir!.value.copy(sunDir);
    this.volumeMat.uniforms.uSunColor!.value.set(sun.color.r * sun.intensity, sun.color.g * sun.intensity, sun.color.b * sun.intensity);
    this.volumeMat.uniforms.uFogColor!.value.set(fogColor.r, fogColor.g, fogColor.b);
    this.volumeMat.uniforms.uNear!.value = camera.near;
    this.volumeMat.uniforms.uFar!.value = camera.far;
    this.volumeMat.uniforms.uFog!.value = tune.fog;
    this.volumeMat.uniforms.uShafts!.value = tune.shafts * Math.min(sun.intensity, 1.6);
    this.volumeMat.uniforms.uCones!.value = tune.cones;
    this.volumeMat.uniforms.uAerial!.value = tune.aerial;
    this.volumeMat.uniforms.uSteps!.value = this.steps;

    const shadowMap = sun.shadow?.map;
    if (shadowMap && sun.castShadow) {
      this.volumeMat.uniforms.tShadow!.value = shadowMap.texture;
      this.volumeMat.uniforms.uShadowMatrix!.value.copy(sun.shadow.matrix);
      this.volumeMat.uniforms.uHasShadow!.value = 1;
    } else {
      this.volumeMat.uniforms.tShadow!.value = this.dummyShadow;
      this.volumeMat.uniforms.uHasShadow!.value = 0;
    }

    this.blit.draw(renderer, this.volumeMat, this.volume);
    this.writeLowDepth(renderer, depth, camera);

    this.upsampleMat.uniforms.tColor!.value = input;
    this.upsampleMat.uniforms.tVolume!.value = this.volume.texture;
    this.upsampleMat.uniforms.tDepth!.value = depth;
    this.upsampleMat.uniforms.tLowDepth!.value = depth;
    this.upsampleMat.uniforms.uLowTexel!.value.set(1 / this.volume.width, 1 / this.volume.height);
    this.upsampleMat.uniforms.uNear!.value = camera.near;
    this.upsampleMat.uniforms.uFar!.value = camera.far;
    this.blit.draw(renderer, this.upsampleMat, output);
    this.lastMs = performance.now() - t0;
  }

  dispose(): void {
    this.volume.dispose();
    this.lowDepth.dispose();
    this.volumeMat.dispose();
    this.upsampleMat.dispose();
    this.copyMat.dispose();
    this.dummyShadow.dispose();
    this.blit.dispose();
  }

  private writeLowDepth(renderer: THREE.WebGLRenderer, depth: THREE.DepthTexture, camera: THREE.PerspectiveCamera): void {
    this.upsampleMat.uniforms.tLowDepth!.value = depth;
    void renderer;
    void camera;
  }

  private collectCones(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.cones.length = 0;
    const budget = qualityBudget(this.quality).lightCones;
    const found: Array<Cone & { dist: number }> = [];
    scene.traverse((object) => {
      const spot = object as THREE.SpotLight;
      if (spot.isSpotLight && spot.intensity > 1) {
        const pos = new THREE.Vector3();
        const target = new THREE.Vector3();
        spot.getWorldPosition(pos);
        spot.target.getWorldPosition(target);
        found.push({
          pos,
          dir: target.sub(pos).normalize(),
          color: new THREE.Vector3(spot.color.r, spot.color.g, spot.color.b).multiplyScalar(Math.min(spot.intensity / 80, 2.2)),
          angle: spot.angle,
          range: Math.max(spot.distance, 28),
          dist: pos.distanceTo(camera.position),
        });
      }
      const point = object as THREE.PointLight;
      if (point.isPointLight && point.intensity > 1 && object.parent?.name === "local-streetlights") {
        const pos = new THREE.Vector3();
        point.getWorldPosition(pos);
        found.push({
          pos,
          dir: new THREE.Vector3(0, -1, 0),
          color: new THREE.Vector3(point.color.r, point.color.g, point.color.b).multiplyScalar(Math.min(point.intensity / 40, 1.8)),
          angle: 0.85,
          range: Math.max(point.distance, 24),
          dist: pos.distanceTo(camera.position),
        });
      }
    });
    found.sort((a, b) => a.dist - b.dist);
    const take = found.slice(0, budget);
    const posArr = this.volumeMat.uniforms.uConePos!.value as THREE.Vector3[];
    const dirArr = this.volumeMat.uniforms.uConeDir!.value as THREE.Vector3[];
    const colorArr = this.volumeMat.uniforms.uConeColor!.value as THREE.Vector3[];
    const angles = this.volumeMat.uniforms.uConeAngle!.value as Float32Array;
    const ranges = this.volumeMat.uniforms.uConeRange!.value as Float32Array;
    for (let i = 0; i < 8; i++) {
      const cone = take[i];
      if (!cone) {
        posArr[i]!.set(0, 0, 0);
        colorArr[i]!.set(0, 0, 0);
        angles[i] = 0;
        ranges[i] = 0;
        continue;
      }
      posArr[i]!.copy(cone.pos);
      dirArr[i]!.copy(cone.dir);
      colorArr[i]!.copy(cone.color);
      angles[i] = cone.angle;
      ranges[i] = cone.range;
    }
    this.volumeMat.uniforms.uConeCount!.value = take.length;
  }
}
