// Procedural street canyon for the paint, glass and rims to mirror. The scene's own environment is a dim sky
// without buildings, which leaves clear coat looking like satin plastic.
import * as THREE from "three";
import { softwareRenderer } from "../../render/software";
import type { FxState } from "./types";

type Time = FxState["timeOfDay"];
type Weather = FxState["weather"];

interface Look {
  zenith: number;
  horizon: number;
  ground: number;
  wall: number;
  glass: number;
  sun: number;
  sunPower: number;
  sunHeight: number;
  windows: number;
  /** Brightness of the open sky over the rooftops. High dynamic range is what makes a thin clear coat read as wet. */
  sky: number;
  soft: number;
  /** Light in the two long streaks the rows of street lamps leave in the paint. A thinner streak is brighter at its core. */
  lamps: number;
  /** 1 draws single window panes, 0 melts each facade into one soft vertical glow. */
  panes: number;
}

const DAY: Look = { zenith: 0x4f83bd, horizon: 0xdbe8f0, ground: 0x24262a, wall: 0x35322f, glass: 0x466275, sun: 0xfff2d8, sunPower: 24, sunHeight: 0.92, windows: 0.05, sky: 2.1, soft: 3.2, lamps: 0, panes: 1 };
const DUSK: Look = { zenith: 0x4a5686, horizon: 0xf4a469, ground: 0x1b191b, wall: 0x2a272b, glass: 0x5b4c52, sun: 0xffa860, sunPower: 12, sunHeight: 0.3, windows: 0.5, sky: 1.9, soft: 0.8, lamps: 2, panes: 0 };
const NIGHT: Look = { zenith: 0x0a0f1e, horizon: 0x26324a, ground: 0x08090b, wall: 0x0a0d12, glass: 0x101621, sun: 0xffd9a0, sunPower: 0, sunHeight: 0.9, windows: 0.7, sky: 1, soft: 0.06, lamps: 2.9, panes: 0 };

export function lookFor(time: Time, weather: Weather): Look {
  const base = time === "day" ? DAY : time === "dusk" ? DUSK : NIGHT;
  if (weather === "dry") return base;
  const cloud = time === "day" ? 0xb4bec6 : time === "dusk" ? 0x6a6470 : 0x10141c;
  return { ...base, zenith: cloud, horizon: time === "day" ? 0xcfd6db : base.horizon, sunPower: base.sunPower * 0.04, sky: base.sky * 0.75, soft: base.soft * 0.35, ground: weather === "snow" && time === "day" ? 0x9aa2a8 : base.ground };
}

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const REFLECTION_SHADER = /* glsl */ `
varying vec3 vDir;
uniform vec3 zenith, horizon, ground, wall, glassTone, sunTone, sunDir;
uniform float sunPower, windows, soft, sky, lamps, panes;
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void main() {
  vec3 d = normalize(vDir);
  float az = atan(d.x, d.z) / 6.2831853 + 0.5;
  float el = d.y / max(0.0001, length(d.xz));
  vec3 color = mix(horizon, zenith, pow(clamp(d.y, 0.0, 1.0), 0.55)) * sky;
  // Broad bright cloud bands give the panels a long highlight to carry.
  vec2 sheet = d.xz / max(0.15, d.y);
  float band = smoothstep(0.35, 0.0, abs(sheet.x - 0.95 + 0.12 * sin(sheet.y * 2.3))) + 0.6 * smoothstep(0.16, 0.0, abs(sheet.x + 0.7 - 0.08 * sin(sheet.y * 3.1)));
  color += vec3(soft) * band * mix(vec3(1.0), sunTone, 0.35) * smoothstep(0.3, 0.5, d.y);
  float toSun = dot(d, sunDir);
  color += sunTone * sunPower * smoothstep(0.985, 0.996, toSun) + sunTone * 0.03 * sunPower * pow(max(toSun, 0.0), 40.0);
  float across = abs(d.x) / max(0.001, length(d.xz));
  for (int layer = 0; layer < 2; layer++) {
    float cols = layer == 0 ? 34.0 : 22.0;
    float cell = az * cols + float(layer) * 0.37;
    float id = floor(cell) + float(layer) * 57.0;
    float open = smoothstep(0.35, 0.95, across);
    float height = (layer == 0 ? 0.3 : 0.22) + hash(id) * (layer == 0 ? 1.25 : 0.7) * (0.3 + 0.7 * open);
    // After dark the coat is a near perfect mirror of this map, so rooflines are soft there and single
    // windows are left out. Anything that small turns into blotches once the hood bends it.
    float blur = mix(0.016, 0.0005, panes);
    float cover = 1.0 - smoothstep(height - blur, height + blur, el);
    if (cover > 0.0) {
      vec3 face = mix(wall, glassTone, hash(id + 7.0)) * (0.65 + 0.7 * hash(id + 3.0));
      float shade = 0.75 + 0.5 * smoothstep(-0.2, 0.9, dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(-sunDir.x, 0.0, -sunDir.z))));
      float wx = fract(cell * 5.0);
      float wy = fract(el * 26.0);
      float pane = step(0.2, wx) * step(0.3, wy);
      float lit = step(0.62, hash(floor(cell * 5.0) * 3.1 + floor(el * 26.0) * 17.7 + id));
      float column = sin(3.14159 * fract(cell));
      float glow = column * column * (0.35 + 0.65 * hash(id + 11.0)) * exp(-1.6 * max(el, 0.0)) * (1.0 - panes);
      vec3 front = face * shade * (0.8 + 0.35 * mix(0.6, pane, panes)) + (pane * lit * panes + glow) * windows * vec3(1.0, 0.78, 0.48);
      color = mix(color, front, cover);
    }
  }
  // The lamps down both sides, run together into one long streak each, as they look in wet paint.
  if (lamps > 0.0) {
    float rise = (atan(d.y, abs(d.x)) - 0.72) / 0.021;
    color += vec3(1.0, 0.8, 0.56) * lamps * (0.085 / 0.021) * exp(-rise * rise) * (0.8 + 0.2 * sin(d.z * 9.0)) * smoothstep(0.995, 0.8, abs(d.z));
  }
  if (d.y < 0.0) {
    float near = smoothstep(0.0, -0.5, d.y);
    float walk = smoothstep(0.55, 0.75, across) * smoothstep(-0.32, -0.08, d.y);
    color = mix(ground * 1.35, ground * 0.55, near) + ground * walk * 0.9;
  }
  color = mix(color, horizon * sky * 0.3, smoothstep(0.02, 0.0, abs(d.y)) * 0.35);
  gl_FragColor = vec4(color, 1.0);
}`;

