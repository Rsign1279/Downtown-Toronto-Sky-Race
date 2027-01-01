import * as THREE from "three";
import { billowNoise, CLOUD_BASE, CLOUD_DEPTH, CLOUD_TILE, cloudMap } from "./cloudField";
import type { LightingQuality } from "./types";

export interface CloudBudget {
  width: number;
  height: number;
  /** Samples along each view ray while the panorama is drawn. */
  steps: number;
  /** Samples from each of those toward the sun. */
  lightSteps: number;
  /** Side of the cloud map and of the billow volume. */
  map: number;
  volume: number;
  /** Seconds between redraws, and how many frames share one redraw. 0 keeps the first drawing and only drifts it. */
  refresh: number;
  slices: number;
}

// The clouds are marched into a panorama once, then the sky reads that picture back.
// A frame only pays for two texture reads and, now and then, one thin slice of the next picture.
export function cloudBudget(quality: LightingQuality, software: boolean): CloudBudget {
  if (software) return { width: 512, height: 128, steps: 28, lightSteps: 2, map: 256, volume: 32, refresh: 0, slices: 1 };
  if (quality === "low") return { width: 1024, height: 256, steps: 36, lightSteps: 3, map: 256, volume: 32, refresh: 0, slices: 1 };
  if (quality === "medium") return { width: 2048, height: 512, steps: 56, lightSteps: 4, map: 512, volume: 64, refresh: 40, slices: 64 };
  return { width: 4096, height: 1024, steps: 84, lightSteps: 5, map: 512, volume: 64, refresh: 24, slices: 128 };
}

const WIND = { x: 7.5, z: 3.2 };
const BLEND_SECONDS = 5;
/** How the panorama spreads height over its rows, with more of them near the horizon. */
const ROW_CURVE = 0.75;

/** Reads the panorama. Each picture was drawn at its own moment, so it is slid along the cloud layer to now. */
export const CLOUD_SAMPLE = /* glsl */ `
uniform sampler2D cloudNow;
uniform sampler2D cloudNext;
uniform vec2 cloudShiftNow;
uniform vec2 cloudShiftNext;
uniform float cloudBlend;
uniform vec2 cloudTexel;
vec2 cloudUv(vec3 dir, vec2 shift) {
  vec3 d = normalize(vec3(dir.x - shift.x * dir.y, dir.y, dir.z - shift.y * dir.y));
  float up = asin(clamp(d.y, 0.0, 1.0)) * 0.63661977;
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, pow(up, ${ROW_CURVE.toFixed(4)}));
}
// Four taps half a texel apart round off the grid that one tap shows when the picture is stretched.
vec4 cloudTap(sampler2D picture, vec2 uv) {
#ifdef CLOUD_SMOOTH
  vec4 o = vec4(0.3, 0.55, -0.3, -0.55) * cloudTexel.xyxy;
  return 0.25 * (textureLod(picture, uv + o.xw, 0.0) + textureLod(picture, uv + o.zy, 0.0)
    + textureLod(picture, uv + vec2(0.55, 0.3) * cloudTexel, 0.0) + textureLod(picture, uv - vec2(0.55, 0.3) * cloudTexel, 0.0));
#else
  return textureLod(picture, uv, 0.0);
#endif
}
vec4 cloudAt(vec3 dir) {
  vec4 seen = cloudTap(cloudNow, cloudUv(dir, cloudShiftNow));
  if (cloudBlend > 0.0) seen = mix(seen, cloudTap(cloudNext, cloudUv(dir, cloudShiftNext)), cloudBlend);
  return seen;
}
`;

const BAKE_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler2D map;
uniform sampler3D billow;
uniform vec3 sunDir;
uniform vec2 origin;
uniform float overcast;
varying vec2 vUv;
const float BASE = ${CLOUD_BASE.toFixed(1)};
const float DEPTH = ${CLOUD_DEPTH.toFixed(1)};
const float TILE = ${CLOUD_TILE.toFixed(1)};

// Metres of cloud above this point, before the surface is carved.
float roofAt(vec2 p) {
  return textureLod(map, p / TILE, 0.0).r * DEPTH;
}

float density(vec3 p, bool fine) {
  float h = p.y - BASE;
  if (h < 0.0 || h > DEPTH) return 0.0;
  if (roofAt(p.xz) < 4.0) return 0.0;
  // Bending the map by the billows gives the sides overhangs and hides the grid it is stored on.
  float puff = textureLod(billow, p / 1400.0, 0.0).r;
  float twist = textureLod(billow, p.zxy / 1100.0 + 0.5, 0.0).r;
  float roof = roofAt(p.xz + (vec2(puff, twist) - 0.5) * 300.0);
  float inside = roof - h;
  if (inside < 0.0) return 0.0;
  float carve = (0.84 - puff) * mix(150.0, 470.0, smoothstep(150.0, 900.0, roof));
  if (fine) {
    carve += (0.74 - textureLod(billow, p / 420.0 + 0.37, 0.0).r) * 150.0;
    carve += (0.7 - textureLod(billow, p / 150.0 + 0.61, 0.0).r) * 42.0;
  }
  float body = smoothstep(0.0, 34.0, inside - carve);
  // The base is level but not ruled with a ruler.
  return body * smoothstep(0.0, 60.0, h - 40.0 * puff);
}

