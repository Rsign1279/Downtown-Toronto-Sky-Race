import * as THREE from "three";
import { heroWorld, type HeroSpec } from "../data";
import { tag } from "../geom";
import type { SkylineQuality } from "../types";

export type FinancialTowerSpec = HeroSpec;

type TowerKind =
  | "first-canadian"
  | "scotia-plaza"
  | "td-centre"
  | "royal-bank"
  | "commerce-west"
  | "bay-adelaide"
  | "steel-slab"
  | "mies"
  | "slab-crown"
  | "step-crown"
  | "glass-office";

type FacadePattern = "marble" | "granite" | "mies" | "gold" | "steel" | "glass";

const CATALOG_IDS = [
  "first-canadian",
  "scotia-plaza",
  "commerce-west",
  "td-bank",
  "td-north",
  "td-west",
  "royal-bank-plaza",
  "bay-adelaide-west",
] as const;

const textureCache = new Map<string, THREE.Texture>();
const tiledCache = new Map<string, THREE.Texture>();
const materialCache = new Map<string, THREE.MeshStandardMaterial>();
const dummy = new THREE.Object3D();
const unitBox = new THREE.BoxGeometry(1, 1, 1);

export const FINANCIAL_SPEC_IDS: readonly string[] = CATALOG_IDS;

export function financialTowerIds(): string[] {
  return [...CATALOG_IDS];
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function segs(quality: SkylineQuality, low: number, medium: number, high: number): number {
  return quality === "low" ? low : quality === "high" ? high : medium;
}

function paintFacade(width: number, height: number, pattern: FacadePattern, base: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const br = (base >> 16) & 255;
  const bg = (base >> 8) & 255;
  const bb = base & 255;
  const floors = pattern === "mies" ? 16 : pattern === "gold" ? 12 : pattern === "marble" ? 12 : 13;
  const bays = pattern === "mies" ? 10 : pattern === "marble" ? 8 : pattern === "steel" ? 9 : 8;

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const floorF = v * floors;
    const fy = floorF - Math.floor(floorF);
    const floorId = Math.floor(floorF);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const bayF = u * bays;
      const fx = bayF - Math.floor(bayF);
      const bayId = Math.floor(bayF);
      const n = hash2(x * 0.37, y * 0.41);
      const paneN = hash2(bayId * 3.1 + 0.2, floorId * 2.7 + 0.8);
      let r = br;
      let g = bg;
      let b = bb;

      if (pattern === "marble") {
        const vein =
          Math.sin((u * 11.2 + v * 1.7) * Math.PI) * 5 +
          Math.sin((u * 23.0 - v * 5.4) * Math.PI) * 3 +
          Math.sin((u * 4.1 + v * 9.8) * Math.PI) * 2;
        r = 246 + vein + n * 3;
        g = 244 + vein * 0.96 + n * 3;
        b = 236 + vein * 0.88 + n * 2;
        const pier = fx < 0.26 || fx > 0.74;
        const slab = fy < 0.14 || fy > 0.9;
        const reveal = !pier && fx > 0.3 && fx < 0.7 && fy > 0.2 && fy < 0.84;
        if (pier) {
          r = 252 + n * 2;
          g = 250 + n * 2;
          b = 244 + n * 2;
        } else if (slab) {
          r = 198 + n * 4;
          g = 196 + n * 4;
          b = 188 + n * 3;
        } else if (reveal) {
          const lit = paneN > 0.84;
          r = lit ? 118 + paneN * 16 : 22 + paneN * 10;
          g = lit ? 138 + paneN * 14 : 30 + paneN * 10;
          b = lit ? 150 + paneN * 12 : 38 + paneN * 10;
        } else {
          r = 220 + n * 3;
          g = 218 + n * 3;
          b = 210 + n * 3;
        }
      } else if (pattern === "granite") {
        const speck = (n - 0.5) * 22;
        r = 118 + speck + paneN * 4;
        g = 40 + speck * 0.28;
        b = 34 + speck * 0.22;
        const rib = fx < 0.16 || fx > 0.84;
        const band = fy < 0.14 || fy > 0.88;
        const window = !rib && fx > 0.22 && fx < 0.78 && fy > 0.22 && fy < 0.8;
        if (rib) {
          r = 142 + speck * 0.28;
          g = 52 + speck * 0.14;
          b = 44 + speck * 0.12;
        } else if (band) {
          r = 68 + speck * 0.18;
          g = 20 + speck * 0.08;
          b = 18 + speck * 0.08;
        } else if (window) {
          const lit = paneN > 0.86;
          r = lit ? 92 + paneN * 14 : 16 + paneN * 8;
          g = lit ? 58 + paneN * 10 : 12 + paneN * 6;
          b = lit ? 42 + paneN * 8 : 14 + paneN * 6;
        }
      } else if (pattern === "mies") {
        const mullion = fx < 0.13 || fx > 0.87 || fy < 0.13 || fy > 0.87;
        const transom = fy > 0.46 && fy < 0.54;
        if (mullion || transom) {
          r = 118 + n * 8;
          g = 86 + n * 6;
          b = 48 + n * 5;
        } else {
          const sky = 0.18 + (1 - fy) * 0.16 + paneN * 0.08;
          r = 8 + sky * 18;
          g = 10 + sky * 18;
          b = 12 + sky * 20;
        }
      } else if (pattern === "gold") {
        const facet = 0.5 + 0.5 * Math.abs(Math.sin((u * bays + v * 0.35) * Math.PI));
        const sky = 0.9 + (1 - fy) * 0.1;
        r = mix(214, 248, facet) * sky + n * 3;
        g = mix(156, 206, facet) * sky + n * 2;
        b = mix(18, 42, facet) * sky + n * 2;
        const mullion = fx < 0.1 || fx > 0.9 || fy < 0.1 || fy > 0.9;
        if (mullion) {
          r *= 0.62;
          g *= 0.56;
          b *= 0.34;
        } else if (paneN > 0.86) {
          r = Math.min(255, r + 12);
          g = Math.min(255, g + 10);
          b = Math.min(255, b + 3);
        }
      } else if (pattern === "steel") {
        const brush = Math.sin(v * 96.0) * 5 + n * 6;
        r = 176 + brush;
        g = 186 + brush;
        b = 192 + brush * 0.98;
        const fin = fx < 0.16 || fx > 0.84;
        const band = fy < 0.12 || fy > 0.9;
        const window = !fin && fx > 0.22 && fx < 0.78 && fy > 0.2 && fy < 0.82;
        if (fin) {
          r = 228 + brush * 0.22;
          g = 234 + brush * 0.22;
          b = 238 + brush * 0.2;
        } else if (band) {
          r = 108 + n * 6;
          g = 118 + n * 6;
          b = 124 + n * 5;
        } else if (window) {
          const lit = paneN > 0.8;
          r = lit ? 108 + paneN * 16 : 24 + paneN * 10;
          g = lit ? 142 + paneN * 14 : 44 + paneN * 10;
          b = lit ? 164 + paneN * 12 : 58 + paneN * 10;
        }
      } else {
        const mullion = fx < 0.11 || fx > 0.89 || fy < 0.12 || fy > 0.88;
        r = br + n * 5 - 2;
        g = bg + n * 5 - 2;
        b = bb + n * 6 - 2;
        if (mullion) {
          r = 176 + n * 6;
          g = 196 + n * 6;
          b = 204 + n * 6;
        } else {
          const lit = paneN > 0.82;
          const sky = 0.32 + (1 - fy) * 0.24;
          r = lit ? 78 + paneN * 16 : 14 + sky * 18 + paneN * 6;
          g = lit ? 142 + paneN * 14 : 62 + sky * 36 + paneN * 8;
          b = lit ? 162 + paneN * 12 : 82 + sky * 42 + paneN * 10;
        }
      }

      const i = (y * width + x) * 4;
      pixels[i] = clampByte(r);
      pixels[i + 1] = clampByte(g);
      pixels[i + 2] = clampByte(b);
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

function facadeTexture(pattern: FacadePattern, base: number, quality: SkylineQuality): THREE.Texture {
  const key = `${pattern}:${base}:${quality}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const width = quality === "low" ? 96 : quality === "high" ? 256 : 160;
  const height = quality === "low" ? 192 : quality === "high" ? 512 : 320;
  const pixels = paintFacade(width, height, pattern, base);
  let texture: THREE.Texture;

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const image = ctx.createImageData(width, height);
      image.data.set(pixels);
      ctx.putImageData(image, 0, 0);
      texture = new THREE.CanvasTexture(canvas);
    } else {
      texture = new THREE.DataTexture(pixels, width, height);
    }
  } else {
    texture = new THREE.DataTexture(pixels, width, height);
  }

  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  textureCache.set(key, texture);
  return texture;
}

function tiledMap(map: THREE.Texture, repeatX: number, repeatY: number): THREE.Texture {
  const rx = Math.max(1, Math.round(repeatX * 4) / 4);
  const ry = Math.max(1, Math.round(repeatY * 4) / 4);
  const key = `${map.uuid}:${rx}:${ry}`;
  const cached = tiledCache.get(key);
  if (cached) return cached;
  const tiled = map.clone();
  tiled.wrapS = THREE.RepeatWrapping;
  tiled.wrapT = THREE.RepeatWrapping;
  tiled.repeat.set(rx, ry);
  tiled.needsUpdate = true;
  tiledCache.set(key, tiled);
  return tiled;
}

function std(
  color: number,
  roughness: number,
  metalness: number,
  map?: THREE.Texture,
): THREE.MeshStandardMaterial {
  const key = `std:${color}:${roughness}:${metalness}:${map?.uuid ?? "none"}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : color,
    map: map ?? null,
    roughness,
    metalness,
  });
  material.envMapIntensity = 1;
  materialCache.set(key, material);
  return material;
}

