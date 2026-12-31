import * as THREE from "three";
import { heroWorld, type HeroSpec } from "../data";
import { tag } from "../geom";
import type { SkylineQuality } from "../types";

const HANDLED_STYLES = new Set([
  "curved",
  "diagrid",
  "glass-condo",
  "slender",
  "construction",
  "masonry-hotel",
]);

const HANDLED_IDS = new Set([
  "cibc-square",
  "l-tower",
  "aura",
  "ten-york",
  "one-bloor-west",
  "skytower",
  "td-terrace",
  "shangri-la",
  "st-regis",
  "massey",
  "ey-tower",
  "royal-york",
]);

type FacadePattern = "glass" | "condo" | "dark-glass" | "concrete" | "masonry" | "hotel";

interface Pose {
  x: number;
  y: number;
  z: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const textureCache = new Map<string, THREE.DataTexture>();

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function paintFacade(width: number, height: number, pattern: FacadePattern, base: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  const br = (base >> 16) & 255;
  const bg = (base >> 8) & 255;
  const bb = base & 255;
  const floors = pattern === "masonry" || pattern === "hotel" ? 16 : pattern === "condo" ? 18 : 14;
  const bays = pattern === "masonry" ? 10 : pattern === "condo" ? 12 : 9;

  for (let y = 0; y < height; y++) {
    const v = y / height;
    const floorF = v * floors;
    const fy = floorF - Math.floor(floorF);
    const floorId = Math.floor(floorF);
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const bayF = u * bays;
      const fx = bayF - Math.floor(bayF);
      const bayId = Math.floor(bayF);
      const n = hash2(x * 0.37, y * 0.41);
      const paneN = hash2(bayId * 2.7 + 0.4, floorId * 3.1 + 0.6);
      let r = br;
      let g = bg;
      let b = bb;

      if (pattern === "glass" || pattern === "dark-glass" || pattern === "hotel") {
        const mullion = fx < 0.09 || fx > 0.91 || fy < 0.11 || fy > 0.89;
        if (mullion) {
          r = (pattern === "dark-glass" ? 118 : 176) + n * 10;
          g = (pattern === "dark-glass" ? 128 : 184) + n * 10;
          b = (pattern === "dark-glass" ? 136 : 192) + n * 8;
        } else {
          const lift = pattern === "dark-glass" ? 0.62 : 0.78;
          const sky = 0.34 + (1 - fy) * 0.22 + paneN * 0.16;
          r = br * lift + sky * (pattern === "dark-glass" ? 34 : 52);
          g = bg * lift + sky * (pattern === "dark-glass" ? 42 : 60);
          b = bb * lift + sky * (pattern === "dark-glass" ? 50 : 68);
          if (paneN > 0.82) {
            r += 16;
            g += 18;
            b += 14;
          }
        }
      } else if (pattern === "condo") {
        const slab = fy < 0.18 || fy > 0.88;
        const rail = fy > 0.18 && fy < 0.3;
        const mullion = fx < 0.08 || fx > 0.92;
        if (slab) {
          r = 226 + n * 8;
          g = 230 + n * 8;
          b = 234 + n * 6;
        } else if (rail) {
          r = 176 + n * 10;
          g = 184 + n * 8;
          b = 190 + n * 8;
        } else if (mullion) {
          r = 158 + n * 8;
          g = 166 + n * 8;
          b = 172 + n * 6;
        } else {
          r = br * 0.62 + 36 + paneN * 22;
          g = bg * 0.66 + 42 + paneN * 18;
          b = bb * 0.7 + 48 + paneN * 16;
        }
      } else if (pattern === "concrete") {
        const speck = (n - 0.5) * 26;
        const pour = Math.sin(v * 42.0) * 7;
        r = br + speck + pour;
        g = bg + speck * 0.92 + pour;
        b = bb + speck * 0.84 + pour * 0.8;
        if (fy < 0.08) {
          r -= 18;
          g -= 18;
          b -= 16;
        }
      } else {
        const course = fy < 0.12;
        const joint = fx < 0.06;
        const window = !course && !joint && fx > 0.22 && fx < 0.78 && fy > 0.26 && fy < 0.8;
        const speck = (n - 0.5) * 14;
        r = br + speck;
        g = bg + speck * 0.9;
        b = bb + speck * 0.7;
        if (course || joint) {
          r -= 28;
          g -= 24;
          b -= 18;
        } else if (window) {
          r = 38 + paneN * 18;
          g = 46 + paneN * 16;
          b = 54 + paneN * 14;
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

function facadeTexture(pattern: FacadePattern, base: number, quality: SkylineQuality): THREE.DataTexture {
  const key = `${pattern}:${base}:${quality}`;
  const cached = textureCache.get(key);
  if (cached) return cached;
  const width = quality === "low" ? 64 : 128;
  const height = quality === "low" ? 128 : 256;
  const texture = new THREE.DataTexture(paintFacade(width, height, pattern, base), width, height);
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
  const tiled = map.clone();
  tiled.wrapS = THREE.RepeatWrapping;
  tiled.wrapT = THREE.RepeatWrapping;
  tiled.repeat.set(Math.max(1, repeatX), Math.max(1, repeatY));
  tiled.needsUpdate = true;
  return tiled;
}

function std(
  color: number,
  roughness: number,
  metalness = 0.08,
  map?: THREE.Texture,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : color,
    map: map ?? null,
    roughness,
    metalness,
  });
  material.envMapIntensity = 0.72;
  return material;
}

function glassMat(
  color: number,
  roughness = 0.22,
  metalness = 0.32,
  map?: THREE.Texture,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : color,
    map: map ?? null,
    roughness: Math.min(0.28, Math.max(0.16, roughness)),
    metalness: Math.min(0.42, Math.max(0.22, metalness)),
    emissive: 0x14110c,
    emissiveIntensity: 0.04,
    side: THREE.FrontSide,
  });
  material.envMapIntensity = 0.92;
  return material;
}

function addMesh(group: THREE.Group, mesh: THREE.Mesh, surface: string): THREE.Mesh {
  tag(mesh, surface, "landmark");
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function segs(quality: SkylineQuality, low: number, medium: number, high: number): number {
  if (quality === "low") return low;
  if (quality === "high") return high;
  return medium;
}

function floorStep(quality: SkylineQuality): number {
  if (quality === "low") return 3;
  if (quality === "high") return 1;
  return 2;
}

function applyPose(object: THREE.Object3D, pose: Pose): void {
  object.position.set(pose.x, pose.y, pose.z);
  object.rotation.set(pose.rx ?? 0, pose.ry ?? 0, pose.rz ?? 0);
  object.scale.set(pose.sx ?? 1, pose.sy ?? 1, pose.sz ?? 1);
}

function instanceBoxes(
  group: THREE.Group,
  material: THREE.MeshStandardMaterial,
  surface: string,
  name: string,
  size: [number, number, number],
  poses: Pose[],
): void {
  if (poses.length === 0) return;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material, poses.length);
  mesh.name = name;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < poses.length; i++) {
    applyPose(dummy, poses[i]!);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  addMesh(group, mesh, surface);
}

function instancePlanes(
  group: THREE.Group,
  material: THREE.MeshStandardMaterial,
  surface: string,
  name: string,
  size: [number, number],
  poses: Pose[],
): void {
  if (poses.length === 0) return;
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(size[0], size[1]), material, poses.length);
  mesh.name = name;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < poses.length; i++) {
    applyPose(dummy, poses[i]!);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  addMesh(group, mesh, surface);
}

function box(
  group: THREE.Group,
  material: THREE.MeshStandardMaterial,
  surface: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  name?: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  if (name) mesh.name = name;
  return addMesh(group, mesh, surface);
}

function yawPoint(x: number, z: number, yaw: number, along: number, side: number): { x: number; z: number } {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x + along * c - side * s, z: z + along * s + side * c };
}

