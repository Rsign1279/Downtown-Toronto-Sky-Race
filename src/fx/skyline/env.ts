import * as THREE from "three";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";

let sourceMap: THREE.Texture | null = null;
let pmremMap: THREE.Texture | null = null;
let pmremRenderer: THREE.WebGLRenderer | null = null;
let boundScene: THREE.Scene | null = null;

function skyColor(dirY: number, sun: number, dirX = 0, dirZ = 1): [number, number, number] {
  const t = THREE.MathUtils.clamp(dirY * 0.5 + 0.5, 0, 1);
  const horizon: [number, number, number] = [0.34, 0.42, 0.5];
  const zenith: [number, number, number] = [0.1, 0.24, 0.46];
  const ground: [number, number, number] = [0.12, 0.13, 0.13];
  const sky: [number, number, number] = [
    horizon[0] + (zenith[0] - horizon[0]) * t,
    horizon[1] + (zenith[1] - horizon[1]) * t,
    horizon[2] + (zenith[2] - horizon[2]) * t,
  ];
  const base = dirY < -0.02 ? ground : sky;
  const azimuth = Math.atan2(dirZ, dirX);
  const cityBand = THREE.MathUtils.clamp(1 - Math.abs(dirY - 0.04) / 0.16, 0, 1);
  const block = 0.5 + 0.5 * Math.sin(azimuth * 9.0) * Math.sin(azimuth * 3.0 + 1.7);
  const city: [number, number, number] = [
    0.16 + block * 0.08,
    0.17 + block * 0.07,
    0.18 + block * 0.06,
  ];
  const mixed: [number, number, number] = [
    base[0] + (city[0] - base[0]) * cityBand * 0.55,
    base[1] + (city[1] - base[1]) * cityBand * 0.55,
    base[2] + (city[2] - base[2]) * cityBand * 0.55,
  ];
  const glow = Math.max(0, sun);
  return [
    Math.min(1, mixed[0] + glow * 0.28),
    Math.min(1, mixed[1] + glow * 0.2),
    Math.min(1, mixed[2] + glow * 0.1),
  ];
}

function sunAmount(dx: number, dy: number, dz: number): number {
  const lx = 0.42;
  const ly = 0.78;
  const lz = 0.46;
  const len = Math.hypot(lx, ly, lz);
  const d = (dx * lx + dy * ly + dz * lz) / len;
  return Math.pow(Math.max(0, d), 56);
}

function fillEquirect(data: Uint8Array, width: number, height: number): void {
  for (let y = 0; y < height; y++) {
    const v = 1 - (y + 0.5) / height;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const dirY = Math.cos(phi);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dirX = sinPhi * Math.cos(theta);
      const dirZ = sinPhi * Math.sin(theta);
      const rgb = skyColor(dirY, sunAmount(dirX, dirY, dirZ), dirX, dirZ);
      const i = (y * width + x) * 4;
      data[i] = Math.round(rgb[0] * 255);
      data[i + 1] = Math.round(rgb[1] * 255);
      data[i + 2] = Math.round(rgb[2] * 255);
      data[i + 3] = 255;
    }
  }
}

function makeDataEquirect(): THREE.DataTexture {
  const width = 256;
  const height = 128;
  const data = new Uint8Array(width * height * 4);
  fillEquirect(data, width, height);
  const texture = new THREE.DataTexture(data, width, height);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  texture.name = "skyline-fallback-equirect";
  return texture;
}

function cubeDir(face: number, u: number, v: number): [number, number, number] {
  const uc = u * 2 - 1;
  const vc = v * 2 - 1;
  if (face === 0) return [1, -vc, -uc];
  if (face === 1) return [-1, -vc, uc];
  if (face === 2) return [uc, 1, vc];
  if (face === 3) return [uc, -1, -vc];
  if (face === 4) return [uc, -vc, 1];
  return [-uc, -vc, -1];
}

function makeCanvasCube(): THREE.CubeTexture | null {
  if (typeof document === "undefined") return null;
  const size = 64;
  const faces: HTMLCanvasElement[] = [];
  for (let face = 0; face < 6; face++) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dir = cubeDir(face, (x + 0.5) / size, (y + 0.5) / size);
        const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        const dx = dir[0] / len;
        const dy = dir[1] / len;
        const dz = dir[2] / len;
        const rgb = skyColor(dy, sunAmount(dx, dy, dz), dx, dz);
        const i = (y * size + x) * 4;
        image.data[i] = Math.round(rgb[0] * 255);
        image.data[i + 1] = Math.round(rgb[1] * 255);
        image.data[i + 2] = Math.round(rgb[2] * 255);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    faces.push(canvas);
  }
  const cube = new THREE.CubeTexture(faces);
  cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  cube.name = "skyline-fallback-cube";
  return cube;
}

function buildSourceMap(): THREE.Texture {
  return makeCanvasCube() ?? makeDataEquirect();
}

function currentMap(): THREE.Texture {
  return pmremMap ?? sourceMap ?? (sourceMap = buildSourceMap());
}

function isFallbackMap(map: THREE.Texture | null): boolean {
  return map !== null && (map === sourceMap || map === pmremMap);
}

export function bindSkylineScene(scene: THREE.Scene | null): void {
  boundScene = scene;
}

let hdriRequested = false;

function loadHdri(renderer: THREE.WebGLRenderer): void {
  if (hdriRequested || typeof document === "undefined") return;
  hdriRequested = true;
  new RGBELoader().load("/skyline/sky.hdr", (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    try {
      const generator = new THREE.PMREMGenerator(renderer);
      const target = generator.fromEquirectangular(texture);
      pmremMap?.dispose();
      pmremMap = target.texture;
      pmremMap.name = "skyline-hdri-pmrem";
      pmremRenderer = renderer;
      generator.dispose();
      texture.dispose();
      const scene = boundScene;
      scene?.traverse((object) => {
        const mesh = object as THREE.Mesh;
        const material = mesh.material;
        const list = Array.isArray(material) ? material : material ? [material] : [];
        for (const item of list) applyEnvMap(item, scene ?? undefined);
      });
    } catch {
      hdriRequested = false;
    }
  });
}

export function ensureSkylineEnvMap(renderer?: THREE.WebGLRenderer): THREE.Texture {
  if (renderer) loadHdri(renderer);
  if (!sourceMap) sourceMap = buildSourceMap();
  if (renderer && (pmremMap === null || pmremRenderer !== renderer)) {
    try {
      const generator = new THREE.PMREMGenerator(renderer);
      const target =
        sourceMap instanceof THREE.CubeTexture
          ? generator.fromCubemap(sourceMap)
          : generator.fromEquirectangular(sourceMap);
      pmremMap?.dispose();
      pmremMap = target.texture;
      pmremMap.name = "skyline-fallback-pmrem";
      pmremRenderer = renderer;
      generator.dispose();
    } catch {
      pmremMap = null;
      pmremRenderer = null;
    }
  }
  return currentMap();
}

export function applyEnvMap(material: THREE.Material, scene?: THREE.Scene): void {
  const std = material as THREE.MeshStandardMaterial;
  if (!std || !("envMap" in std)) return;
  const activeScene = scene ?? boundScene;
  if (activeScene?.environment) {
    if (isFallbackMap(std.envMap)) {
      std.envMap = null;
      std.needsUpdate = true;
    }
    return;
  }
  if (std.envMap && !isFallbackMap(std.envMap)) return;
  const next = ensureSkylineEnvMap();
  if (std.envMap !== next) {
    std.envMap = next;
    std.needsUpdate = true;
  }
}