function glass(
  color: number,
  roughness: number,
  metalness: number,
  map?: THREE.Texture,
): THREE.MeshStandardMaterial {
  const rough = Math.min(0.28, Math.max(0.16, roughness));
  const metal = Math.min(0.45, Math.max(0.25, metalness));
  const key = `glass:${color}:${rough}:${metal}:${map?.uuid ?? "none"}`;
  const cached = materialCache.get(key);
  if (cached) return cached;
  const material = std(color, rough, metal, map);
  material.envMapIntensity = 1;
  materialCache.set(key, material);
  return material;
}

function trianglePoints(width: number, depth: number): Array<[number, number]> {
  return [
    [-width * 0.5, -depth * 0.46],
    [width * 0.5, -depth * 0.46],
    [0, depth * 0.62],
  ];
}

function prismFromRing(ring: Array<[number, number]>, height: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const y0 = -height * 0.5;
  const y1 = height * 0.5;

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    const base = positions.length / 3;
    positions.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1]);
    for (let k = 0; k < 4; k++) normals.push(nx, 0, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const capBase = positions.length / 3;
  for (const point of ring) {
    positions.push(point[0], y1, point[1]);
    normals.push(0, 1, 0);
    uvs.push(point[0] * 0.02 + 0.5, point[1] * 0.02 + 0.5);
  }
  for (let i = 1; i < ring.length - 1; i++) indices.push(capBase, capBase + i, capBase + i + 1);

  const botBase = positions.length / 3;
  for (const point of ring) {
    positions.push(point[0], y0, point[1]);
    normals.push(0, -1, 0);
    uvs.push(point[0] * 0.02 + 0.5, point[1] * 0.02 + 0.5);
  }
  for (let i = 1; i < ring.length - 1; i++) indices.push(botBase, botBase + i + 1, botBase + i);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function addMesh(
  group: THREE.Group,
  mesh: THREE.Mesh,
  surface: string,
  name?: string,
): THREE.Mesh {
  tag(mesh, surface, "landmark");
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  group.add(mesh);
  return mesh;
}

function box(
  group: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  surface: string,
  name?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return addMesh(group, mesh, surface, name);
}

function addInstances(
  group: THREE.Group,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  surface: string,
): THREE.InstancedMesh | null {
  if (matrices.length === 0) return null;
  const mesh = new THREE.InstancedMesh(unitBox, material, matrices.length);
  for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]!);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  tag(mesh, surface, "landmark");
  group.add(mesh);
  return mesh;
}

function pushBoxMatrix(
  matrices: THREE.Matrix4[],
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  ry = 0,
): void {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, ry, 0);
  dummy.scale.set(sx, sy, sz);
  dummy.updateMatrix();
  matrices.push(dummy.matrix.clone());
}

function worldOf(spec: FinancialTowerSpec): { x: number; z: number } {
  return heroWorld(spec);
}

function kindOf(spec: FinancialTowerSpec): TowerKind {
  const id = spec.id.toLowerCase();
  const name = spec.name.toLowerCase();
  if (id === "first-canadian" || name.includes("first canadian")) return "first-canadian";
  if (id === "scotia-plaza" || name.includes("scotia plaza")) return "scotia-plaza";
  if (
    id === "td-bank" ||
    id === "td-north" ||
    id === "td-west" ||
    name.includes("toronto dominion") ||
    name.includes("td north") ||
    name.includes("td west") ||
    name.includes("td bank")
  ) {
    return "td-centre";
  }
  if (id.includes("royal-bank") || name.includes("royal bank plaza") || spec.style === "gold") return "royal-bank";
  if (id === "commerce-west" || name.includes("commerce court")) return "commerce-west";
  if (id === "bay-adelaide-west" || name.includes("bay adelaide")) return "bay-adelaide";
  if (spec.style === "steel-slab") return "steel-slab";
  if (spec.style === "mies") return "mies";
  if (spec.style === "slab-crown") return "slab-crown";
  if (spec.style === "step-crown") return "step-crown";
  if (spec.style === "glass-office") return "glass-office";
  return "glass-office";
}