function addCrane(group: THREE.Group, x: number, z: number, height: number, yaw: number, id: string): void {
  const yellow = std(0xe2a21a, 0.38, 0.34);
  const dark = std(0x2a3136, 0.42, 0.26);
  const steel = std(0x8d949a, 0.34, 0.4);
  const glass = glassMat(0x6f8794, 0.2, 0.28);
  const mastH = Math.max(64, height);
  const mastW = 3.4;
  const half = mastW * 0.5;
  const chord = 0.38;
  const posts: Pose[] = [
    { x: x - half, y: mastH * 0.5, z: z - half, sy: mastH },
    { x: x + half, y: mastH * 0.5, z: z - half, sy: mastH },
    { x: x - half, y: mastH * 0.5, z: z + half, sy: mastH },
    { x: x + half, y: mastH * 0.5, z: z + half, sy: mastH },
  ];
  instanceBoxes(group, yellow, "metal", "hero-crane", [chord, 1, chord], posts);

  const braces: Pose[] = [];
  const bay = 7.2;
  for (let y = 4; y < mastH - 6; y += bay) {
    braces.push({ x, y, z: z + half, sx: mastW, sy: 0.22, sz: 0.22 });
    braces.push({ x, y, z: z - half, sx: mastW, sy: 0.22, sz: 0.22 });
    braces.push({ x: x + half, y, z, sx: 0.22, sy: 0.22, sz: mastW });
    braces.push({ x: x - half, y, z, sx: 0.22, sy: 0.22, sz: mastW });
    const diag = Math.hypot(mastW, bay);
    const tilt = Math.atan2(mastW, bay);
    braces.push({ x, y: y + bay * 0.5, z: z + half, sx: 0.2, sy: diag, sz: 0.2, rz: tilt });
    braces.push({ x, y: y + bay * 0.5, z: z + half, sx: 0.2, sy: diag, sz: 0.2, rz: -tilt });
    braces.push({ x, y: y + bay * 0.5, z: z - half, sx: 0.2, sy: diag, sz: 0.2, rz: tilt });
    braces.push({ x, y: y + bay * 0.5, z: z - half, sx: 0.2, sy: diag, sz: 0.2, rz: -tilt });
    braces.push({ x: x + half, y: y + bay * 0.5, z, sx: 0.2, sy: diag, sz: 0.2, rx: tilt });
    braces.push({ x: x + half, y: y + bay * 0.5, z, sx: 0.2, sy: diag, sz: 0.2, rx: -tilt });
    braces.push({ x: x - half, y: y + bay * 0.5, z, sx: 0.2, sy: diag, sz: 0.2, rx: tilt });
    braces.push({ x: x - half, y: y + bay * 0.5, z, sx: 0.2, sy: diag, sz: 0.2, rx: -tilt });
  }
  instanceBoxes(group, yellow, "metal", `hero-crane-braces-${id}`, [1, 1, 1], braces);

  const deckY = mastH - 1.4;
  box(group, yellow, "metal", mastW + 1.6, 0.7, mastW + 1.6, x, deckY, z);
  const cabPos = yawPoint(x, z, yaw, 1.6, 2.4);
  box(group, dark, "metal", 3.4, 2.8, 2.6, cabPos.x, deckY + 1.8, cabPos.z);
  box(group, glass, "glass", 2.6, 1.5, 0.12, cabPos.x, deckY + 2.0, cabPos.z + 1.2);

  const jibLen = 86;
  const jibW = 2.2;
  const jibH = 2.6;
  const jibMembers: Pose[] = [];
  const jibBays = 12;
  for (let i = 0; i <= jibBays; i++) {
    const along = (i / jibBays) * jibLen;
    const p = yawPoint(x, z, yaw, along, 0);
    jibMembers.push({ x: p.x, y: deckY + jibH, z: p.z, ry: -yaw, sx: 0.22, sy: 0.22, sz: jibW });
    jibMembers.push({ x: p.x, y: deckY + jibH * 0.5, z: p.z, sx: 0.2, sy: jibH, sz: 0.2 });
    if (i < jibBays) {
      const mid = yawPoint(x, z, yaw, along + jibLen / jibBays * 0.5, 0);
      const bayLen = jibLen / jibBays;
      jibMembers.push({ x: mid.x, y: deckY + jibH, z: mid.z, ry: -yaw, sx: bayLen, sy: 0.2, sz: 0.2 });
      jibMembers.push({ x: mid.x, y: deckY, z: mid.z, ry: -yaw, sx: bayLen, sy: 0.2, sz: 0.2 });
      const diag = Math.hypot(bayLen, jibH);
      const tilt = Math.atan2(jibH, bayLen);
      jibMembers.push({ x: mid.x, y: deckY + jibH * 0.5, z: mid.z, ry: -yaw, rz: tilt, sx: diag, sy: 0.18, sz: 0.18 });
      jibMembers.push({ x: mid.x, y: deckY + jibH * 0.5, z: mid.z, ry: -yaw, rz: -tilt, sx: diag, sy: 0.18, sz: 0.18 });
    }
  }
  const jibMeshName = `hero-crane-jib-${id}`;
  instanceBoxes(group, yellow, "metal", jibMeshName, [1, 1, 1], jibMembers);

  const counterLen = 22;
  const counterMembers: Pose[] = [];
  for (let i = 0; i <= 4; i++) {
    const along = -(i / 4) * counterLen;
    const p = yawPoint(x, z, yaw, along, 0);
    counterMembers.push({ x: p.x, y: deckY + 1.8, z: p.z, ry: -yaw, sx: 0.22, sy: 0.22, sz: 2.0 });
    if (i < 4) {
      const mid = yawPoint(x, z, yaw, along - counterLen / 8, 0);
      counterMembers.push({ x: mid.x, y: deckY + 1.8, z: mid.z, ry: -yaw, sx: counterLen / 4, sy: 0.2, sz: 0.2 });
      counterMembers.push({ x: mid.x, y: deckY, z: mid.z, ry: -yaw, sx: counterLen / 4, sy: 0.2, sz: 0.2 });
    }
  }
  instanceBoxes(group, yellow, "metal", `hero-crane-counter-${id}`, [1, 1, 1], counterMembers);
  const weight = yawPoint(x, z, yaw, -16, 0);
  box(group, std(0x5c6166, 0.7, 0.12), "concrete", 6.4, 3.2, 3.6, weight.x, deckY + 0.4, weight.z);
  box(group, std(0x4e5358, 0.7, 0.12), "concrete", 5.2, 2.6, 3.2, weight.x, deckY - 2.2, weight.z);

  const apexH = 12;
  box(group, yellow, "metal", 0.7, apexH, 0.7, x, deckY + apexH * 0.5 + 1.2, z);
  const apexTop = yawPoint(x, z, yaw, 0, 0);
  const pendantEnd = yawPoint(x, z, yaw, 28, 0);
  const pendant = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 30), steel);
  pendant.position.set((apexTop.x + pendantEnd.x) * 0.5, deckY + apexH * 0.55, (apexTop.z + pendantEnd.z) * 0.5);
  pendant.rotation.y = -yaw;
  pendant.rotation.x = 0.42;
  addMesh(group, pendant, "metal");
  const backStay = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 18), steel);
  const backEnd = yawPoint(x, z, yaw, -16, 0);
  backStay.position.set((apexTop.x + backEnd.x) * 0.5, deckY + apexH * 0.5, (apexTop.z + backEnd.z) * 0.5);
  backStay.rotation.y = -yaw;
  backStay.rotation.x = -0.55;
  addMesh(group, backStay, "metal");

  const trolley = yawPoint(x, z, yaw, 48, 0);
  box(group, dark, "metal", 1.6, 0.7, 1.8, trolley.x, deckY - 0.2, trolley.z);
  box(group, steel, "metal", 0.12, 26, 0.12, trolley.x, deckY - 13.2, trolley.z);
  box(group, dark, "metal", 1.1, 1.4, 0.8, trolley.x, deckY - 26.6, trolley.z);
}