export class ReflectionEnv {
  key = "";
  private target: THREE.WebGLRenderTarget | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer | null) {}

  get texture(): THREE.Texture | null {
    return this.target?.texture ?? null;
  }

  /** Rebuilds only when the time of day or weather changed. Returns true when the texture changed. */
  sync(time: Time, weather: Weather): boolean {
    const key = `${time}-${weather}`;
    if (key === this.key) return false;
    this.key = key;
    if (!(this.renderer as { isWebGLRenderer?: boolean } | null)?.isWebGLRenderer) return false;
    const renderer = this.renderer!;
    const look = lookFor(time, weather);
    const uniforms = {
      zenith: { value: new THREE.Color(look.zenith) },
      horizon: { value: new THREE.Color(look.horizon) },
      ground: { value: new THREE.Color(look.ground) },
      wall: { value: new THREE.Color(look.wall) },
      glassTone: { value: new THREE.Color(look.glass) },
      sunTone: { value: new THREE.Color(look.sun) },
      sunDir: { value: new THREE.Vector3(0.6, look.sunHeight, 0.36).normalize() },
      sunPower: { value: look.sunPower },
      windows: { value: look.windows },
      soft: { value: look.soft },
      sky: { value: look.sky },
      lamps: { value: look.lamps },
      panes: { value: look.panes },
    };
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: REFLECTION_SHADER, side: THREE.BackSide, depthWrite: false });
    const geometry = new THREE.SphereGeometry(10, 32, 16);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geometry, material));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const next = pmrem.fromScene(scene, 0.012, 0.1, 50, { size: softwareRenderer(renderer) ? 128 : 256 });
    pmrem.dispose();
    geometry.dispose();
    material.dispose();
    this.target?.dispose();
    this.target = next;
    return true;
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
    this.key = "";
  }
}

export interface MirrorLevels {
  /** Share of the map used as diffuse light. */
  fill: { value: number };
  /** Share of the map mirrored by the layer under the clear coat. */
  base: { value: number };
}

/**
 * Scales the light a material takes from its reflection map without touching the image in the
 * clear coat. The map is far
 * brighter than the scene's own fill, so at full strength it would light the bodywork like a studio.
 */
export function tameFill(material: THREE.MeshStandardMaterial, levels: MirrorLevels): void {
  if (material.userData.fxCarFill) return;
  material.userData.fxCarFill = true;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    shader.uniforms.uCarFill = levels.fill;
    shader.uniforms.uCarBase = levels.base;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uCarFill;\nuniform float uCarBase;")
      .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
#if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
  iblIrradiance *= uCarFill;
  radiance *= uCarBase;
#endif`);
  };
  material.customProgramCacheKey = function () {
    return `${key.call(this)}|car-fill`;
  };
  material.needsUpdate = true;
}