function addStreetBase(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  material: THREE.Material,
): number {
  const h = 1.6;
  box(group, width, h, depth, x, h * 0.5, z, material, "stone");
  return h;
}

function addPodium(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  height: number,
  y0: number,
  material: THREE.Material,
  surface: string,
): number {
  box(group, width, height, depth, x, y0 + height * 0.5, z, material, surface);
  box(group, width * 1.04, 0.7, depth * 1.04, x, y0 + height + 0.2, z, material, surface);
  return y0 + height;
}

function addEntranceBand(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y0: number,
  glassMat: THREE.Material,
  frameMat: THREE.Material,
  canopyMat: THREE.Material,
): void {
  const bandH = 8.4;
  const y = y0 + bandH * 0.5;
  const face = depth * 0.5 + 0.34;
  box(group, width * 0.98, bandH, 0.55, x, y, z + face, glassMat, "glass");
  box(group, width * 0.98, bandH, 0.55, x, y, z - face, glassMat, "glass");
  box(group, 0.55, bandH, depth * 0.98, x + width * 0.5 + 0.34, y, z, glassMat, "glass");
  box(group, 0.55, bandH, depth * 0.98, x - width * 0.5 - 0.34, y, z, glassMat, "glass");
  const mullions: THREE.Matrix4[] = [];
  const cols = 8;
  for (let i = 0; i <= cols; i++) {
    const t = i / cols;
    const px = x - width * 0.46 + t * width * 0.92;
    pushBoxMatrix(mullions, px, y, z + face + 0.26, 0.22, bandH, 0.16);
    pushBoxMatrix(mullions, px, y, z - face - 0.26, 0.22, bandH, 0.16);
  }
  addInstances(group, frameMat, mullions, "metal");
  box(group, width * 0.34, 4.4, 0.38, x, y0 + 2.2, z + face + 0.22, glassMat, "glass");
  box(group, width * 0.36, 0.22, 0.42, x, y0 + 4.45, z + face + 0.24, frameMat, "metal");
  box(group, width * 0.52, 0.38, 3.4, x, y0 + bandH + 0.22, z + face + 1.5, canopyMat, "metal");
  box(group, 0.32, 4.2, 0.32, x - width * 0.18, y0 + 2.1, z + face + 2.7, frameMat, "metal");
  box(group, 0.32, 4.2, 0.32, x + width * 0.18, y0 + 2.1, z + face + 2.7, frameMat, "metal");
  box(group, width * 0.22, 3.6, 0.28, x, y0 + 1.8, z + face + 0.36, glassMat, "glass");
}

function addTriangleMullions(
  group: THREE.Group,
  ring: Array<[number, number]>,
  originX: number,
  originZ: number,
  y0: number,
  shaftH: number,
  cols: number,
  rows: number,
  yaw: number,
  material: THREE.Material,
): void {
  const matrices: THREE.Matrix4[] = [];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const rotate = (px: number, pz: number): [number, number] => [
    originX + px * cos - pz * sin,
    originZ + px * sin + pz * cos,
  ];
  for (let e = 0; e < ring.length; e++) {
    const a = ring[e]!;
    const b = ring[(e + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    const faceYaw = Math.atan2(-dz, dx) + yaw;
    const n = Math.max(3, cols);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const [px, pz] = rotate(a[0] + dx * t + nx * 0.22, a[1] + dz * t + nz * 0.22);
      pushBoxMatrix(matrices, px, y0 + shaftH * 0.5, pz, 0.36, shaftH, 0.26, faceYaw);
    }
    const rowCount = Math.max(4, rows);
    const step = Math.max(1, Math.floor(rowCount / 12));
    for (let i = 1; i < rowCount; i += step) {
      const hy = y0 + (i / rowCount) * shaftH;
      const [mx, mz] = rotate((a[0] + b[0]) * 0.5 + nx * 0.2, (a[1] + b[1]) * 0.5 + nz * 0.2);
      pushBoxMatrix(matrices, mx, hy, mz, len * 0.96, 0.2, 0.22, faceYaw);
    }
  }
  addInstances(group, material, matrices, "metal");
}

function addTriangleEntrance(
  group: THREE.Group,
  ring: Array<[number, number]>,
  originX: number,
  originZ: number,
  y0: number,
  glassMat: THREE.Material,
  frameMat: THREE.Material,
  canopyMat: THREE.Material,
): void {
  const bandH = 8.2;
  const y = y0 + bandH * 0.5;
  const matrices: THREE.Matrix4[] = [];
  for (let e = 0; e < ring.length; e++) {
    const a = ring[e]!;
    const b = ring[(e + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    const faceYaw = Math.atan2(-dz, dx);
    const mx = originX + (a[0] + b[0]) * 0.5 + nx * 0.28;
    const mz = originZ + (a[1] + b[1]) * 0.5 + nz * 0.28;
    const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(len * 0.92, bandH, 0.42), glassMat);
    glassMesh.position.set(mx, y, mz);
    glassMesh.rotation.y = faceYaw;
    addMesh(group, glassMesh, "glass");
    const cols = 6;
    for (let i = 0; i <= cols; i++) {
      const t = i / cols;
      pushBoxMatrix(
        matrices,
        originX + a[0] + dx * t + nx * 0.42,
        y,
        originZ + a[1] + dz * t + nz * 0.42,
        0.2,
        bandH,
        0.16,
        faceYaw,
      );
    }
    if (e === 0) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(len * 0.28, 4.2, 0.34), glassMat);
      door.position.set(mx + nx * 0.18, y0 + 2.1, mz + nz * 0.18);
      door.rotation.y = faceYaw;
      addMesh(group, door, "glass");
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(len * 0.42, 0.34, 3.2), canopyMat);
      canopy.position.set(mx + nx * 1.6, y0 + bandH + 0.2, mz + nz * 1.6);
      canopy.rotation.y = faceYaw;
      addMesh(group, canopy, "metal");
      box(group, 0.28, 4.0, 0.28, mx + nx * 2.7 - (dx / len) * len * 0.12, y0 + 2.0, mz + nz * 2.7 - (dz / len) * len * 0.12, frameMat, "metal");
      box(group, 0.28, 4.0, 0.28, mx + nx * 2.7 + (dx / len) * len * 0.12, y0 + 2.0, mz + nz * 2.7 + (dz / len) * len * 0.12, frameMat, "metal");
    }
  }
  addInstances(group, frameMat, matrices, "metal");
}