function boxWindows(
  x: number,
  z: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  floorH: number,
  bayW: number,
  step: number,
  outset: number,
): Pose[] {
  const poses: Pose[] = [];
  const faces: Array<{ nx: number; nz: number; span: number; ry: number }> = [
    { nx: 0, nz: 1, span: width, ry: 0 },
    { nx: 0, nz: -1, span: width, ry: Math.PI },
    { nx: 1, nz: 0, span: depth, ry: Math.PI / 2 },
    { nx: -1, nz: 0, span: depth, ry: -Math.PI / 2 },
  ];
  for (const face of faces) {
    const cols = Math.max(2, Math.floor(face.span / bayW));
    const used = cols * bayW;
    const start = -used * 0.5 + bayW * 0.5;
    for (let y = y0; y < y1; y += floorH * step) {
      for (let c = 0; c < cols; c++) {
        const along = start + c * bayW;
        const px = face.nz !== 0 ? x + along : x + face.nx * (width * 0.5 + outset);
        const pz = face.nx !== 0 ? z + along : z + face.nz * (depth * 0.5 + outset);
        poses.push({ x: px, y: y + floorH * 0.48, z: pz, ry: face.ry });
      }
    }
  }
  return poses;
}

function footprintWindows(
  points: Array<[number, number]>,
  y0: number,
  y1: number,
  floorH: number,
  bayW: number,
  step: number,
  outset: number,
): Pose[] {
  const poses: Pose[] = [];
  if (points.length < 3) return poses;
  let cx = 0;
  let cz = 0;
  for (const point of points) {
    cx += point[0];
    cz += point[1];
  }
  cx /= points.length;
  cz /= points.length;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < bayW * 0.8) continue;
    let nx = -dz / len;
    let nz = dx / len;
    const mx = (a[0] + b[0]) * 0.5;
    const mz = (a[1] + b[1]) * 0.5;
    if ((mx - cx) * nx + (mz - cz) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const cols = Math.max(1, Math.floor(len / bayW));
    const used = cols * bayW;
    const start = (len - used) * 0.5 + bayW * 0.5;
    const ry = Math.atan2(nx, nz);
    for (let y = y0; y < y1; y += floorH * step) {
      for (let c = 0; c < cols; c++) {
        const t = (start + c * bayW) / len;
        poses.push({
          x: a[0] + dx * t + nx * outset,
          y: y + floorH * 0.48,
          z: a[1] + dz * t + nz * outset,
          ry,
        });
      }
    }
  }
  return poses;
}

function addPodium(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  height: number,
  color: number,
  quality: SkylineQuality,
): void {
  const stone = std(color, 0.62, 0.1, tiledMap(facadeTexture("concrete", color, quality), width / 18, height / 8));
  box(group, stone, "stone", width, height, depth, x, height * 0.5, z);
  const lobby = glassMat(0x6f8b99, 0.2, 0.3, tiledMap(facadeTexture("glass", 0x6f8b99, quality), width / 16, 2));
  box(group, lobby, "glass", width * 0.92, height * 0.42, 0.35, x, height * 0.38, z + depth * 0.5 + 0.12);
  box(group, std(0x4e585e, 0.48, 0.16), "stone", width * 1.04, 1.1, depth * 1.04, x, height + 0.4, z);
}

function addBalconyBands(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  floorH: number,
  step: number,
  color: number,
  name: string,
  slab = 0.72,
  out = 1.9,
): void {
  const poses: Pose[] = [];
  for (let y = y0; y < y1; y += floorH * step) {
    poses.push({ x, y, z: z + depth * 0.5 + out * 0.5, sx: width + 0.7, sy: slab, sz: out });
    poses.push({ x, y, z: z - depth * 0.5 - out * 0.5, sx: width + 0.7, sy: slab, sz: out });
    poses.push({ x: x + width * 0.5 + out * 0.5, y, z, sx: out, sy: slab, sz: depth + 0.7 });
    poses.push({ x: x - width * 0.5 - out * 0.5, y, z, sx: out, sy: slab, sz: depth + 0.7 });
  }
  instanceBoxes(group, std(color, 0.46, 0.14), "concrete", name, [1, 1, 1], poses);
}

function addFloorBands(
  group: THREE.Group,
  x: number,
  z: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  floorH: number,
  step: number,
  color: number,
  name: string,
): void {
  const poses: Pose[] = [];
  for (let y = y0; y < y1; y += floorH * step) {
    poses.push({ x, y, z: z + depth * 0.5 + 0.12, sx: width + 0.2, sy: 0.28, sz: 0.28 });
    poses.push({ x, y, z: z - depth * 0.5 - 0.12, sx: width + 0.2, sy: 0.28, sz: 0.28 });
    poses.push({ x: x + width * 0.5 + 0.12, y, z, sx: 0.28, sy: 0.28, sz: depth + 0.2 });
    poses.push({ x: x - width * 0.5 - 0.12, y, z, sx: 0.28, sy: 0.28, sz: depth + 0.2 });
  }
  instanceBoxes(group, std(color, 0.38, 0.22), "metal", name, [1, 1, 1], poses);
}

function ellipseRingGeometry(
  rx: number,
  rz: number,
  outset: number,
  thickness: number,
  segments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const half = thickness * 0.5;
  const push = (x: number, y: number, z: number): number => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    return index;
  };
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const ix0 = Math.cos(a0) * rx;
    const iz0 = Math.sin(a0) * rz;
    const ix1 = Math.cos(a1) * rx;
    const iz1 = Math.sin(a1) * rz;
    const ox0 = Math.cos(a0) * (rx + outset);
    const oz0 = Math.sin(a0) * (rz + outset);
    const ox1 = Math.cos(a1) * (rx + outset);
    const oz1 = Math.sin(a1) * (rz + outset);
    const t0 = push(ix0, half, iz0);
    const t1 = push(ox0, half, oz0);
    const t2 = push(ox1, half, oz1);
    const t3 = push(ix1, half, iz1);
    const b0 = push(ix0, -half, iz0);
    const b1 = push(ox0, -half, oz0);
    const b2 = push(ox1, -half, oz1);
    const b3 = push(ix1, -half, iz1);
    indices.push(t0, t1, t2, t0, t2, t3);
    indices.push(b0, b2, b1, b0, b3, b2);
    indices.push(t1, b1, b2, t1, b2, t2);
    indices.push(t0, t3, b3, t0, b3, b0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function addEllipseBalconySlabs(
  group: THREE.Group,
  x: number,
  z: number,
  rx: number,
  rz: number,
  y0: number,
  y1: number,
  floorH: number,
  step: number,
  segments: number,
  color: number,
  name: string,
  leanAt?: (y: number) => number,
  scaleAt?: (y: number) => number,
  leanXAt?: (y: number) => number,
  outset = 2.35,
  thickness = 1.15,
): void {
  const poses: Pose[] = [];
  for (let y = y0; y < y1; y += floorH * step) {
    const lean = leanAt ? leanAt(y) : 0;
    const leanX = leanXAt ? leanXAt(y) : 0;
    const scale = scaleAt ? scaleAt(y) : 1;
    poses.push({ x: x + leanX, y, z: z + lean, sx: scale, sy: 1, sz: scale });
  }
  if (poses.length === 0) return;
  const mesh = new THREE.InstancedMesh(
    ellipseRingGeometry(rx, rz, outset, thickness, segments),
    std(color, 0.44, 0.16),
    poses.length,
  );
  mesh.name = name;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < poses.length; i++) {
    applyPose(dummy, poses[i]!);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  addMesh(group, mesh, "concrete");
}

function loftEllipseShaft(
  height: number,
  slices: number,
  radial: number,
  sample: (t: number) => { rx: number; rz: number; x: number; z: number },
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let s = 0; s <= slices; s++) {
    const t = s / slices;
    const y = t * height;
    const ring = sample(t);
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      const cx = Math.cos(a);
      const sz = Math.sin(a);
      const nx = cx / Math.max(0.001, ring.rx);
      const nz = sz / Math.max(0.001, ring.rz);
      const len = Math.hypot(nx, nz) || 1;
      positions.push(ring.x + cx * ring.rx, y, ring.z + sz * ring.rz);
      normals.push(nx / len, 0, nz / len);
      uvs.push(i / radial, t);
    }
  }
  const stride = radial + 1;
  for (let s = 0; s < slices; s++) {
    for (let i = 0; i < radial; i++) {
      const a = s * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function simplifyRing(points: Array<[number, number]>, maxPoints: number): Array<[number, number]> {
  if (points.length <= maxPoints) return points;
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < maxPoints; i++) {
    const index = Math.round((i * points.length) / maxPoints) % points.length;
    const point = points[index]!;
    const prev = ring[ring.length - 1];
    if (prev && prev[0] === point[0] && prev[1] === point[1]) continue;
    ring.push(point);
  }
  return ring.length >= 3 ? ring : points;
}

function addFootprintBalconies(
  group: THREE.Group,
  points: Array<[number, number]>,
  y0: number,
  y1: number,
  floorH: number,
  step: number,
  color: number,
  name: string,
): void {
  if (points.length < 3) return;
  let cx = 0;
  let cz = 0;
  for (const point of points) {
    cx += point[0];
    cz += point[1];
  }
  cx /= points.length;
  cz /= points.length;
  const poses: Pose[] = [];
  const out = 2.25;
  const slab = 0.92;
  for (let y = y0; y < y1; y += floorH * step) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 2.2) continue;
      let nx = -dz / len;
      let nz = dx / len;
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      if ((mx - cx) * nx + (mz - cz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      poses.push({
        x: mx + nx * out * 0.5,
        y,
        z: mz + nz * out * 0.5,
        ry: Math.atan2(nx, nz),
        sx: len + 0.2,
        sy: slab,
        sz: out,
      });
    }
  }
  instanceBoxes(group, std(color, 0.44, 0.16), "concrete", name, [1, 1, 1], poses);
}