float toSun(vec3 p) {
  float depth = 0.0;
  float far = 34.0;
  float last = 0.0;
  for (int i = 0; i < LIGHT_STEPS; i++) {
    depth += density(p + sunDir * (last + far) * 0.5, i < 2) * (far - last);
    last = far;
    far *= 2.35;
  }
  return depth;
}

vec4 heaps(vec3 dir) {
  float start = BASE / dir.y;
  float end = (BASE + DEPTH) / dir.y;
  // Presets with fewer samples take longer strides over the same path.
  float fine = max(20.0, start * 0.005) * 84.0 / float(STEPS);
  float t = start + fine * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float coarse = max(fine * 2.6, (end - start) / float(STEPS) * 0.6);
  float through = 1.0;
  float lit = 0.0;
  float sky = 0.0;
  float back = 0.0;
  for (int i = 0; i < STEPS * 2; i++) {
    if (t > end || through < 0.02) break;
    vec3 p = dir * t;
    p.xz += origin;
    float d = density(p, true);
    if (d <= 0.0) {
      back -= 1.0;
      t += back > 0.0 ? fine : coarse;
      continue;
    }
    if (back <= 0.0) {
      // Just stepped into a cloud in one stride. Go back and find its edge.
      back = 5.0;
      t -= coarse - fine;
      if (i > 0 && t > start) continue;
    }
    back = 5.0;
    float tau = toSun(p);
    float h = (p.y - BASE) / max(roofAt(p.xz), 60.0);
    // Direct light fades fast, light that bounced around inside the cloud fades slowly.
    float direct = 0.72 * exp(-tau * 0.016) + 0.34 * exp(-tau * 0.0032);
    float open = clamp(0.16 + 0.84 * smoothstep(0.02, 0.85, h), 0.0, 1.0);
    float keep = exp(-d * fine * 0.03);
    float gain = through * (1.0 - keep);
    lit += direct * gain;
    sky += open * gain;
    through *= keep;
    t += fine;
  }
  return vec4(lit, sky, 0.0, 1.0 - through);
}

// Rain and snow cloud: one unbroken deck with rolls and darker bellies.
float deckAt(vec2 p) {
  vec3 big = textureLod(map, p / TILE, 0.0).gba;
  vec2 warp = (big.xy - 0.5) * 2600.0;
  float rolls = textureLod(map, (p * vec2(1.0, 1.2) + warp * 1.6) / (TILE * 0.5), 0.0).b;
  float lumps = textureLod(map, (p + warp * 0.9) / (TILE * 0.3), 0.0).g;
  return big.x * 0.42 + rolls * 0.34 + lumps * 0.24;
}

vec4 deck(vec3 dir) {
  vec2 p = dir.xz * (BASE * 0.8 / max(dir.y, 0.02)) + origin;
  float here = deckAt(p);
  float ahead = deckAt(p + normalize(dir.xz + 1e-4) * 260.0);
  float shade = smoothstep(0.24, 0.74, here + (here - ahead) * 1.6);
  return vec4(shade * 0.25, shade, 0.0, 1.0);
}