function addVerticalFins(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  countX: number,
  countZ: number,
  thickness: number,
  proud: number,
  material: THREE.Material,
  surface: string,
): void {
  const matrices: THREE.Matrix4[] = [];
  const y = y0 + shaftH * 0.5;
  const nx = Math.max(2, countX);
  const nz = Math.max(2, countZ);
  for (let i = 0; i < nx; i++) {
    const t = nx === 1 ? 0.5 : i / (nx - 1);
    const px = x - shaftW * 0.5 + t * shaftW;
    pushBoxMatrix(matrices, px, y, z + shaftD * 0.5 + proud * 0.5, thickness, shaftH, proud);
    pushBoxMatrix(matrices, px, y, z - shaftD * 0.5 - proud * 0.5, thickness, shaftH, proud);
  }
  for (let i = 1; i < nz - 1; i++) {
    const t = i / (nz - 1);
    const pz = z - shaftD * 0.5 + t * shaftD;
    pushBoxMatrix(matrices, x + shaftW * 0.5 + proud * 0.5, y, pz, proud, shaftH, thickness);
    pushBoxMatrix(matrices, x - shaftW * 0.5 - proud * 0.5, y, pz, proud, shaftH, thickness);
  }
  addInstances(group, material, matrices, surface);
}

function addMullionGrid(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  cols: number,
  rows: number,
  material: THREE.Material,
): void {
  const matrices: THREE.Matrix4[] = [];
  const y = y0 + shaftH * 0.5;
  const nx = Math.max(3, cols);
  const nz = Math.max(3, Math.round(cols * (shaftD / Math.max(shaftW, 1))));
  for (let i = 0; i <= nx; i++) {
    const t = i / nx;
    const px = x - shaftW * 0.5 + t * shaftW;
    pushBoxMatrix(matrices, px, y, z + shaftD * 0.5 + 0.24, 0.46, shaftH, 0.48);
    pushBoxMatrix(matrices, px, y, z - shaftD * 0.5 - 0.24, 0.46, shaftH, 0.48);
  }
  for (let i = 0; i <= nz; i++) {
    const t = i / nz;
    const pz = z - shaftD * 0.5 + t * shaftD;
    pushBoxMatrix(matrices, x + shaftW * 0.5 + 0.24, y, pz, 0.48, shaftH, 0.46);
    pushBoxMatrix(matrices, x - shaftW * 0.5 - 0.24, y, pz, 0.48, shaftH, 0.46);
  }
  const rowCount = Math.max(4, rows);
  const step = Math.max(1, Math.floor(rowCount / 16));
  for (let i = 1; i < rowCount; i += step) {
    const hy = y0 + (i / rowCount) * shaftH;
    pushBoxMatrix(matrices, x, hy, z + shaftD * 0.5 + 0.22, shaftW + 0.5, 0.26, 0.32);
    pushBoxMatrix(matrices, x, hy, z - shaftD * 0.5 - 0.22, shaftW + 0.5, 0.26, 0.32);
    pushBoxMatrix(matrices, x + shaftW * 0.5 + 0.22, hy, z, 0.32, 0.26, shaftD + 0.5);
    pushBoxMatrix(matrices, x - shaftW * 0.5 - 0.22, hy, z, 0.32, 0.26, shaftD + 0.5);
  }
  addInstances(group, material, matrices, "metal");
}

function addFloorBands(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  step: number,
  thickness: number,
  proud: number,
  material: THREE.Material,
  surface: string,
): void {
  const matrices: THREE.Matrix4[] = [];
  const stride = Math.max(3.4, step);
  for (let y = y0 + stride; y < y0 + shaftH - 1.2; y += stride) {
    pushBoxMatrix(matrices, x, y, z + shaftD * 0.5 + proud * 0.45, shaftW + proud * 0.4, thickness, proud);
    pushBoxMatrix(matrices, x, y, z - shaftD * 0.5 - proud * 0.45, shaftW + proud * 0.4, thickness, proud);
    pushBoxMatrix(matrices, x + shaftW * 0.5 + proud * 0.45, y, z, proud, thickness, shaftD + proud * 0.2);
    pushBoxMatrix(matrices, x - shaftW * 0.5 - proud * 0.45, y, z, proud, thickness, shaftD + proud * 0.2);
  }
  addInstances(group, material, matrices, surface);
}

function addPunchedWindows(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  colsX: number,
  colsZ: number,
  floorStep: number,
  material: THREE.Material,
): void {
  const matrices: THREE.Matrix4[] = [];
  const nx = Math.max(3, colsX);
  const nz = Math.max(3, colsZ);
  const winW = Math.min(2.6, (shaftW / nx) * 0.56);
  const winD = Math.min(2.6, (shaftD / nz) * 0.56);
  const winH = 2.25;
  const inset = 0.08;
  for (let y = y0 + 3.2; y < y0 + shaftH - 2.4; y += floorStep) {
    for (let i = 0; i < nx; i++) {
      const t = (i + 0.5) / nx;
      const px = x - shaftW * 0.5 + t * shaftW;
      pushBoxMatrix(matrices, px, y, z + shaftD * 0.5 - inset, winW, winH, 0.22);
      pushBoxMatrix(matrices, px, y, z - shaftD * 0.5 + inset, winW, winH, 0.22);
    }
    for (let i = 0; i < nz; i++) {
      const t = (i + 0.5) / nz;
      const pz = z - shaftD * 0.5 + t * shaftD;
      pushBoxMatrix(matrices, x + shaftW * 0.5 - inset, y, pz, 0.22, winH, winD);
      pushBoxMatrix(matrices, x - shaftW * 0.5 + inset, y, pz, 0.22, winH, winD);
    }
  }
  addInstances(group, material, matrices, "glass");
}

function addCornerPiers(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  size: number,
  material: THREE.Material,
  surface: string,
): void {
  const y = y0 + shaftH * 0.5;
  const hx = shaftW * 0.5;
  const hz = shaftD * 0.5;
  box(group, size, shaftH, size, x + hx, y, z + hz, material, surface);
  box(group, size, shaftH, size, x + hx, y, z - hz, material, surface);
  box(group, size, shaftH, size, x - hx, y, z + hz, material, surface);
  box(group, size, shaftH, size, x - hx, y, z - hz, material, surface);
}

function addParapet(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  height: number,
  thickness: number,
  material: THREE.Material,
  surface: string,
): void {
  box(group, width, height, thickness, x, y + height * 0.5, z + depth * 0.5 - thickness * 0.5, material, surface);
  box(group, width, height, thickness, x, y + height * 0.5, z - depth * 0.5 + thickness * 0.5, material, surface);
  box(group, thickness, height, depth - thickness * 2, x + width * 0.5 - thickness * 0.5, y + height * 0.5, z, material, surface);
  box(group, thickness, height, depth - thickness * 2, x - width * 0.5 + thickness * 0.5, y + height * 0.5, z, material, surface);
}