function addDiagridFace(
  poses: Pose[],
  originX: number,
  originZ: number,
  span: number,
  y0: number,
  y1: number,
  nx: number,
  nz: number,
  diamondH: number,
  diamondW: number,
  outset: number,
): void {
  const rows = Math.max(2, Math.round((y1 - y0) / diamondH));
  const cols = Math.max(2, Math.round(span / diamondW));
  const cellH = (y1 - y0) / rows;
  const cellW = span / cols;
  const barLen = Math.hypot(cellW, cellH);
  const tilt = Math.atan2(cellW, cellH);
  const alongYaw = nz !== 0 ? 0 : Math.PI / 2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const along = -span * 0.5 + (c + 0.5) * cellW;
      const y = y0 + (r + 0.5) * cellH;
      const px = nz !== 0 ? originX + along : originX + nx * outset;
      const pz = nx !== 0 ? originZ + along : originZ + nz * outset;
      poses.push({
        x: px,
        y,
        z: pz,
        ry: alongYaw,
        rz: nz !== 0 ? tilt : 0,
        rx: nx !== 0 ? tilt : 0,
        sy: barLen,
      });
      poses.push({
        x: px,
        y,
        z: pz,
        ry: alongYaw,
        rz: nz !== 0 ? -tilt : 0,
        rx: nx !== 0 ? -tilt : 0,
        sy: barLen,
      });
    }
  }
}

function addCibcSquare(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glassMap = tiledMap(facadeTexture("dark-glass", 0x1a2a32, quality), w / 12, h / 24);
  const glass = glassMat(0x1a2a32, 0.2, 0.34, glassMap);
  const dark = glassMat(0x16242c, 0.22, 0.32, tiledMap(facadeTexture("dark-glass", 0x16242c, quality), w / 14, h / 26));
  const frame = new THREE.MeshStandardMaterial({
    color: 0xf4f8fb,
    roughness: 0.26,
    metalness: 0.38,
    emissive: 0xe8f1f6,
    emissiveIntensity: 0.14,
  });
  frame.envMapIntensity = 0.7;
  const podiumH = 18;
  addPodium(group, x, z, w * 1.42, d * 1.46, podiumH, 0x5e676c, quality);
  box(group, std(0x4a555b, 0.5, 0.18), "stone", w * 1.54, 4.4, d * 1.58, x, podiumH + 2.2, z);

  const mainH = h - podiumH;
  const mainW = w * 0.6;
  const sideH = h * 0.76;
  const sideW = w * 0.52;
  box(group, glass, "glass", mainW, mainH, d * 0.92, x + w * 0.18, podiumH + mainH * 0.5, z, `hero-${spec.id}`);
  box(group, dark, "glass", sideW, sideH - podiumH, d * 0.86, x - w * 0.42, podiumH + (sideH - podiumH) * 0.5, z);
  box(group, std(0x24343c, 0.34, 0.28), "metal", w * 0.08, mainH * 0.98, d * 0.96, x - w * 0.08, podiumH + mainH * 0.49, z);

  const crownH = 12;
  box(group, glassMat(0x2a4654, 0.2, 0.32), "glass", mainW * 0.92, crownH, d * 0.84, x + w * 0.18, h - crownH * 0.5, z);
  box(group, frame, "metal", mainW * 0.74, 2.6, d * 0.66, x + w * 0.18, h - 1.3, z);
  box(group, frame, "metal", sideW * 0.7, 2.2, d * 0.6, x - w * 0.42, sideH - 1.1, z);

  const diamondH = quality === "low" ? 34 : 28;
  const diamondW = quality === "low" ? 13.6 : 11.8;
  const bars: Pose[] = [];
  const y0 = podiumH + 5;
  const y1 = h - 8;
  const mx = x + w * 0.18;
  const barOut = 1.15;
  addDiagridFace(bars, mx, z + d * 0.46, mainW * 0.96, y0, y1, 0, 1, diamondH, diamondW, barOut);
  addDiagridFace(bars, mx, z - d * 0.46, mainW * 0.96, y0, y1, 0, -1, diamondH, diamondW, barOut);
  addDiagridFace(bars, mx + mainW * 0.5, z, d * 0.88, y0, y1, 1, 0, diamondH, diamondW, barOut);
  addDiagridFace(bars, mx - mainW * 0.5, z, d * 0.88, y0, y1, -1, 0, diamondH, diamondW, barOut);
  const sideY1 = sideH - 6;
  const sx = x - w * 0.42;
  addDiagridFace(bars, sx, z + d * 0.43, sideW * 0.92, y0, sideY1, 0, 1, diamondH * 1.04, diamondW, 1.05);
  addDiagridFace(bars, sx, z - d * 0.43, sideW * 0.92, y0, sideY1, 0, -1, diamondH * 1.04, diamondW, 1.05);
  addDiagridFace(bars, sx + sideW * 0.5, z, d * 0.82, y0, sideY1, 1, 0, diamondH * 1.04, diamondW, 1.05);
  addDiagridFace(bars, sx - sideW * 0.5, z, d * 0.82, y0, sideY1, -1, 0, diamondH * 1.04, diamondW, 1.05);
  const barT = quality === "low" ? 2.7 : 2.35;
  instanceBoxes(group, frame, "metal", "hero-cibc-square-diagrid", [barT, 1, barT], bars);

  if (quality !== "low") {
    const windows = boxWindows(mx, z, mainW * 0.9, d * 0.88, podiumH + 4, h - 12, 3.8, 4.4, quality === "high" ? 1 : 2, 0.18);
    instancePlanes(group, glassMat(0x6f93a4, 0.2, 0.3), "glass", "hero-cibc-square-windows", [2.2, 2.5], windows);
  }
}