void main() {
  float up = pow(vUv.y, ${(1 / ROW_CURVE).toFixed(6)}) * 1.5707963;
  float around = (vUv.x - 0.5) * 6.2831853;
  vec3 dir = vec3(cos(up) * cos(around), sin(up), cos(up) * sin(around));
  if (overcast > 0.5) {
    gl_FragColor = deck(dir);
    return;
  }
  if (up < 0.022) {
    gl_FragColor = vec4(0.0);
    return;
  }
  gl_FragColor = heaps(dir);
}
`;

let mapData: Map<number, Uint8Array> | null = null;
let volumeData: Map<number, Uint8Array> | null = null;

function cached(store: Map<number, Uint8Array>, size: number, make: (size: number) => Uint8Array): Uint8Array {
  let data = store.get(size);
  if (!data) store.set(size, (data = make(size)));
  return data;
}

export interface CloudPanorama {
  uniforms: Record<string, THREE.IUniform>;
  /** Draws whatever is due. Returns true when the look changed and the whole picture was redrawn. */
  update(dt: number, key: string, sunDir: THREE.Vector3, overcast: number): boolean;
  setBudget(budget: CloudBudget): void;
  stats(): { width: number; height: number; steps: number; lightSteps: number; refresh: number; slices: number; bytes: number; redraws: number };
  dispose(): void;
}

export function createCloudPanorama(renderer: THREE.WebGLRenderer, first: CloudBudget): CloudPanorama {
  let budget = first;
  let map: THREE.DataTexture;
  let billow: THREE.Data3DTexture;
  let material: THREE.ShaderMaterial;
  let now: THREE.WebGLRenderTarget;
  let next: THREE.WebGLRenderTarget | null = null;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  let clock = 0;
  let drawnAt = 0;
  let nextAt = 0;
  let slice = -1;
  let blend = 0;
  let lastKey = "";
  let redraws = 0;
  const uniforms: Record<string, THREE.IUniform> = {
    cloudNow: { value: null },
    cloudNext: { value: null },
    cloudShiftNow: { value: new THREE.Vector2() },
    cloudShiftNext: { value: new THREE.Vector2() },
    cloudBlend: { value: 0 },
    cloudTexel: { value: new THREE.Vector2() },
  };

  const makeTarget = (): THREE.WebGLRenderTarget => {
    const target = new THREE.WebGLRenderTarget(budget.width, budget.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
    });
    target.texture.name = "cloud-panorama";
    return target;
  };

  const build = (): void => {
    mapData ??= new Map();
    volumeData ??= new Map();
    map = new THREE.DataTexture(cached(mapData, budget.map, cloudMap), budget.map, budget.map, THREE.RGBAFormat);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    const n = budget.volume;
    billow = new THREE.Data3DTexture(cached(volumeData, n, billowNoise), n, n, n);
    billow.format = THREE.RedFormat;
    billow.wrapS = billow.wrapT = billow.wrapR = THREE.RepeatWrapping;
    billow.minFilter = billow.magFilter = THREE.LinearFilter;
    billow.unpackAlignment = 1;
    billow.needsUpdate = true;
    material = new THREE.ShaderMaterial({
      defines: { STEPS: budget.steps, LIGHT_STEPS: budget.lightSteps },
      uniforms: {
        map: { value: map },
        billow: { value: billow },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        origin: { value: new THREE.Vector2() },
        overcast: { value: 0 },
      },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: BAKE_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.NoBlending,
    });
    quad.material = material;
    now = makeTarget();
    uniforms.cloudNow!.value = now.texture;
    uniforms.cloudNext!.value = now.texture;
    uniforms.cloudTexel!.value.set(1 / budget.width, 1 / budget.height);
    lastKey = "";
    slice = -1;
    blend = 0;
  };

  const release = (): void => {
    map.dispose();
    billow.dispose();
    material.dispose();
    now.dispose();
    next?.dispose();
    next = null;
  };

  const draw = (target: THREE.WebGLRenderTarget, at: number, part: number, parts: number): void => {
    material.uniforms.origin!.value.set(WIND.x * at, WIND.z * at);
    const before = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const level = renderer.getActiveMipmapLevel();
    const xr = renderer.xr.enabled;
    const shadows = renderer.shadowMap.autoUpdate;
    const left = Math.floor((budget.width * part) / parts);
    const right = Math.floor((budget.width * (part + 1)) / parts);
    target.scissorTest = parts > 1;
    target.scissor.set(left, 0, right - left, budget.height);
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(target);
    renderer.render(quad, camera);
    renderer.xr.enabled = xr;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.setRenderTarget(before, face, level);
  };

  build();

  return {
    uniforms,
    setBudget(value) {
      if (JSON.stringify(value) === JSON.stringify(budget)) return;
      release();
      budget = value;
      build();
    },
    update(dt, key, sunDir, overcast) {
      clock += dt;
      let changed = false;
      if (key !== lastKey) {
        lastKey = key;
        material.uniforms.sunDir!.value.copy(sunDir);
        material.uniforms.overcast!.value = overcast;
        draw(now, clock, 0, 1);
        drawnAt = clock;
        slice = -1;
        blend = 0;
        redraws += 1;
        changed = true;
      } else if (budget.refresh > 0) {
        if (slice < 0 && blend === 0 && clock - drawnAt > budget.refresh) {
          next ??= makeTarget();
          slice = 0;
          nextAt = clock;
        }
        if (slice >= 0 && next) {
          draw(next, nextAt, slice, budget.slices);
          slice += 1;
          if (slice >= budget.slices) {
            slice = -1;
            blend = 1e-4;
            uniforms.cloudNext!.value = next.texture;
          }
        } else if (blend > 0 && next) {
          blend += dt / BLEND_SECONDS;
          if (blend >= 1) {
            [now, next] = [next, now];
            drawnAt = nextAt;
            blend = 0;
            redraws += 1;
            uniforms.cloudNow!.value = now.texture;
            uniforms.cloudNext!.value = now.texture;
          }
        }
      }
      // Metres of drift since each picture, as a slope on a layer a little above the cloud base.
      const layer = CLOUD_BASE + 250;
      uniforms.cloudShiftNow!.value.set(-WIND.x, -WIND.z).multiplyScalar((clock - drawnAt) / layer);
      uniforms.cloudShiftNext!.value.set(-WIND.x, -WIND.z).multiplyScalar((clock - nextAt) / layer);
      uniforms.cloudBlend!.value = blend;
      return changed;
    },
    stats() {
      const pictures = budget.refresh > 0 ? 2 : 1;
      return {
        width: budget.width,
        height: budget.height,
        steps: budget.steps,
        lightSteps: budget.lightSteps,
        refresh: budget.refresh,
        slices: budget.slices,
        bytes: budget.width * budget.height * 4 * pictures + budget.map ** 2 * 4 + budget.volume ** 3,
        redraws,
      };
    },
    dispose() {
      release();
      quad.geometry.dispose();
    },
  };
}