function addFlatCrown(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  crownH: number,
  roofMat: THREE.Material,
  parapetMat: THREE.Material,
  surface: string,
): void {
  const roofH = Math.max(0.7, crownH * 0.28);
  const parapetH = Math.max(1.1, crownH - roofH);
  box(group, width * 0.98, roofH, depth * 0.98, x, y + roofH * 0.5, z, roofMat, surface);
  addParapet(group, x, z, width, depth, y + roofH, parapetH, Math.min(1.1, width * 0.04), parapetMat, surface);
}

function addSteppedCrown(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  crownH: number,
  material: THREE.Material,
  glassMat: THREE.Material,
  surface: string,
): void {
  const a = crownH * 0.28;
  const b = crownH * 0.24;
  const c = crownH * 0.22;
  const d = crownH * 0.16;
  const e = crownH * 0.1;
  box(group, width * 0.92, a, depth * 0.92, x, y + a * 0.5, z, material, surface);
  box(group, width * 0.96, 0.85, depth * 0.96, x, y + a + 0.2, z, glassMat, "glass");
  box(group, width * 0.74, b, depth * 0.74, x, y + a + b * 0.5, z, material, surface);
  box(group, width * 0.78, 0.7, depth * 0.78, x, y + a + b + 0.16, z, glassMat, "glass");
  box(group, width * 0.56, c, depth * 0.56, x, y + a + b + c * 0.5, z, material, surface);
  box(group, width * 0.38, d, depth * 0.38, x, y + a + b + c + d * 0.5, z, material, surface);
  box(group, width * 0.22, e, depth * 0.22, x, y + a + b + c + d + e * 0.5, z, material, surface);
}

function addScotiaGraniteShaft(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  colsX: number,
  colsZ: number,
  granite: THREE.Material,
  windowMat: THREE.Material,
): void {
  const pierW = Math.max(1.7, Math.max(shaftW / (colsX * 2.4), shaftD / (colsZ * 2.4)));
  addVerticalFins(group, x, z, shaftW, shaftD, y0, shaftH, colsX, colsZ, pierW, 1.15, granite, "stone");
  addCornerPiers(group, x, z, shaftW, shaftD, y0, shaftH, 2.4, granite, "stone");
  const matrices: THREE.Matrix4[] = [];
  const nx = Math.max(3, colsX - 1);
  const nz = Math.max(3, colsZ - 1);
  const winW = Math.min(1.7, (shaftW / colsX) * 0.42);
  const winD = Math.min(1.7, (shaftD / colsZ) * 0.42);
  const winH = 1.85;
  for (let y = y0 + 4.2; y < y0 + shaftH - 3.2; y += 3.7) {
    for (let i = 0; i < nx; i++) {
      const t = (i + 0.5) / nx;
      const px = x - shaftW * 0.5 + t * shaftW;
      pushBoxMatrix(matrices, px, y, z + shaftD * 0.5 + 0.06, winW, winH, 0.18);
      pushBoxMatrix(matrices, px, y, z - shaftD * 0.5 - 0.06, winW, winH, 0.18);
    }
    for (let i = 0; i < nz; i++) {
      const t = (i + 0.5) / nz;
      const pz = z - shaftD * 0.5 + t * shaftD;
      pushBoxMatrix(matrices, x + shaftW * 0.5 + 0.06, y, pz, 0.18, winH, winD);
      pushBoxMatrix(matrices, x - shaftW * 0.5 - 0.06, y, pz, 0.18, winH, winD);
    }
  }
  addInstances(group, windowMat, matrices, "glass");
}

function addMarblePiers(
  group: THREE.Group,
  x: number,
  z: number,
  shaftW: number,
  shaftD: number,
  y0: number,
  shaftH: number,
  colsX: number,
  colsZ: number,
  pierMat: THREE.Material,
  windowMat: THREE.Material,
): void {
  const pierW = Math.max(2.3, Math.max(shaftW / (colsX * 1.85), shaftD / (colsZ * 1.85)));
  addVerticalFins(group, x, z, shaftW, shaftD, y0, shaftH, colsX, colsZ, pierW, 1.85, pierMat, "stone");
  addCornerPiers(group, x, z, shaftW, shaftD, y0, shaftH, 2.8, pierMat, "stone");
  const matrices: THREE.Matrix4[] = [];
  const nx = Math.max(3, colsX - 1);
  const nz = Math.max(3, colsZ - 1);
  const winW = Math.min(1.55, (shaftW / colsX) * 0.38);
  const winD = Math.min(1.55, (shaftD / colsZ) * 0.38);
  for (let y = y0 + 3.6; y < y0 + shaftH - 2.8; y += 3.7) {
    for (let i = 0; i < nx; i++) {
      const t = (i + 0.5) / nx;
      const px = x - shaftW * 0.5 + t * shaftW;
      pushBoxMatrix(matrices, px, y, z + shaftD * 0.5 + 0.04, winW, 2.35, 0.16);
      pushBoxMatrix(matrices, px, y, z - shaftD * 0.5 - 0.04, winW, 2.35, 0.16);
    }
    for (let i = 0; i < nz; i++) {
      const t = (i + 0.5) / nz;
      const pz = z - shaftD * 0.5 + t * shaftD;
      pushBoxMatrix(matrices, x + shaftW * 0.5 + 0.04, y, pz, 0.16, 2.35, winD);
      pushBoxMatrix(matrices, x - shaftW * 0.5 - 0.04, y, pz, 0.16, 2.35, winD);
    }
  }
  addInstances(group, windowMat, matrices, "glass");
}

function addMechanicalCrown(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  crownH: number,
  shell: THREE.Material,
  plant: THREE.Material,
): void {
  box(group, width, 1.1, depth, x, y + 0.55, z, shell, "stone");
  addParapet(group, x, z, width, depth, y + 1.1, 1.6, 1.15, shell, "stone");
  box(group, width * 0.62, crownH * 0.52, depth * 0.58, x, y + 1.1 + crownH * 0.26, z, plant, "metal");
  box(group, width * 0.38, crownH * 0.22, depth * 0.34, x, y + 1.1 + crownH * 0.52 + crownH * 0.11, z, plant, "metal");
  box(group, width * 0.7, 0.45, 0.7, x, y + crownH - 0.3, z + depth * 0.18, shell, "metal");
  box(group, width * 0.7, 0.45, 0.7, x, y + crownH - 0.3, z - depth * 0.18, shell, "metal");
}