function addLTower(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const glass = glassMat(
    0xb7cdd8,
    0.2,
    0.28,
    tiledMap(facadeTexture("condo", 0xb7cdd8, quality), spec.width / 10, h / 18),
  );
  const podiumH = 16;
  addPodium(group, x, z, spec.width * 1.46, spec.depth * 1.58, podiumH, 0x7d858b, quality);
  box(group, std(0x6d767c, 0.55, 0.12), "stone", spec.width * 1.72, 8, spec.depth * 0.72, x, 4, z - spec.depth * 0.55);

  const shaftH = h - podiumH - 14;
  const rx = spec.width * 0.62;
  const rz = spec.depth * 0.34;
  const leanXMax = 14;
  const leanZMax = 30;
  const slices = segs(quality, 12, 18, 22);
  const radial = segs(quality, 14, 18, 22);
  const shaft = new THREE.Mesh(
    loftEllipseShaft(shaftH, slices, radial, (t) => ({
      rx: rx * (1.04 - t * 0.1),
      rz: rz * (1.04 - t * 0.08),
      x: t * t * leanXMax,
      z: t * t * leanZMax,
    })),
    glass,
  );
  shaft.position.set(x, podiumH, z);
  shaft.name = `hero-${spec.id}`;
  addMesh(group, shaft, "glass");

  const crownH = 14;
  const crown = new THREE.Mesh(
    loftEllipseShaft(crownH, 4, radial, (t) => ({
      rx: rx * (0.9 - t * 0.18),
      rz: rz * (0.92 - t * 0.16),
      x: leanXMax,
      z: leanZMax,
    })),
    glassMat(0xb7cdd8, 0.18, 0.3, tiledMap(facadeTexture("glass", 0xb7cdd8, quality), 4, 2)),
  );
  crown.position.set(x, h - crownH, z);
  addMesh(group, crown, "glass");
  box(
    group,
    std(0xe8eef2, 0.32, 0.28),
    "metal",
    spec.width * 0.48,
    1.6,
    spec.depth * 0.34,
    x + leanXMax,
    h - 0.8,
    z + leanZMax,
  );

  const leanAt = (y: number): number => {
    const t = Math.min(1, Math.max(0, (y - podiumH) / shaftH));
    return t * t * leanZMax;
  };
  const leanXAt = (y: number): number => {
    const t = Math.min(1, Math.max(0, (y - podiumH) / shaftH));
    return t * t * leanXMax;
  };
  const scaleAt = (y: number): number => {
    const t = Math.min(1, Math.max(0, (y - podiumH) / shaftH));
    return 1.02 - t * 0.08;
  };
  addEllipseBalconySlabs(
    group,
    x,
    z,
    rx,
    rz,
    podiumH + 3.6,
    h - 16,
    3.15,
    quality === "low" ? 2 : 1,
    segs(quality, 14, 18, 22),
    0xf4f7f9,
    "hero-l-tower-balconies",
    leanAt,
    scaleAt,
    leanXAt,
    1.85,
    0.52,
  );
}

function addAura(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), w / 11, h / 20),
  );
  const podiumH = 20;
  addPodium(group, x, z, w * 1.36, d * 1.42, podiumH, 0x727b81, quality);
  const crownReserve = 38;
  const shaftH = h - podiumH - crownReserve;
  box(group, glass, "glass", w, shaftH, d, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  addBalconyBands(
    group,
    x,
    z,
    w,
    d,
    podiumH + 4,
    podiumH + shaftH - 2,
    3.05,
    quality === "low" ? 2 : 1,
    0xf2f6f8,
    "hero-aura-balconies",
    0.62,
    2.15,
  );

  if (quality === "high") {
    const windows = boxWindows(x, z, w, d, podiumH + 3, podiumH + shaftH - 2, 3.05, 3.4, 2, 0.12);
    instancePlanes(group, glassMat(0x6d8b9c, 0.18, 0.3), "glass", "hero-aura-windows", [1.8, 2.05], windows);
  }

  const crownY = podiumH + shaftH;
  box(group, glass, "glass", w * 0.88, 10, d * 0.88, x, crownY + 5, z);
  addBalconyBands(group, x, z, w * 0.88, d * 0.88, crownY + 2.2, crownY + 9, 3.05, 1, 0xf2f6f8, "hero-aura-crown-balconies", 0.58, 2.0);
  box(group, glassMat(0x9bb8c6, 0.18, 0.3), "glass", w * 0.7, 8.4, d * 0.7, x, crownY + 14.2, z);
  addBalconyBands(group, x, z, w * 0.7, d * 0.7, crownY + 11.4, crownY + 17.4, 3.05, 1, 0xf2f6f8, "hero-aura-crown-mid", 0.52, 1.8);
  box(group, glassMat(0xb7d0dc, 0.18, 0.28), "glass", w * 0.52, 7.2, d * 0.52, x, crownY + 22, z);
  box(group, std(0xe8eef2, 0.28, 0.32), "metal", w * 0.32, 4.6, d * 0.32, x, crownY + 27.9, z);
  box(group, glassMat(0xd5e6ee, 0.16, 0.28), "glass", w * 0.16, 4.2, d * 0.16, x, h - 3.4, z);
  box(group, std(0xf2f6f8, 0.26, 0.34), "metal", 1.05, 3.2, 1.05, x, h - 1.6, z);
}

function tenYorkShape(width: number, depth: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-width * 0.48, -depth * 0.38);
  shape.lineTo(width * 0.28, -depth * 0.46);
  shape.quadraticCurveTo(width * 0.58, 0, width * 0.28, depth * 0.46);
  shape.lineTo(-width * 0.5, depth * 0.32);
  shape.closePath();
  return shape;
}

function addTenYork(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), w / 11, h / 20),
  );
  const fin = std(0xd5dde2, 0.28, 0.36);
  const podiumH = 16;
  addPodium(group, x, z, w * 1.36, d * 1.42, podiumH, 0x727c82, quality);
  const crownH = 18;
  const shaftH = h - podiumH - crownH;
  const geom = new THREE.ExtrudeGeometry(tenYorkShape(w, d), {
    depth: shaftH,
    bevelEnabled: false,
    curveSegments: segs(quality, 5, 8, 10),
  });
  geom.rotateX(-Math.PI / 2);
  const shaft = new THREE.Mesh(geom, glass);
  shaft.position.set(x, podiumH, z);
  shaft.name = `hero-${spec.id}`;
  addMesh(group, shaft, "glass");

  const crownGeom = new THREE.ExtrudeGeometry(tenYorkShape(w * 0.88, d * 0.88), {
    depth: crownH,
    bevelEnabled: false,
    curveSegments: segs(quality, 5, 8, 10),
  });
  crownGeom.rotateX(-Math.PI / 2);
  const crown = new THREE.Mesh(crownGeom, glassMat(0xc5d8e2, 0.18, 0.28, tiledMap(facadeTexture("glass", 0xc5d8e2, quality), 3, 2)));
  crown.position.set(x, podiumH + shaftH, z);
  addMesh(group, crown, "glass");
  const tip = new THREE.Mesh(new THREE.ConeGeometry(2.8, 8, 5), glassMat(0xd7e6ee, 0.16, 0.28));
  tip.position.set(x + w * 0.38, h - 3.2, z);
  addMesh(group, tip, "glass");

  const outline = tenYorkShape(w, d)
    .getPoints(segs(quality, 8, 12, 16))
    .map((point) => [x + point.x, z - point.y] as [number, number]);
  const balconyRing = simplifyRing(outline, segs(quality, 6, 8, 10));
  addFootprintBalconies(group, balconyRing, podiumH + 5, podiumH + shaftH - 3, 3.1, quality === "low" ? 2 : 1, 0xdce6ec, "hero-ten-york-balconies");

  if (quality === "high") {
    const windows = footprintWindows(outline, podiumH + 3, podiumH + shaftH - 3, 3.1, 3.4, 2, 0.28);
    instancePlanes(group, glassMat(0x6f8fa0, 0.18, 0.3), "glass", "hero-ten-york-windows", [1.7, 2.1], windows);
  }

  const fins: Pose[] = [];
  const finCount = segs(quality, 4, 6, 8);
  for (let i = 0; i < finCount; i++) {
    const t = (i + 0.5) / finCount;
    fins.push({
      x: x - w * 0.42 + t * w * 0.7,
      y: podiumH + shaftH * 0.5,
      z: z + d * 0.44,
      sy: shaftH * 0.96,
    });
    fins.push({
      x: x - w * 0.42 + t * w * 0.7,
      y: podiumH + shaftH * 0.5,
      z: z - d * 0.44,
      sy: shaftH * 0.96,
    });
  }
  instanceBoxes(group, fin, "metal", "hero-ten-york-fins", [0.22, 1, 0.48], fins);
}

