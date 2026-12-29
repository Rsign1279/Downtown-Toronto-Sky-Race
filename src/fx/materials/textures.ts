import * as THREE from "three";
import { fbm, hash2 } from "./noise";
import type { Quality } from "./types";

export interface SurfaceMaps {
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  metalnessMap: THREE.Texture | null;
}

const cache = new Map<string, SurfaceMaps>();

function canUseCanvas(): boolean {
  return typeof document !== "undefined";
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (!canUseCanvas()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return { canvas, ctx };
}

function finishTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace, anisotropy: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = colorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.userData.shared = true;
  texture.needsUpdate = true;
  return texture;
}

function writeAlbedo(
  ctx: CanvasRenderingContext2D,
  size: number,
  paint: (x: number, y: number, u: number, v: number) => [number, number, number],
): void {
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = paint(x, y, x / size, y / size);
      const i = (y * size + x) * 4;
      image.data[i] = Math.round(Math.min(255, Math.max(0, r)));
      image.data[i + 1] = Math.round(Math.min(255, Math.max(0, g)));
      image.data[i + 2] = Math.round(Math.min(255, Math.max(0, b)));
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function heightField(kind: string, u: number, v: number): number {
  if (kind === "asphalt") return fbm(u * 18, v * 18, 5) * 0.55 + fbm(u * 64, v * 64, 3) * 0.2;
  if (kind === "concrete") return fbm(u * 8, v * 8, 4) * 0.35 + hash2(Math.floor(u * 40), Math.floor(v * 40)) * 0.08;
  if (kind === "brick") {
    const row = Math.floor(v * 10);
    const shift = row % 2 === 0 ? 0 : 0.5;
    const bx = (u * 8 + shift) % 1;
    const by = (v * 10) % 1;
    const mortar = bx < 0.08 || by < 0.12 ? 0.15 : 0.7;
    return mortar + fbm(u * 20, v * 20, 3) * 0.12;
  }
  if (kind === "stone") return fbm(u * 6, v * 6, 5) * 0.5;
  if (kind === "metal" || kind === "bronze") return fbm(u * 2, v * 28, 3) * 0.25;
  if (kind === "rubber") return fbm(u * 22, v * 22, 3) * 0.3;
  if (kind === "grass") return fbm(u * 16, v * 16, 4);
  if (kind === "snow") return fbm(u * 10, v * 10, 4) * 0.25;
  if (kind === "carbon") {
    const weave = Math.abs(Math.sin(u * Math.PI * 16) * Math.sin(v * Math.PI * 16));
    return 0.35 + weave * 0.4;
  }
  if (kind === "gravel") return hash2(Math.floor(u * 48), Math.floor(v * 48)) * 0.7 + fbm(u * 12, v * 12, 3) * 0.3;
  if (kind === "paint") return fbm(u * 14, v * 14, 3) * 0.2;
  if (kind === "fabric") return (Math.sin(u * 80) * Math.sin(v * 80) * 0.5 + 0.5) * 0.4 + fbm(u * 10, v * 10, 2) * 0.2;
  return fbm(u * 8, v * 8, 3) * 0.3;
}

function albedoRgb(kind: string, u: number, v: number): [number, number, number] {
  const h = heightField(kind, u, v);
  if (kind === "asphalt") {
    const g = 214 + h * 36;
    return [g, g + 1, g + 2];
  }
  if (kind === "concrete") {
    const g = 220 + h * 28;
    return [g, g - 1, g - 4];
  }
  if (kind === "brick") {
    const row = Math.floor(v * 10);
    const shift = row % 2 === 0 ? 0 : 0.5;
    const bx = (u * 8 + shift) % 1;
    const by = (v * 10) % 1;
    if (bx < 0.08 || by < 0.12) return [198, 190, 180];
    const tone = 214 + h * 28 + hash2(Math.floor(u * 8 + shift), row) * 16;
    return [Math.min(255, tone + 8), tone * 0.92, tone * 0.86];
  }
  if (kind === "stone") {
    const g = 168 + h * 30;
    return [g, g - 6, g - 16];
  }
  if (kind === "metal") {
    const g = 226 + h * 24;
    return [g, g + 1, g + 3];
  }
  if (kind === "bronze") {
    const g = 220 + h * 28;
    return [g, g * 0.96, g * 0.88];
  }
  if (kind === "rubber") {
    const g = 22 + h * 10;
    return [g, g, g + 1];
  }
  if (kind === "grass") {
    return [48 + h * 20, 86 + h * 40, 36 + h * 12];
  }
  if (kind === "snow") {
    const g = 214 + h * 28;
    return [g, g + 2, g + 6];
  }
  if (kind === "carbon") {
    const g = 18 + h * 22;
    return [g, g, g + 2];
  }
  if (kind === "gravel") {
    const g = 92 + h * 50;
    return [g + 8, g, g - 12];
  }
  if (kind === "paint") {
    const wear = fbm(u * 9, v * 9, 3);
    const g = 214 - wear * 40;
    return [g, g - 4, g - 12];
  }
  if (kind === "fabric") {
    const g = 70 + h * 30;
    return [g + 10, g, g - 6];
  }
  if (kind === "trim") {
    const g = 36 + h * 12;
    return [g, g, g + 2];
  }
  if (kind === "foliage") {
    return [42 + h * 18, 92 + h * 36, 34 + h * 10];
  }
  if (kind === "skin") return [186, 142, 118];
  if (kind === "plastic") {
    const g = 196 + h * 20;
    return [g, g * 0.55, 42];
  }
  const g = 120 + h * 20;
  return [g, g, g];
}

function roughnessValue(kind: string, u: number, v: number): number {
  const h = heightField(kind, u, v);
  if (kind === "asphalt") return 0.78 + h * 0.14;
  if (kind === "concrete") return 0.7 + h * 0.16;
  if (kind === "brick") return 0.68 + h * 0.18;
  if (kind === "stone") return 0.62 + h * 0.16;
  if (kind === "metal") return 0.28 + h * 0.18;
  if (kind === "bronze") return 0.32 + h * 0.16;
  if (kind === "rubber") return 0.88 + h * 0.08;
  if (kind === "grass") return 0.82;
  if (kind === "snow") return 0.42 + h * 0.16;
  if (kind === "carbon") return 0.28 + h * 0.12;
  if (kind === "gravel") return 0.84;
  if (kind === "paint") return 0.48 + h * 0.2;
  if (kind === "carpaint") return 0.22;
  if (kind === "glass") return 0.06;
  if (kind === "fabric") return 0.78;
  if (kind === "trim") return 0.52;
  return 0.7;
}

function metalnessValue(kind: string): number {
  if (kind === "metal") return 0.86;
  if (kind === "bronze") return 0.78;
  if (kind === "carbon") return 0.42;
  if (kind === "carpaint") return 0.18;
  return 0.02;
}

function normalFromHeight(kind: string, size: number, ctx: CanvasRenderingContext2D): void {
  const image = ctx.createImageData(size, size);
  const sample = (x: number, y: number) => heightField(kind, ((x + size) % size) / size, ((y + size) % size) / size);
  const strength = kind === "brick" || kind === "gravel" ? 3.2 : kind === "metal" ? 1.1 : 2.0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      const i = (y * size + x) * 4;
      image.data[i] = Math.round((nx / len * 0.5 + 0.5) * 255);
      image.data[i + 1] = Math.round((ny / len * 0.5 + 0.5) * 255);
      image.data[i + 2] = Math.round((nz / len * 0.5 + 0.5) * 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function tileMeters(kind: string): number {
  if (kind === "asphalt" || kind === "concrete" || kind === "gravel") return 2;
  if (kind === "brick") return 1;
  if (kind === "grass" || kind === "snow") return 1.5;
  if (kind === "metal" || kind === "bronze" || kind === "carbon") return 0.6;
  return 1.2;
}

export function getSurfaceMaps(kind: string, anisotropy: number, quality: Quality): SurfaceMaps {
  const key = `${kind}|${anisotropy}|${quality}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (!canUseCanvas() || quality === "low") {
    const empty = { map: null, normalMap: null, roughnessMap: null, metalnessMap: null };
    cache.set(key, empty);
    return empty;
  }
  const size = quality === "high" ? 256 : 128;
  const albedo = makeCanvas(size);
  const normal = makeCanvas(size);
  const rough = makeCanvas(size);
  const metal = makeCanvas(size);
  if (!albedo || !normal || !rough || !metal) {
    const empty = { map: null, normalMap: null, roughnessMap: null, metalnessMap: null };
    cache.set(key, empty);
    return empty;
  }
  writeAlbedo(albedo.ctx, size, (_x, _y, u, v) => albedoRgb(kind, u, v));
  normalFromHeight(kind, size, normal.ctx);
  writeAlbedo(rough.ctx, size, (_x, _y, u, v) => {
    const r = Math.round(roughnessValue(kind, u, v) * 255);
    return [r, r, r];
  });
  const m = Math.round(metalnessValue(kind) * 255);
  metal.ctx.fillStyle = `rgb(${m},${m},${m})`;
  metal.ctx.fillRect(0, 0, size, size);
  const maps: SurfaceMaps = {
    map: finishTexture(albedo.canvas, THREE.SRGBColorSpace, anisotropy),
    normalMap: finishTexture(normal.canvas, THREE.NoColorSpace, anisotropy),
    roughnessMap: finishTexture(rough.canvas, THREE.NoColorSpace, anisotropy),
    metalnessMap: finishTexture(metal.canvas, THREE.NoColorSpace, anisotropy),
  };
  const repeat = 1 / tileMeters(kind);
  for (const texture of [maps.map, maps.normalMap, maps.roughnessMap, maps.metalnessMap]) {
    texture?.repeat.set(repeat, repeat);
  }
  cache.set(key, maps);
  return maps;
}

export function disposeMaps(): void {
  for (const maps of cache.values()) {
    maps.map?.dispose();
    maps.normalMap?.dispose();
    maps.roughnessMap?.dispose();
    maps.metalnessMap?.dispose();
  }
  cache.clear();
}

export function mapStats(): { count: number; anisotropy: number; bytes: number; maxSize: number } {
  let anisotropy = 1;
  let bytes = 0;
  let maxSize = 0;
  for (const maps of cache.values()) {
    for (const texture of [maps.map, maps.normalMap, maps.roughnessMap, maps.metalnessMap]) {
      if (!texture) continue;
      anisotropy = Math.max(anisotropy, texture.anisotropy);
      const image = texture.image as { width?: number; height?: number } | undefined;
      const width = image?.width ?? 0;
      const height = image?.height ?? 0;
      maxSize = Math.max(maxSize, width, height);
      bytes += width * height * 4;
    }
  }
  return { count: cache.size, anisotropy, bytes, maxSize };
}