function addRecessedMechanicalCrown(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  crownH: number,
  shell: THREE.Material,
  plant: THREE.Material,
): void {
  const lipH = crownH * 0.22;
  const plantH = crownH * 0.58;
  const capH = crownH - lipH - plantH;
  addParapet(group, x, z, width, depth, y, lipH + plantH * 0.35, Math.min(1.2, width * 0.045), shell, "metal");
  box(group, width * 0.72, plantH, depth * 0.7, x, y + lipH + plantH * 0.5, z, plant, "metal");
  box(group, width * 0.5, capH, depth * 0.48, x, y + lipH + plantH + capH * 0.5, z, shell, "metal");
}

function addFramedCrown(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y: number,
  crownH: number,
  glassMat: THREE.Material,
  frameMat: THREE.Material,
): void {
  const frame = Math.min(1.4, width * 0.045);
  box(group, width * 0.92, crownH * 0.72, depth * 0.92, x, y + crownH * 0.36, z, glassMat, "glass");
  addParapet(group, x, z, width, depth, y, crownH, frame, frameMat, "metal");
  box(group, width * 0.7, crownH * 0.22, depth * 0.7, x, y + crownH * 0.78, z, frameMat, "metal");
  box(group, width * 0.42, crownH * 0.12, depth * 0.42, x, y + crownH * 0.94, z, frameMat, "metal");
}

function floorRepeats(height: number, floorsPerTile: number): number {
  return Math.max(2, height / (floorsPerTile * 3.7));
}

function bayRepeats(span: number, baysPerTile: number): number {
  return Math.max(2, span / (baysPerTile * 3.4));
}

function addFirstCanadian(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const marbleMap = tiledMap(
    facadeTexture("marble", 0xf7f4ee, quality),
    bayRepeats(spec.width, 8),
    floorRepeats(spec.height, 12),
  );
  const marble = std(0xf6f3ed, 0.4, 0.03, marbleMap);
  const pierMat = std(0xfbfaf6, 0.32, 0.03);
  const windowMat = glass(0x1c262c, 0.22, 0.34);
  const podiumMap = tiledMap(facadeTexture("marble", 0xeeeae2, quality), 3, 2);
  const podiumMat = std(0xeeeae2, 0.48, 0.04, podiumMap);
  const baseMat = std(0xd8d2c6, 0.62, 0.04, tiledMap(facadeTexture("marble", 0xd8d2c6, quality), 4, 1));
  const lobby = glass(0x6f8a96, 0.18, 0.38);
  const canopy = std(0xe8e4dc, 0.34, 0.1);
  const plant = std(0x6e7478, 0.48, 0.22);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const baseH = addStreetBase(group, x, z, shaftW * 1.38, shaftD * 1.4, baseMat);
  const podiumH = Math.min(20, spec.height * 0.07);
  const yPodium = addPodium(group, x, z, shaftW * 1.26, shaftD * 1.28, podiumH, baseH, podiumMat, "stone");
  addEntranceBand(group, x, z, shaftW * 1.26, shaftD * 1.28, baseH, lobby, pierMat, canopy);

  const crownH = 18.5;
  const shaftBase = yPodium;
  const shaftH = spec.height - shaftBase - crownH;
  box(group, shaftW, shaftH, shaftD, x, shaftBase + shaftH * 0.5, z, marble, "stone", `hero-${spec.id}`);

  const finsX = segs(quality, 6, 8, 10);
  const finsZ = segs(quality, 5, 6, 7);
  addMarblePiers(group, x, z, shaftW, shaftD, shaftBase, shaftH, finsX, finsZ, pierMat, windowMat);
  addMechanicalCrown(group, x, z, shaftW * 0.96, shaftD * 0.96, spec.height - crownH, crownH, pierMat, plant);
}

function addScotia(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const graniteMap = tiledMap(
    facadeTexture("granite", 0x6a2826, quality),
    bayRepeats(spec.width, 8),
    floorRepeats(spec.height, 13),
  );
  const granite = std(0x6a2826, 0.56, 0.07, graniteMap);
  const ribMat = std(0x7a3430, 0.5, 0.08);
  const windowMat = glass(0x161010, 0.22, 0.3);
  const podiumMap = tiledMap(facadeTexture("granite", 0x5a2220, quality), 3, 2);
  const podiumMat = std(0x5a2220, 0.54, 0.07, podiumMap);
  const baseMat = std(0x3e1c1a, 0.68, 0.05, tiledMap(facadeTexture("granite", 0x3e1c1a, quality), 4, 1));
  const lobby = glass(0x1c1818, 0.18, 0.36);
  const canopy = std(0x5a2824, 0.42, 0.14);
  const crownGlass = glass(0x2a1816, 0.2, 0.32);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const baseH = addStreetBase(group, x, z, shaftW * 1.36, shaftD * 1.38, baseMat);
  const podiumH = Math.min(22, spec.height * 0.078);
  const yPodium = addPodium(group, x, z, shaftW * 1.24, shaftD * 1.26, podiumH, baseH, podiumMat, "stone");
  addEntranceBand(group, x, z, shaftW * 1.24, shaftD * 1.26, baseH, lobby, ribMat, canopy);

  const crownH = Math.max(42, spec.height * 0.18);
  const shaftH = spec.height - yPodium - crownH;
  box(group, shaftW, shaftH, shaftD, x, yPodium + shaftH * 0.5, z, granite, "stone", `hero-${spec.id}`);

  const ribsX = segs(quality, 6, 8, 10);
  const ribsZ = segs(quality, 5, 6, 8);
  addScotiaGraniteShaft(group, x, z, shaftW, shaftD, yPodium, shaftH, ribsX, ribsZ, ribMat, windowMat);
  addSteppedCrown(group, x, z, shaftW, shaftD, spec.height - crownH, crownH, granite, crownGlass, "stone");
}

function addTdCentre(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const glassMap = tiledMap(
    facadeTexture("mies", spec.color || 0x14181c, quality),
    bayRepeats(spec.width, 10),
    floorRepeats(spec.height, 16),
  );
  const curtain = glass(0x101418, 0.18, 0.4, glassMap);
  const mullion = std(0x1c1a18, 0.38, 0.4);
  const crownMat = std(0x121416, 0.42, 0.36);
  const podiumMap = tiledMap(facadeTexture("mies", 0x12100e, quality), 4, 2);
  const podiumMat = std(0x141210, 0.48, 0.26, podiumMap);
  const plaza = std(0x4a453e, 0.7, 0.06);
  const baseMat = std(0x2e2b28, 0.76, 0.04, tiledMap(facadeTexture("mies", 0x2e2b28, quality), 4, 1));
  const lobby = glass(0x101418, 0.18, 0.38);
  const canopy = std(0x1a1816, 0.38, 0.38);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const plazaW = shaftW * 1.62;
  const plazaD = shaftD * 1.68;
  const baseH = addStreetBase(group, x, z, plazaW, plazaD, baseMat);
  box(group, plazaW * 0.96, 0.36, plazaD * 0.96, x, baseH + 0.18, z, plaza, "stone");
  const podiumH = Math.min(14, spec.height * 0.058);
  const yPodium = addPodium(group, x, z, shaftW * 1.34, shaftD * 1.36, podiumH, baseH + 0.36, podiumMat, "stone");
  addEntranceBand(group, x, z, shaftW * 1.34, shaftD * 1.36, baseH + 0.36, lobby, mullion, canopy);

  const capH = 4.6;
  const shaftH = spec.height - yPodium - capH;
  box(group, shaftW, shaftH, shaftD, x, yPodium + shaftH * 0.5, z, curtain, "glass", `hero-${spec.id}`);

  const cols = segs(quality, 7, 9, 11);
  const rows = segs(quality, 16, 24, 30);
  addMullionGrid(group, x, z, shaftW, shaftD, yPodium, shaftH, cols, rows, mullion);
  addCornerPiers(group, x, z, shaftW, shaftD, yPodium, shaftH, 0.78, mullion, "metal");
  box(group, shaftW * 1.02, capH, shaftD * 1.02, x, spec.height - capH * 0.5, z, crownMat, "metal");
  addParapet(group, x, z, shaftW * 1.02, shaftD * 1.02, spec.height - 1.3, 1.3, 0.7, crownMat, "metal");
}