function addConstructionTower(
  group: THREE.Group,
  spec: HeroSpec,
  quality: SkylineQuality,
  sides: number,
): void {
  void sides;
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const sky = spec.id === "skytower";
  const concreteMap = tiledMap(facadeTexture("concrete", 0x6f767c, quality), 3, h / 18);
  const concrete = std(0x6a7176, 0.78, 0.06, concreteMap);
  const slabColor = sky ? 0xcfd6da : 0xc2c8cc;
  const slabMat = std(slabColor, 0.66, 0.08, tiledMap(facadeTexture("concrete", slabColor, quality), 4, 2));
  const formwork = std(0x8a6a32, 0.58, 0.16);
  const hoistMat = std(0xb7c0c6, 0.38, 0.36);
  const columnMat = std(0x9aa1a6, 0.62, 0.12);
  const cladGlass = glassMat(
    sky ? 0x6f93a4 : 0x7f9aab,
    0.2,
    0.3,
    tiledMap(facadeTexture(sky ? "glass" : "condo", sky ? 0x6f93a4 : 0x7f9aab, quality), w / 12, 10),
  );
  const podiumH = 14;
  addPodium(group, x, z, w * 1.38, d * 1.42, podiumH, 0x747b81, quality);

  const shaftW = sky ? w * 0.92 : w;
  const shaftD = sky ? d * 0.9 : d;
  const cladTop = podiumH + (h - podiumH) * (sky ? 0.46 : 0.34);
  const openTop = h - 18;
  const coreH = h - podiumH;
  const core = new THREE.Mesh(new THREE.BoxGeometry(shaftW * 0.34, coreH, shaftD * 0.34), concrete);
  core.position.set(x, podiumH + coreH * 0.5, z);
  core.name = `hero-${spec.id}`;
  addMesh(group, core, "concrete");

  const cladH = cladTop - podiumH;
  box(group, cladGlass, "glass", shaftW, cladH, shaftD, x, podiumH + cladH * 0.5, z);
  addFloorBands(group, x, z, shaftW, shaftD, podiumH + 3, cladTop - 2, 3.25, floorStep(quality), 0xc5d0d6, `hero-${spec.id}-clad-floors`);
  if (!sky) {
    addBalconyBands(group, x, z, shaftW, shaftD, podiumH + 3, cladTop - 2, 3.25, floorStep(quality), 0xd5dee4, `hero-${spec.id}-clad-balconies`, 0.48, 1.35);
  }

  const floorH = 3.25;
  const step = quality === "low" ? 2 : 1;
  const slabPoses: Pose[] = [];
  const edgePoses: Pose[] = [];
  for (let y = cladTop + 1.6; y < openTop; y += floorH * step) {
    slabPoses.push({ x, y, z, sx: shaftW, sy: 0.42, sz: shaftD });
    edgePoses.push({ x, y: y + 0.28, z: z + shaftD * 0.5, sx: shaftW, sy: 0.38, sz: 0.28 });
    edgePoses.push({ x, y: y + 0.28, z: z - shaftD * 0.5, sx: shaftW, sy: 0.38, sz: 0.28 });
    edgePoses.push({ x: x + shaftW * 0.5, y: y + 0.28, z, sx: 0.28, sy: 0.38, sz: shaftD });
    edgePoses.push({ x: x - shaftW * 0.5, y: y + 0.28, z, sx: 0.28, sy: 0.38, sz: shaftD });
  }
  instanceBoxes(group, slabMat, "concrete", `hero-${spec.id}-slabs`, [1, 1, 1], slabPoses);
  instanceBoxes(group, columnMat, "concrete", `hero-${spec.id}-edges`, [1, 1, 1], edgePoses);

  const columns: Pose[] = [];
  const colH = openTop - cladTop;
  const corners: Array<[number, number]> = [
    [shaftW * 0.46, shaftD * 0.46],
    [shaftW * 0.46, -shaftD * 0.46],
    [-shaftW * 0.46, shaftD * 0.46],
    [-shaftW * 0.46, -shaftD * 0.46],
  ];
  for (const corner of corners) {
    columns.push({ x: x + corner[0], y: cladTop + colH * 0.5, z: z + corner[1], sy: colH });
  }
  const midCols = quality === "low" ? 1 : 2;
  for (let i = 1; i <= midCols; i++) {
    const t = i / (midCols + 1);
    columns.push({ x: x - shaftW * 0.46 + t * shaftW * 0.92, y: cladTop + colH * 0.5, z: z + shaftD * 0.46, sy: colH });
    columns.push({ x: x - shaftW * 0.46 + t * shaftW * 0.92, y: cladTop + colH * 0.5, z: z - shaftD * 0.46, sy: colH });
  }
  instanceBoxes(group, columnMat, "concrete", `hero-${spec.id}-columns`, [1.15, 1, 1.15], columns);

  box(group, formwork, "metal", shaftW * 1.06, 8.5, shaftD * 1.06, x, openTop + 2.2, z);
  box(group, concrete, "concrete", shaftW * 0.3, 16, shaftD * 0.3, x, h - 8, z);
  box(group, std(0x5c646a, 0.7, 0.1), "concrete", shaftW * 0.42, 2.2, shaftD * 0.42, x, h - 1.1, z);

  const net = std(0x3d5c46, 0.74, 0.06);
  box(group, net, "metal", shaftW * 1.04, 7.2, 0.16, x, openTop - 6, z + shaftD * 0.52);
  box(group, hoistMat, "metal", 2.6, openTop * 0.92, 2.8, x + shaftW * 0.54, podiumH + openTop * 0.46, z + shaftD * 0.18);
  box(group, hoistMat, "metal", 2.2, 8, 2.2, x + shaftW * 0.54, openTop + 2, z + shaftD * 0.18);

  const craneX = x + shaftW * 0.08;
  const craneZ = z - shaftD * 0.06;
  addCrane(group, craneX, craneZ, h + (sky ? 78 : 68), sky ? 0.88 : 0.42, spec.id);
}

function addEyTower(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glass = glassMat(
    spec.color,
    0.2,
    0.32,
    tiledMap(facadeTexture("glass", spec.color, quality), w / 13, h / 24),
  );
  const podiumH = 16;
  addPodium(group, x, z, w * 1.24, d * 1.26, podiumH, 0x667076, quality);
  const shaftH = h - podiumH - 10;
  box(group, glass, "glass", w, shaftH, d, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  addFloorBands(group, x, z, w, d, podiumH + 4, podiumH + shaftH - 2, 3.6, floorStep(quality), 0xc5d0d6, `hero-${spec.id}-floors`);
  box(group, glassMat(0x6f8b99, 0.18, 0.3), "glass", w * 0.86, 8, d * 0.86, x, h - 5, z);
  box(group, std(0xd5dee4, 0.3, 0.32), "metal", w * 0.62, 2.4, d * 0.62, x, h - 1.2, z);

  const bars: Pose[] = [];
  const diamondH = quality === "low" ? 30 : 26;
  const diamondW = quality === "low" ? 12.4 : 10.8;
  addDiagridFace(bars, x, z + d * 0.5, w * 0.94, podiumH + 3, h - 12, 0, 1, diamondH, diamondW, 0.55);
  addDiagridFace(bars, x, z - d * 0.5, w * 0.94, podiumH + 3, h - 12, 0, -1, diamondH, diamondW, 0.55);
  addDiagridFace(bars, x + w * 0.5, z, d * 0.94, podiumH + 3, h - 12, 1, 0, diamondH, diamondW, 0.55);
  addDiagridFace(bars, x - w * 0.5, z, d * 0.94, podiumH + 3, h - 12, -1, 0, diamondH, diamondW, 0.55);
  instanceBoxes(group, std(0xdce4ea, 0.3, 0.36), "metal", `hero-${spec.id}-diagrid`, [0.72, 1, 0.72], bars);
}

function addTdTerrace(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), w / 11, h / 20),
  );
  const podiumH = 22;
  addPodium(group, x, z, w * 1.58, d * 1.64, podiumH, 0x5f6d74, quality);
  box(group, std(0x4f8a4a, 0.86, 0.04), "stone", w * 1.22, 0.7, d * 1.18, x, podiumH + 0.35, z);
  const shaftH = h - podiumH - 16;
  box(group, glass, "glass", w, shaftH, d, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  addBalconyBands(group, x, z, w, d, podiumH + 4, podiumH + shaftH - 2, 3.1, quality === "low" ? 2 : 1, 0xd8e0e6, "hero-td-terrace-balconies", 0.95, 2.2);
  box(group, glass, "glass", w * 0.82, 8, d * 0.82, x, podiumH + shaftH + 4, z);
  box(group, std(0xd5dde2, 0.32, 0.3), "metal", w * 0.58, 6.4, d * 0.58, x, h - 3.2, z);
}

