// Procedural street canyon used as a reflection source while the scene has no environment of its own.
import * as THREE from "three";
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
  soft: number;
  gain: number;
}

const DAY: Look = { zenith: 0x2c5f9e, horizon: 0xc6dbea, ground: 0x3c3f43, wall: 0x59544e, glass: 0x6d8ca3, sun: 0xfff2d8, sunPower: 16, sunHeight: 0.92, windows: 0.05, soft: 0.9, gain: 1 };
const DUSK: Look = { zenith: 0x35436e, horizon: 0xf0a267, ground: 0x2a2628, wall: 0x342f33, glass: 0x7a6166, sun: 0xffa860, sunPower: 9, sunHeight: 0.3, windows: 0.9, soft: 0.65, gain: 0.9 };
const NIGHT: Look = { zenith: 0x05070f, horizon: 0x1a2233, ground: 0x0b0c0f, wall: 0x0d1016, glass: 0x141b28, sun: 0xffd9a0, sunPower: 0, sunHeight: 0.9, windows: 1.5, soft: 0.34, gain: 1 };

export function lookFor(time: Time, weather: Weather): Look {
  const base = time === "day" ? DAY : time === "dusk" ? DUSK : NIGHT;
  if (weather === "dry") return base;
  const cloud = time === "day" ? 0xb4bec6 : time === "dusk" ? 0x6a6470 : 0x10141c;
  return { ...base, zenith: cloud, horizon: time === "day" ? 0xcfd6db : base.horizon, sunPower: base.sunPower * 0.08, soft: base.soft * 0.6, ground: weather === "snow" && time === "day" ? 0x9aa2a8 : base.ground };
}

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vDir;
uniform vec3 zenith, horizon, ground, wall, glassTone, sunTone, sunDir;
uniform float sunPower, windows, soft, gain;
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
void main() {
  vec3 d = normalize(vDir);
  float az = atan(d.x, d.z) / 6.2831853 + 0.5;
  float el = d.y / max(0.0001, length(d.xz));
  vec3 color = mix(horizon, zenith, pow(clamp(d.y, 0.0, 1.0), 0.55));
  // Broad bright cloud bands give the panels a long highlight to carry.
  vec2 sheet = d.xz / max(0.15, d.y);
  float band = smoothstep(0.35, 0.0, abs(sheet.x - 0.95 + 0.12 * sin(sheet.y * 2.3))) + 0.6 * smoothstep(0.16, 0.0, abs(sheet.x + 0.7 - 0.08 * sin(sheet.y * 3.1)));
  color += vec3(soft) * band * mix(vec3(1.0), sunTone, 0.35) * smoothstep(0.3, 0.5, d.y);
  float toSun = dot(d, sunDir);
  color += sunTone * sunPower * smoothstep(0.985, 0.996, toSun) + sunTone * 0.05 * sunPower * pow(max(toSun, 0.0), 24.0);
  for (int layer = 0; layer < 2; layer++) {
    float cols = layer == 0 ? 34.0 : 22.0;
    float cell = az * cols + float(layer) * 0.37;
    float id = floor(cell) + float(layer) * 57.0;
    float open = smoothstep(0.35, 0.95, abs(d.x) / max(0.001, length(d.xz)));
    float height = (layer == 0 ? 0.34 : 0.2) + hash(id) * (layer == 0 ? 1.0 : 0.55) * (0.3 + 0.7 * open);
    if (el < height) {
      vec3 face = mix(wall, glassTone, hash(id + 7.0)) * (0.65 + 0.7 * hash(id + 3.0));
      float shade = 0.75 + 0.5 * smoothstep(-0.2, 0.9, dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(-sunDir.x, 0.0, -sunDir.z))));
      float wx = fract(cell * 5.0);
      float wy = fract(el * 26.0);
      float pane = step(0.2, wx) * step(0.3, wy);
      float lit = step(0.62, hash(floor(cell * 5.0) * 3.1 + floor(el * 26.0) * 17.7 + id));
      color = face * shade * (0.8 + 0.35 * pane) + pane * lit * windows * vec3(1.0, 0.78, 0.48);
    }
  }
  if (d.y < 0.0) {
    float near = smoothstep(0.0, -0.5, d.y);
    float walk = smoothstep(0.55, 0.75, abs(d.x) / max(0.001, length(d.xz))) * smoothstep(-0.32, -0.08, d.y);
    color = mix(ground * 1.35, ground * 0.55, near) + ground * walk * 0.9;
  }
  color = mix(color, horizon * 0.55, smoothstep(0.02, 0.0, abs(d.y)) * 0.35);
  gl_FragColor = vec4(color * gain, 1.0);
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
      gain: { value: look.gain },
    };
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.BackSide, depthWrite: false });
    const geometry = new THREE.SphereGeometry(10, 32, 16);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geometry, material));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const next = pmrem.fromScene(scene, 0.018, 0.1, 50);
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