function addRoyalBank(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const gold = 0xe8b423;
  const goldMap = tiledMap(
    facadeTexture("gold", gold, quality),
    bayRepeats(spec.width, 8),
    floorRepeats(spec.height, 12),
  );
  const goldGlass = glass(gold, 0.16, 0.45, goldMap);
  goldGlass.emissive.setHex(0xc49212);
  goldGlass.emissiveIntensity = 0.12;
  const frame = std(0xc9a227, 0.26, 0.42);
  const podiumMap = tiledMap(facadeTexture("gold", 0xd4a024, quality), 3, 2);
  const podiumMat = glass(0xd4a024, 0.18, 0.42, podiumMap);
  const baseMat = std(0x8a6a28, 0.58, 0.18, tiledMap(facadeTexture("gold", 0x8a6a28, quality), 4, 1));
  const lobby = glass(0xd4a017, 0.18, 0.4);
  const canopy = std(0xc49620, 0.3, 0.4);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const southYaw = Math.PI;
  const northYaw = 0;
  const baseH = addStreetBase(group, x, z, shaftW * 1.62, shaftD * 1.66, baseMat);
  const podiumH = Math.min(16, spec.height * 0.066);
  const podiumRing = trianglePoints(shaftW * 1.48, shaftD * 1.5);
  const podium = new THREE.Mesh(prismFromRing(podiumRing, podiumH), podiumMat);
  podium.position.set(x, baseH + podiumH * 0.5, z);
  addMesh(group, podium, "glass");
  addTriangleEntrance(group, podiumRing, x, z, baseH, lobby, frame, canopy);
  const yPodium = baseH + podiumH;

  const capH = 4.8;
  const shaftH = spec.height - yPodium - capH;
  const southX = x - shaftW * 0.16;
  const southZ = z - shaftD * 0.04;
  const southRing = trianglePoints(shaftW * 1.02, shaftD * 1.08);
  const south = new THREE.Mesh(prismFromRing(southRing, shaftH), goldGlass);
  south.position.set(southX, yPodium + shaftH * 0.5, southZ);
  south.rotation.y = southYaw;
  addMesh(group, south, "glass", `hero-${spec.id}`);

  const northH = Math.min(114 - yPodium - 3.6, shaftH * 0.66);
  const northX = x + shaftW * 0.46;
  const northZ = z + shaftD * 0.34;
  const northMap = tiledMap(facadeTexture("gold", gold, quality), bayRepeats(spec.width * 0.78, 8), floorRepeats(Math.max(40, northH), 12));
  const northGlass = glass(gold, 0.16, 0.45, northMap);
  northGlass.emissive.setHex(0xc49212);
  northGlass.emissiveIntensity = 0.12;
  const northRing = trianglePoints(shaftW * 0.78, shaftD * 0.82);
  const north = new THREE.Mesh(prismFromRing(northRing, northH), northGlass);
  north.position.set(northX, yPodium + northH * 0.5, northZ);
  north.rotation.y = northYaw;
  addMesh(group, north, "glass");

  const cols = quality === "low" ? 4 : 6;
  const rows = quality === "low" ? 10 : 16;
  addTriangleMullions(group, southRing, southX, southZ, yPodium, shaftH, cols, rows, southYaw, frame);
  addTriangleMullions(group, northRing, northX, northZ, yPodium, northH, Math.max(3, cols - 1), Math.max(8, rows - 4), northYaw, frame);

  const cap = new THREE.Mesh(prismFromRing(trianglePoints(shaftW * 0.8, shaftD * 0.84), capH), goldGlass);
  cap.position.set(southX, spec.height - capH * 0.5, southZ);
  cap.rotation.y = southYaw;
  addMesh(group, cap, "glass");
  const northCapH = 3.6;
  const northCap = new THREE.Mesh(prismFromRing(trianglePoints(shaftW * 0.58, shaftD * 0.6), northCapH), goldGlass);
  northCap.position.set(northX, yPodium + northH + northCapH * 0.5, northZ);
  northCap.rotation.y = northYaw;
  addMesh(group, northCap, "glass");
}

function addCommerce(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const steelMap = tiledMap(
    facadeTexture("steel", 0xd5dcde, quality),
    bayRepeats(spec.width, 9),
    floorRepeats(spec.height, 13),
  );
  const steel = std(0xd0d8da, 0.28, 0.42, steelMap);
  const finMat = std(0xe8eef0, 0.24, 0.44);
  const windowMat = glass(0x2c3c44, 0.2, 0.38);
  const podiumMap = tiledMap(facadeTexture("steel", 0xb8c2c0, quality), 3, 2);
  const podiumMat = std(0xb8c2c0, 0.34, 0.4, podiumMap);
  const baseMat = std(0x8e9694, 0.56, 0.2, tiledMap(facadeTexture("steel", 0x8e9694, quality), 4, 1));
  const lobby = glass(0x6d8c98, 0.18, 0.38);
  const plant = std(0x8a9290, 0.4, 0.36);
  const canopy = std(0xd5dcde, 0.28, 0.4);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const baseH = addStreetBase(group, x, z, shaftW * 1.34, shaftD * 1.36, baseMat);
  const podiumH = Math.min(18, spec.height * 0.065);
  const yPodium = addPodium(group, x, z, shaftW * 1.22, shaftD * 1.24, podiumH, baseH, podiumMat, "metal");
  addEntranceBand(group, x, z, shaftW * 1.22, shaftD * 1.24, baseH, lobby, finMat, canopy);

  const crownH = 13.5;
  const shaftH = spec.height - yPodium - crownH;
  box(group, shaftW, shaftH, shaftD, x, yPodium + shaftH * 0.5, z, steel, "metal", `hero-${spec.id}`);
  const finsX = segs(quality, 7, 9, 11);
  const finsZ = segs(quality, 5, 7, 8);
  addVerticalFins(group, x, z, shaftW, shaftD, yPodium, shaftH, finsX, finsZ, 1.05, 1.25, finMat, "metal");
  addCornerPiers(group, x, z, shaftW, shaftD, yPodium, shaftH, 1.25, finMat, "metal");
  addFloorBands(group, x, z, shaftW, shaftD, yPodium, shaftH, quality === "low" ? 11.1 : 7.4, 0.34, 0.46, finMat, "metal");
  addPunchedWindows(
    group,
    x,
    z,
    shaftW,
    shaftD,
    yPodium,
    shaftH,
    finsX,
    finsZ,
    quality === "low" ? 11.1 : quality === "high" ? 3.7 : 7.4,
    windowMat,
  );
  addRecessedMechanicalCrown(group, x, z, shaftW, shaftD, spec.height - crownH, crownH, steel, plant);
}