function addShangriLa(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const hotel = glassMat(
    0x6d8492,
    0.22,
    0.3,
    tiledMap(facadeTexture("hotel", 0x6d8492, quality), w / 11, 8),
  );
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), w / 11, h / 20),
  );
  const podiumH = 28;
  addPodium(group, x, z, w * 1.5, d * 1.54, 14, 0x6a7278, quality);
  box(group, hotel, "glass", w * 1.2, podiumH - 14, d * 1.18, x, 14 + (podiumH - 14) * 0.5, z);
  addFloorBands(group, x, z, w * 1.2, d * 1.18, 16, podiumH - 2, 3.4, 1, 0xc5d0d6, "hero-shangri-la-hotel-floors");
  const shaftH = h - podiumH - 14;
  box(group, glass, "glass", w * 0.92, shaftH, d * 0.9, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  addBalconyBands(group, x, z, w * 0.92, d * 0.9, podiumH + 4, podiumH + shaftH - 2, 3.15, quality === "low" ? 2 : 1, 0xdce4ea, "hero-shangri-la-balconies", 0.95, 2.15);
  box(group, glassMat(0x9bb4c2, 0.18, 0.3), "glass", w * 0.7, 8, d * 0.68, x, h - 9, z);
  box(group, std(0xd8e0e6, 0.3, 0.3), "metal", w * 0.46, 4.4, d * 0.44, x, h - 2.2, z);
}

function addStRegis(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const glass = glassMat(
    spec.color,
    0.18,
    0.32,
    tiledMap(facadeTexture("hotel", spec.color, quality), w / 9, h / 22),
  );
  const podiumH = 18;
  addPodium(group, x, z, w * 1.3, d * 1.32, podiumH, 0x6b7378, quality);
  const shaftH = h - podiumH - 20;
  box(group, glass, "glass", w * 0.92, shaftH, d * 0.9, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);

  const fins: Pose[] = [];
  const finCount = segs(quality, 4, 6, 8);
  for (let i = 0; i < finCount; i++) {
    const t = (i + 0.5) / finCount;
    fins.push({ x: x - w * 0.42 + t * w * 0.84, y: podiumH + shaftH * 0.5, z: z + d * 0.46, sy: shaftH * 0.98 });
    fins.push({ x: x - w * 0.42 + t * w * 0.84, y: podiumH + shaftH * 0.5, z: z - d * 0.46, sy: shaftH * 0.98 });
  }
  instanceBoxes(group, std(0xc5d0d6, 0.28, 0.36), "metal", "hero-st-regis-fins", [0.18, 1, 0.36], fins);

  addBalconyBands(group, x, z, w * 0.92, d * 0.9, podiumH + 6, podiumH + shaftH - 4, 3.4, floorStep(quality), 0xdce4ea, "hero-st-regis-bands", 0.7, 1.7);
  addFloorBands(group, x, z, w * 0.92, d * 0.9, podiumH + 4, podiumH + shaftH - 2, 3.4, floorStep(quality), 0xb7c4cc, "hero-st-regis-floors");

  box(group, glass, "glass", w * 0.74, 8, d * 0.72, x, podiumH + shaftH + 4, z);
  box(group, glassMat(0xa8c0cc, 0.16, 0.3), "glass", w * 0.52, 7, d * 0.5, x, h - 7, z);
  box(group, std(0xe4edf2, 0.28, 0.32), "metal", w * 0.28, 3.4, d * 0.26, x, h - 1.7, z);
}

function addMassey(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const hall = std(0x8a4a3a, 0.7, 0.06, tiledMap(facadeTexture("masonry", 0x8a4a3a, quality), 5, 4));
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), w / 10, h / 20),
  );
  box(group, hall, "stone", w * 1.9, 16, d * 1.74, x + w * 0.28, 8, z, `hero-${spec.id}-hall`);
  box(group, std(0x6d3a2e, 0.62, 0.08), "stone", w * 1.96, 2.4, d * 1.8, x + w * 0.28, 17.2, z);
  const hallWindows = boxWindows(x + w * 0.28, z, w * 1.7, d * 1.55, 3, 14, 3.4, 3.4, 1, 0.16);
  instancePlanes(group, glassMat(0x3d4a52, 0.24, 0.28), "glass", "hero-massey-hall-windows", [1.5, 2.0], hallWindows);
  const podiumH = 16;
  const shaftH = h - podiumH - 12;
  box(group, glass, "glass", w, shaftH, d, x - w * 0.12, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  addBalconyBands(group, x - w * 0.12, z, w, d, podiumH + 4, podiumH + shaftH - 2, 3.05, quality === "low" ? 2 : 1, 0xd8e0e6, "hero-massey-balconies", 0.9, 2.05);
  box(group, glassMat(0x8aa4b2, 0.18, 0.3), "glass", w * 0.72, 7, d * 0.72, x - w * 0.12, h - 7, z);
  box(group, std(0xd5dde2, 0.32, 0.28), "metal", w * 0.46, 3.6, d * 0.46, x - w * 0.12, h - 1.8, z);
}

function addMasonryHotel(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = spec.width;
  const d = spec.depth;
  const stoneMap = tiledMap(facadeTexture("masonry", spec.color, quality), w / 14, h / 16);
  const stone = std(spec.color, 0.74, 0.04, stoneMap);
  const trim = std(0xc4b496, 0.66, 0.05, tiledMap(facadeTexture("masonry", 0xc4b496, quality), 3, 2));
  const roof = std(0x3f6d58, 0.42, 0.26);
  const podiumH = 16;
  box(group, stone, "stone", w * 1.04, podiumH, d * 1.08, x, podiumH * 0.5, z);
  box(group, trim, "stone", w * 1.08, 1.6, d * 1.12, x, podiumH + 0.5, z);

  const wingH = h * 0.52;
  box(group, stone, "stone", w * 0.78, wingH, d * 0.86, x, podiumH + wingH * 0.5, z, `hero-${spec.id}`);
  const towerH = h - 18;
  const towerW = w * 0.28;
  box(group, stone, "stone", towerW, towerH, d * 0.96, x - w * 0.36, towerH * 0.5, z);
  box(group, stone, "stone", towerW, towerH, d * 0.96, x + w * 0.36, towerH * 0.5, z);
  box(group, stone, "stone", w * 0.34, towerH - 16, d * 0.72, x, (towerH - 16) * 0.5, z);

  box(group, trim, "stone", towerW * 1.12, 6.4, d * 1.0, x - w * 0.36, towerH + 1.4, z);
  box(group, trim, "stone", towerW * 1.12, 6.4, d * 1.0, x + w * 0.36, towerH + 1.4, z);
  box(group, trim, "stone", w * 0.8, 2.2, d * 0.9, x, podiumH + wingH + 1.0, z);

  const roofL = new THREE.Mesh(new THREE.ConeGeometry(towerW * 0.72, 16, 4), roof);
  roofL.position.set(x - w * 0.36, h - 8, z);
  roofL.rotation.y = Math.PI / 4;
  addMesh(group, roofL, "metal");
  const roofR = roofL.clone();
  roofR.position.set(x + w * 0.36, h - 8, z);
  addMesh(group, roofR, "metal");
  const mansard = new THREE.Mesh(new THREE.ConeGeometry(w * 0.22, 12, 4), roof);
  mansard.position.set(x, podiumH + wingH + 8, z);
  mansard.rotation.y = Math.PI / 4;
  addMesh(group, mansard, "metal");
  box(group, trim, "stone", w * 0.16, 12, d * 0.18, x, h - 10, z);
  box(group, roof, "metal", 2.2, 8, 2.2, x, h - 2, z);

  const step = floorStep(quality);
  const wingWindows = boxWindows(x, z, w * 0.74, d * 0.82, podiumH + 3, podiumH + wingH - 3, 3.3, 3.4, step, 0.16);
  const leftWindows = boxWindows(x - w * 0.36, z, towerW * 0.86, d * 0.9, 4, towerH - 8, 3.3, 3.2, step, 0.16);
  const rightWindows = boxWindows(x + w * 0.36, z, towerW * 0.86, d * 0.9, 4, towerH - 8, 3.3, 3.2, step, 0.16);
  instancePlanes(group, glassMat(0x3d4a52, 0.26, 0.26), "glass", "hero-royal-york-windows", [1.45, 1.95], [
    ...wingWindows,
    ...leftWindows,
    ...rightWindows,
  ]);

  const bandPoses: Pose[] = [];
  const bandStep = quality === "low" ? 3 : 2;
  for (let y = 8; y < h - 22; y += 3.3 * bandStep) {
    bandPoses.push({ x, y, z: z + d * 0.44, sx: w * 0.76, sy: 0.38, sz: 0.46 });
    bandPoses.push({ x, y, z: z - d * 0.44, sx: w * 0.76, sy: 0.38, sz: 0.46 });
    bandPoses.push({ x: x + w * 0.5, y, z, sx: 0.46, sy: 0.38, sz: d * 0.9 });
    bandPoses.push({ x: x - w * 0.5, y, z, sx: 0.46, sy: 0.38, sz: d * 0.9 });
  }
  instanceBoxes(group, trim, "stone", "hero-royal-york-bands", [1, 1, 1], bandPoses);
}

function addGenericDiagrid(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  addEyTower(group, spec, quality);
}

function addGenericCurved(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture("condo", spec.color, quality), spec.width / 12, h / 20),
  );
  const podiumH = 12;
  addPodium(group, x, z, spec.width * 1.28, spec.depth * 1.28, podiumH, 0x80888e, quality);
  const shaftH = h - podiumH - 8;
  const rx = spec.width * 0.48;
  const rz = spec.depth * 0.46;
  const radial = segs(quality, 10, 14, 16);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(rx * 0.96, rx, shaftH, radial), glass);
  shaft.position.set(x, podiumH + shaftH * 0.5, z);
  shaft.scale.set(1, 1, rz / rx);
  shaft.name = `hero-${spec.id}`;
  addMesh(group, shaft, "glass");
  addEllipseBalconySlabs(
    group,
    x,
    z,
    rx,
    rz,
    podiumH + 5,
    h - 12,
    3.1,
    floorStep(quality),
    segs(quality, 8, 10, 12),
    0xdce4ea,
    `hero-${spec.id}-balconies`,
  );
  box(group, std(0xd5dde2, 0.32, 0.3), "metal", spec.width * 0.42, 6, spec.depth * 0.4, x, h - 3, z);
}

function addGenericCondo(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality, slender: boolean): void {
  const { x, z } = heroWorld(spec);
  const h = spec.height;
  const w = slender ? spec.width * 0.92 : spec.width;
  const d = slender ? spec.depth * 0.92 : spec.depth;
  const glass = glassMat(
    spec.color,
    0.2,
    0.3,
    tiledMap(facadeTexture(slender ? "hotel" : "condo", spec.color, quality), w / 11, h / 20),
  );
  const podiumH = slender ? 12 : 16;
  addPodium(group, x, z, w * 1.24, d * 1.24, podiumH, 0x7a8288, quality);
  const shaftH = h - podiumH - (slender ? 12 : 10);
  box(group, glass, "glass", w, shaftH, d, x, podiumH + shaftH * 0.5, z, `hero-${spec.id}`);
  if (!slender) {
    addBalconyBands(group, x, z, w, d, podiumH + 4, podiumH + shaftH - 2, 3.05, floorStep(quality), 0xd8e0e6, `hero-${spec.id}-balconies`);
  } else {
    addFloorBands(group, x, z, w, d, podiumH + 4, podiumH + shaftH - 2, 3.3, floorStep(quality), 0xc5d0d6, `hero-${spec.id}-floors`);
  }
  box(group, glassMat(0x9bb4c2, 0.18, 0.28), "glass", w * 0.72, slender ? 8 : 6, d * 0.72, x, h - 7, z);
  box(group, std(0xd5dde2, 0.32, 0.3), "metal", w * 0.5, slender ? 6 : 4.4, d * 0.5, x, h - 2.2, z);
}

function handles(spec: HeroSpec): boolean {
  return HANDLED_IDS.has(spec.id) || HANDLED_STYLES.has(spec.style);
}

export function addResidentialHero(group: THREE.Group, spec: HeroSpec, quality: SkylineQuality): boolean {
  if (!handles(spec)) return false;
  if (spec.id === "cibc-square") {
    addCibcSquare(group, spec, quality);
    return true;
  }
  if (spec.id === "l-tower") {
    addLTower(group, spec, quality);
    return true;
  }
  if (spec.id === "aura") {
    addAura(group, spec, quality);
    return true;
  }
  if (spec.id === "ten-york") {
    addTenYork(group, spec, quality);
    return true;
  }
  if (spec.id === "one-bloor-west") {
    addConstructionTower(group, spec, quality, 4);
    return true;
  }
  if (spec.id === "skytower") {
    addConstructionTower(group, spec, quality, 12);
    return true;
  }
  if (spec.id === "td-terrace") {
    addTdTerrace(group, spec, quality);
    return true;
  }
  if (spec.id === "shangri-la") {
    addShangriLa(group, spec, quality);
    return true;
  }
  if (spec.id === "st-regis") {
    addStRegis(group, spec, quality);
    return true;
  }
  if (spec.id === "massey") {
    addMassey(group, spec, quality);
    return true;
  }
  if (spec.id === "ey-tower") {
    addEyTower(group, spec, quality);
    return true;
  }
  if (spec.id === "royal-york" || spec.style === "masonry-hotel") {
    addMasonryHotel(group, spec, quality);
    return true;
  }
  if (spec.style === "construction") {
    addConstructionTower(group, spec, quality, 4);
    return true;
  }
  if (spec.style === "diagrid") {
    addGenericDiagrid(group, spec, quality);
    return true;
  }
  if (spec.style === "curved") {
    addGenericCurved(group, spec, quality);
    return true;
  }
  if (spec.style === "slender") {
    addGenericCondo(group, spec, quality, true);
    return true;
  }
  if (spec.style === "glass-condo") {
    addGenericCondo(group, spec, quality, false);
    return true;
  }
  return false;
}

export const RESIDENTIAL_HERO_IDS = [
  "cibc-square",
  "l-tower",
  "aura",
  "ten-york",
  "one-bloor-west",
  "skytower",
  "td-terrace",
  "shangri-la",
  "st-regis",
  "massey",
  "ey-tower",
  "royal-york",
] as const;