function addBayAdelaide(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const tint = spec.color || 0x3d6e82;
  const glassMap = tiledMap(
    facadeTexture("glass", tint, quality),
    bayRepeats(spec.width, 8),
    floorRepeats(spec.height, 13),
  );
  const curtain = glass(0x3a6a7c, 0.2, 0.38, glassMap);
  const frame = std(0xd5e0e6, 0.28, 0.4);
  const windowMat = glass(0x1c3038, 0.2, 0.36);
  const podiumMap = tiledMap(facadeTexture("glass", 0x4a6874, quality), 3, 2);
  const podiumMat = std(0x5a7480, 0.38, 0.24, podiumMap);
  const baseMat = std(0x5a6468, 0.64, 0.08, tiledMap(facadeTexture("glass", 0x5a6468, quality), 4, 1));
  const lobby = glass(0x3d6474, 0.18, 0.38);
  const canopy = std(0xc5d2d8, 0.32, 0.36);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const baseH = addStreetBase(group, x, z, shaftW * 1.36, shaftD * 1.38, baseMat);
  const podiumH = Math.min(17, spec.height * 0.064);
  const yPodium = addPodium(group, x, z, shaftW * 1.28, shaftD * 1.3, podiumH, baseH, podiumMat, "stone");
  addEntranceBand(group, x, z, shaftW * 1.28, shaftD * 1.3, baseH, lobby, frame, canopy);
  box(group, shaftW * 1.08, 6.4, shaftD * 1.1, x, yPodium + 3.2, z, podiumMat, "stone");

  const crownH = 12.8;
  const shaftH = spec.height - yPodium - 6.4 - crownH;
  const shaftBase = yPodium + 6.4;
  box(group, shaftW, shaftH, shaftD, x, shaftBase + shaftH * 0.5, z, curtain, "glass", `hero-${spec.id}`);
  const cols = segs(quality, 6, 8, 10);
  const rows = segs(quality, 14, 20, 26);
  addMullionGrid(group, x, z, shaftW, shaftD, shaftBase, shaftH, cols, rows, frame);
  addPunchedWindows(
    group,
    x,
    z,
    shaftW,
    shaftD,
    shaftBase,
    shaftH,
    cols,
    Math.max(4, cols - 1),
    quality === "low" ? 11.1 : quality === "high" ? 3.7 : 7.4,
    windowMat,
  );
  addFramedCrown(group, x, z, shaftW, shaftD, spec.height - crownH, crownH, curtain, frame);
}

function addGlassOffice(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
  x: number,
  z: number,
): void {
  const tint = spec.color || 0x5d7f90;
  const glassMap = tiledMap(
    facadeTexture("glass", tint, quality),
    bayRepeats(spec.width, 8),
    floorRepeats(spec.height, 13),
  );
  const curtain = glass(tint, 0.2, 0.38, glassMap);
  const frame = std(0xc5d0d6, 0.32, 0.4);
  const podiumMap = tiledMap(facadeTexture("glass", 0x6d7f88, quality), 3, 2);
  const podiumMat = std(0x7d8b92, 0.42, 0.22, podiumMap);
  const baseMat = std(0x6a7378, 0.64, 0.08, tiledMap(facadeTexture("glass", 0x6a7378, quality), 4, 1));
  const lobby = glass(0x6f8b98, 0.18, 0.38, tiledMap(facadeTexture("glass", 0x6f8b98, quality), 4, 1));
  const canopy = std(0xb7c2c8, 0.34, 0.36);

  const shaftW = spec.width;
  const shaftD = spec.depth;
  const baseH = addStreetBase(group, x, z, shaftW * 1.28, shaftD * 1.3, baseMat);
  const podiumH = Math.min(15, spec.height * 0.06);
  const yPodium = addPodium(group, x, z, shaftW * 1.18, shaftD * 1.2, podiumH, baseH, podiumMat, "stone");
  addEntranceBand(group, x, z, shaftW * 1.18, shaftD * 1.2, baseH, lobby, frame, canopy);

  const crownH = 8.2;
  const shaftH = spec.height - yPodium - crownH;
  box(group, shaftW, shaftH, shaftD, x, yPodium + shaftH * 0.5, z, curtain, "glass", `hero-${spec.id}`);
  const cols = quality === "low" ? 5 : 7;
  const rows = quality === "low" ? 12 : 18;
  addMullionGrid(group, x, z, shaftW, shaftD, yPodium, shaftH, cols, rows, frame);
  addFlatCrown(group, x, z, shaftW * 0.96, shaftD * 0.96, spec.height - crownH, crownH, frame, frame, "metal");
}

export function addFinancialTower(
  group: THREE.Group,
  spec: FinancialTowerSpec,
  quality: SkylineQuality,
): number {
  const { x, z } = worldOf(spec);
  const kind = kindOf(spec);
  if (kind === "first-canadian") addFirstCanadian(group, spec, quality, x, z);
  else if (kind === "scotia-plaza") addScotia(group, spec, quality, x, z);
  else if (kind === "td-centre") addTdCentre(group, spec, quality, x, z);
  else if (kind === "royal-bank") addRoyalBank(group, spec, quality, x, z);
  else if (kind === "commerce-west") addCommerce(group, spec, quality, x, z);
  else if (kind === "bay-adelaide") addBayAdelaide(group, spec, quality, x, z);
  else if (kind === "steel-slab") addCommerce(group, spec, quality, x, z);
  else if (kind === "mies") addTdCentre(group, spec, quality, x, z);
  else if (kind === "slab-crown") addFirstCanadian(group, spec, quality, x, z);
  else if (kind === "step-crown") addScotia(group, spec, quality, x, z);
  else addGlassOffice(group, spec, quality, x, z);
  return spec.height;
}
