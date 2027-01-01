import { bakeTrees, span } from "./atlas";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

type Detail = "high" | "low";

interface BranchSpec {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  length: number;
  r0: number;
  r1: number;
}

interface SpeciesSpec {
  bark: number;
  barkDark: number;
  leaf: number;
  leafDark: number;
  leafLight: number;
  trunkHeight: number;
  trunkTop: number;
  trunkBot: number;
  crownY: number;
  crownRx: number;
  crownRy: number;
  crownRz: number;
  cardW: number;
  cardH: number;
  highCards: number;
  lowCards: number;
  vase: number;
  lean: number;
  branches: BranchSpec[];
}

const BARK_U = 0.035;
const BARK_V = 0.035;
const LEAF_UV0 = 0.2;
const LEAF_UV1 = 0.985;

const SPECIES: SpeciesSpec[] = [
  {
    // Maple: rounded, slightly irregular crown on a medium trunk.
    bark: 0x6a4e3a,
    barkDark: 0x3d2c22,
    leaf: 0x5a9a38,
    leafDark: 0x3a6e28,
    leafLight: 0x86c04a,
    trunkHeight: 4.35,
    trunkTop: 0.18,
    trunkBot: 0.34,
    crownY: 8.15,
    crownRx: 4.35,
    crownRy: 3.55,
    crownRz: 4.15,
    cardW: 2.35,
    cardH: 2.12,
    highCards: 56,
    lowCards: 13,
    vase: 0,
    lean: 0.04,
    branches: [
      { x: 0.0, y: 3.35, z: 0.0, dx: 0.82, dy: 0.56, dz: 0.14, length: 2.85, r0: 0.11, r1: 0.045 },
      { x: 0.0, y: 3.55, z: 0.0, dx: -0.78, dy: 0.6, dz: 0.24, length: 2.7, r0: 0.105, r1: 0.042 },
      { x: 0.0, y: 3.75, z: 0.0, dx: 0.18, dy: 0.62, dz: -0.76, length: 2.55, r0: 0.098, r1: 0.04 },
      { x: 0.0, y: 3.95, z: 0.0, dx: -0.2, dy: 0.68, dz: 0.72, length: 2.4, r0: 0.092, r1: 0.038 },
      { x: 0.0, y: 4.15, z: 0.0, dx: 0.1, dy: 0.96, dz: 0.08, length: 2.15, r0: 0.084, r1: 0.034 },
      { x: 0.0, y: 4.25, z: 0.0, dx: 0.58, dy: 0.78, dz: -0.32, length: 1.95, r0: 0.07, r1: 0.03 },
    ],
  },
  {
    // Oak: broad spreading crown and a thicker trunk.
    bark: 0x53402e,
    barkDark: 0x2f241a,
    leaf: 0x4a7c30,
    leafDark: 0x345c24,
    leafLight: 0x6ea040,
    trunkHeight: 3.85,
    trunkTop: 0.26,
    trunkBot: 0.48,
    crownY: 7.55,
    crownRx: 5.55,
    crownRy: 3.15,
    crownRz: 5.25,
    cardW: 2.55,
    cardH: 2.2,
    highCards: 58,
    lowCards: 14,
    vase: 0.08,
    lean: 0.03,
    branches: [
      { x: 0.0, y: 2.85, z: 0.0, dx: 0.92, dy: 0.36, dz: 0.16, length: 3.35, r0: 0.145, r1: 0.055 },
      { x: 0.0, y: 2.98, z: 0.0, dx: -0.9, dy: 0.38, dz: 0.2, length: 3.25, r0: 0.14, r1: 0.052 },
      { x: 0.0, y: 3.15, z: 0.0, dx: 0.22, dy: 0.34, dz: -0.9, length: 3.15, r0: 0.132, r1: 0.05 },
      { x: 0.0, y: 3.28, z: 0.0, dx: -0.18, dy: 0.42, dz: 0.88, length: 3.0, r0: 0.125, r1: 0.048 },
      { x: 0.0, y: 3.48, z: 0.0, dx: 0.66, dy: 0.68, dz: -0.4, length: 2.55, r0: 0.108, r1: 0.044 },
      { x: 0.0, y: 3.62, z: 0.0, dx: -0.1, dy: 0.94, dz: 0.12, length: 2.25, r0: 0.098, r1: 0.04 },
      { x: 0.0, y: 3.72, z: 0.0, dx: -0.58, dy: 0.72, dz: -0.28, length: 2.15, r0: 0.09, r1: 0.036 },
    ],
  },
  {
    // Linden: upright oval crown, common downtown street tree.
    bark: 0x645444,
    barkDark: 0x3c3228,
    leaf: 0x64a83c,
    leafDark: 0x457c2c,
    leafLight: 0x8ec850,
    trunkHeight: 5.05,
    trunkTop: 0.16,
    trunkBot: 0.28,
    crownY: 9.05,
    crownRx: 3.05,
    crownRy: 4.35,
    crownRz: 2.95,
    cardW: 2.1,
    cardH: 2.32,
    highCards: 52,
    lowCards: 12,
    vase: 0,
    lean: 0.02,
    branches: [
      { x: 0.0, y: 3.95, z: 0.0, dx: 0.46, dy: 0.88, dz: 0.12, length: 2.65, r0: 0.088, r1: 0.036 },
      { x: 0.0, y: 4.15, z: 0.0, dx: -0.44, dy: 0.9, dz: 0.16, length: 2.55, r0: 0.084, r1: 0.034 },
      { x: 0.0, y: 4.35, z: 0.0, dx: 0.12, dy: 0.9, dz: -0.44, length: 2.45, r0: 0.08, r1: 0.032 },
      { x: 0.0, y: 4.52, z: 0.0, dx: -0.14, dy: 0.9, dz: 0.42, length: 2.35, r0: 0.076, r1: 0.03 },
      { x: 0.0, y: 4.72, z: 0.0, dx: 0.05, dy: 0.98, dz: 0.04, length: 2.2, r0: 0.07, r1: 0.028 },
      { x: 0.0, y: 4.85, z: 0.0, dx: 0.38, dy: 0.9, dz: 0.22, length: 1.95, r0: 0.062, r1: 0.026 },
    ],
  },
  {
    // Honey locust: open vase crown with airier yellow-green foliage.
    bark: 0x5a4838,
    barkDark: 0x342a22,
    leaf: 0x7aaa3c,
    leafDark: 0x5a842c,
    leafLight: 0xa4c852,
    trunkHeight: 4.65,
    trunkTop: 0.15,
    trunkBot: 0.27,
    crownY: 8.35,
    crownRx: 4.55,
    crownRy: 3.35,
    crownRz: 4.35,
    cardW: 1.92,
    cardH: 1.72,
    highCards: 50,
    lowCards: 12,
    vase: 0.7,
    lean: 0.05,
    branches: [
      { x: 0.0, y: 3.55, z: 0.0, dx: 0.74, dy: 0.66, dz: 0.18, length: 3.05, r0: 0.082, r1: 0.032 },
      { x: 0.0, y: 3.72, z: 0.0, dx: -0.72, dy: 0.68, dz: 0.2, length: 2.95, r0: 0.078, r1: 0.03 },
      { x: 0.0, y: 3.88, z: 0.0, dx: 0.2, dy: 0.64, dz: -0.74, length: 2.85, r0: 0.074, r1: 0.029 },
      { x: 0.0, y: 4.02, z: 0.0, dx: -0.16, dy: 0.7, dz: 0.7, length: 2.75, r0: 0.07, r1: 0.028 },
      { x: 0.0, y: 4.22, z: 0.0, dx: 0.54, dy: 0.82, dz: -0.3, length: 2.45, r0: 0.064, r1: 0.026 },
      { x: 0.0, y: 4.38, z: 0.0, dx: -0.08, dy: 0.98, dz: 0.1, length: 2.15, r0: 0.058, r1: 0.024 },
    ],
  },
];

let leafTexture: THREE.DataTexture | null = null;
let impostorTexture: THREE.DataTexture | null = null;

function speciesIndex(species: number): number {
  return ((species % 4) + 4) % 4;
}

function hash3(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
  return n - Math.floor(n);
}

function paintBark(geometry: THREE.BufferGeometry, light: THREE.Color, dark: THREE.Color, seed: number): void {
  const pos = geometry.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const mixed = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = hash3(pos.getX(i), pos.getY(i), pos.getZ(i), seed);
    mixed.copy(dark).lerp(light, 0.32 + t * 0.68);
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function setBarkUvs(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute("position");
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = BARK_U;
    uvs[i * 2 + 1] = BARK_V;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
}

function remapLeafUvs(geometry: THREE.BufferGeometry): void {
  const uv = geometry.getAttribute("uv");
  if (!uv) return;
  const span = LEAF_UV1 - LEAF_UV0;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, LEAF_UV0 + uv.getX(i) * span, LEAF_UV0 + uv.getY(i) * span);
  }
  uv.needsUpdate = true;
}

function paintLeafCard(
  geometry: THREE.BufferGeometry,
  leaf: THREE.Color,
  leafDark: THREE.Color,
  leafLight: THREE.Color,
  seed: number,
): void {
  const pos = geometry.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const mixed = new THREE.Color();
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(0.001, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y - minY) / span;
    const jitter = hash3(pos.getX(i), y, pos.getZ(i), seed);
    mixed.copy(leafDark).lerp(leaf, 0.38 + t * 0.42);
    mixed.lerp(leafLight, t * 0.32 + jitter * 0.18);
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    const col = part.getAttribute("color");
    const uv = part.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (nor) normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      else normals.push(0, 1, 0);
      if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
      else colors.push(1, 1, 1);
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(BARK_U, BARK_V);
    }
    const index = part.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + offset);
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(offset + i);
    }
    offset += pos.count;
    part.dispose();
  }
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  merged.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

function trunkGeometry(spec: SpeciesSpec, segs: number, openEnded: boolean, seed: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(spec.trunkTop, spec.trunkBot, spec.trunkHeight, segs, 2, openEnded);
  geometry.translate(0, spec.trunkHeight * 0.5, 0);
  geometry.rotateZ(spec.lean);
  paintBark(geometry, new THREE.Color(spec.bark), new THREE.Color(spec.barkDark), seed);
  setBarkUvs(geometry);
  return geometry;
}

function branchGeometry(
  branch: BranchSpec,
  segs: number,
  bark: THREE.Color,
  barkDark: THREE.Color,
  seed: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3(branch.dx, branch.dy, branch.dz);
  if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
  dir.normalize();
  const geometry = new THREE.CylinderGeometry(branch.r1, branch.r0, branch.length, segs, 1, true);
  const align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  geometry.applyQuaternion(align);
  geometry.translate(
    branch.x + dir.x * branch.length * 0.5,
    branch.y + dir.y * branch.length * 0.5,
    branch.z + dir.z * branch.length * 0.5,
  );
  paintBark(geometry, bark, barkDark, seed);
  setBarkUvs(geometry);
  return geometry;
}

function makeLeafCard(
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  yaw: number,
  tilt: number,
  leaf: THREE.Color,
  leafDark: THREE.Color,
  leafLight: THREE.Color,
  seed: number,
): THREE.BufferGeometry[] {
  const cards: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 2; i++) {
    const geometry = new THREE.PlaneGeometry(width, height);
    geometry.rotateY(yaw + i * Math.PI * 0.5);
    geometry.rotateX(tilt * (i === 0 ? 1 : -0.62));
    geometry.translate(x, y, z);
    remapLeafUvs(geometry);
    paintLeafCard(geometry, leaf, leafDark, leafLight, seed + i * 7);
    cards.push(geometry);
  }
  return cards;
}

function insideCrown(spec: SpeciesSpec, x: number, y: number, z: number): boolean {
  const warp = 0.12 * Math.sin(x * 1.7 + z * 1.3) + 0.08 * Math.cos(y * 1.1 - x * 0.8);
  const nx = x / (spec.crownRx * (1 + warp));
  const ny = (y - spec.crownY) / spec.crownRy;
  const nz = z / (spec.crownRz * (1 - warp * 0.6));
  const radial = Math.hypot(nx, nz);
  if (spec.vase > 0.01) {
    const lift = THREE.MathUtils.clamp((y - (spec.crownY - spec.crownRy)) / (spec.crownRy * 2), 0, 1);
    const outer = 0.4 + lift * 0.74;
    const inner = spec.vase * (0.52 - lift * 0.3);
    if (radial > outer) return false;
    if (radial < inner && lift < 0.7) return false;
    if (ny < -1.08 || ny > 1.08) return false;
    return true;
  }
  return nx * nx + ny * ny * 0.92 + nz * nz <= 1.05;
}

function addCard(
  parts: THREE.BufferGeometry[],
  spec: SpeciesSpec,
  x: number,
  y: number,
  z: number,
  leaf: THREE.Color,
  leafDark: THREE.Color,
  leafLight: THREE.Color,
  seed: number,
  sizeScale: number,
): void {
  const jitter = hash3(x, y, z, seed + 9);
  const width = spec.cardW * sizeScale * (0.76 + jitter * 0.46);
  const height = spec.cardH * sizeScale * (0.78 + hash3(z, x, y, seed + 11) * 0.42);
  const yaw = hash3(x, z, y, seed + 13) * Math.PI;
  const tilt = (hash3(y, x, z, seed + 15) - 0.5) * 0.62;
  parts.push(...makeLeafCard(x, y, z, width, height, yaw, tilt, leaf, leafDark, leafLight, seed));
}

function placeLeafCards(
  spec: SpeciesSpec,
  count: number,
  leaf: THREE.Color,
  leafDark: THREE.Color,
  leafLight: THREE.Color,
  seed: number,
  sizeScale: number,
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const lobes = 6;
  for (let i = 0; i < lobes && parts.length / 2 < count; i++) {
    const ang = (i / lobes) * Math.PI * 2 + hash3(i, 0.4, 1.2, seed) * 0.7;
    const reach = 0.42 + hash3(i, 1.8, 0.3, seed + 2) * 0.38;
    const x = Math.cos(ang) * spec.crownRx * reach;
    const z = Math.sin(ang) * spec.crownRz * reach;
    const y = spec.crownY + (hash3(i, 2.2, 0.9, seed + 4) - 0.35) * spec.crownRy * 0.7;
    if (y < spec.trunkHeight * 0.78) continue;
    addCard(parts, spec, x, y, z, leaf, leafDark, leafLight, seed + i * 5, sizeScale * 1.08);
  }
  spec.branches.forEach((branch, i) => {
    if (parts.length / 2 >= count) return;
    const dir = new THREE.Vector3(branch.dx, branch.dy, branch.dz).normalize();
    const x = branch.x + dir.x * branch.length * 0.92;
    const y = branch.y + dir.y * branch.length * 0.92;
    const z = branch.z + dir.z * branch.length * 0.92;
    addCard(parts, spec, x, y, z, leaf, leafDark, leafLight, seed + 40 + i, sizeScale);
  });
  let placed = parts.length / 2;
  let attempt = 0;
  while (placed < count && attempt < count * 22) {
    const hx = hash3(attempt, 1.7, 0.3, seed) * 2 - 1;
    const hy = hash3(attempt, 2.9, 1.1, seed + 3) * 2 - 1;
    const hz = hash3(attempt, 0.4, 2.2, seed + 5) * 2 - 1;
    attempt += 1;
    const x = hx * spec.crownRx * 0.96;
    const y = spec.crownY + hy * spec.crownRy * 0.96;
    const z = hz * spec.crownRz * 0.96;
    if (y < spec.trunkHeight * 0.74) continue;
    if (!insideCrown(spec, x, y, z)) continue;
    addCard(parts, spec, x, y, z, leaf, leafDark, leafLight, seed + placed * 3, sizeScale);
    placed += 1;
  }
  return parts;
}

function secondaryBranches(spec: SpeciesSpec, seed: number): BranchSpec[] {
  const extras: BranchSpec[] = [];
  spec.branches.slice(0, 4).forEach((branch, i) => {
    const dir = new THREE.Vector3(branch.dx, branch.dy, branch.dz).normalize();
    const along = 0.55 + hash3(i, 0.6, 1.4, seed) * 0.2;
    extras.push({
      x: branch.x + dir.x * branch.length * along,
      y: branch.y + dir.y * branch.length * along,
      z: branch.z + dir.z * branch.length * along,
      dx: dir.x * 0.35 + (hash3(i, 1.1, 0.2, seed + 3) - 0.5) * 0.8,
      dy: 0.45 + hash3(i, 0.3, 2.1, seed + 5) * 0.4,
      dz: dir.z * 0.35 + (hash3(i, 2.4, 0.7, seed + 7) - 0.5) * 0.8,
      length: 1.05 + hash3(i, 1.7, 1.9, seed + 9) * 0.55,
      r0: branch.r1 * 0.85,
      r1: branch.r1 * 0.38,
    });
  });
  return extras;
}

function buildTree(spec: SpeciesSpec, detail: Detail, seed: number): THREE.BufferGeometry {
  const high = detail === "high";
  const parts: THREE.BufferGeometry[] = [];
  const bark = new THREE.Color(spec.bark);
  const barkDark = new THREE.Color(spec.barkDark);
  const leaf = new THREE.Color(spec.leaf);
  const leafDark = new THREE.Color(spec.leafDark);
  const leafLight = new THREE.Color(spec.leafLight);

  if (high) {
    parts.push(trunkGeometry(spec, 7, false, seed));
    spec.branches.forEach((branch, i) => {
      parts.push(branchGeometry(branch, 4, bark, barkDark, seed + 11 + i));
    });
    secondaryBranches(spec, seed + 19).forEach((branch, i) => {
      parts.push(branchGeometry(branch, 3, bark, barkDark, seed + 27 + i));
    });
    parts.push(...placeLeafCards(spec, spec.highCards, leaf, leafDark, leafLight, seed + 21, 1));
  } else {
    parts.push(trunkGeometry(spec, 5, true, seed));
    spec.branches.slice(0, 3).forEach((branch, i) => {
      parts.push(branchGeometry(branch, 3, bark, barkDark, seed + 31 + i));
    });
    parts.push(...placeLeafCards(spec, spec.lowCards, leaf, leafDark, leafLight, seed + 41, 1.34));
  }
  return merge(parts);
}

function writeTexel(data: Uint8Array, size: number, x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  const prevA = data[i + 3] ?? 0;
  if (a < prevA) return;
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = a;
}

function fillEllipse(
  data: Uint8Array,
  size: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  r: number,
  g: number,
  b: number,
  aMax = 255,
): void {
  const minX = Math.max(0, Math.floor(cx - rx - 1));
  const maxX = Math.min(size - 1, Math.ceil(cx + rx + 1));
  const minY = Math.max(0, Math.floor(cy - ry - 1));
  const maxY = Math.min(size - 1, Math.ceil(cy + ry + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      const edge = d > 0.78 ? Math.round(aMax * (1 - (d - 0.78) / 0.22)) : aMax;
      writeTexel(data, size, x, y, r, g, b, edge);
    }
  }
}

function fillLeaf(
  data: Uint8Array,
  size: number,
  cx: number,
  cy: number,
  length: number,
  width: number,
  angle: number,
  r: number,
  g: number,
  b: number,
): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const reach = Math.ceil(length + width + 1);
  const minX = Math.max(0, Math.floor(cx - reach));
  const maxX = Math.min(size - 1, Math.ceil(cx + reach));
  const minY = Math.max(0, Math.floor(cy - reach));
  const maxY = Math.min(size - 1, Math.ceil(cy + reach));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const lx = dx * ca + dy * sa;
      const ly = -dx * sa + dy * ca;
      const nx = lx / length;
      const ny = ly / width;
      const d = nx * nx + ny * ny * (1.15 + nx * 0.35);
      if (d > 1) continue;
      const edge = d > 0.72 ? Math.round(255 * (1 - (d - 0.72) / 0.28)) : 255;
      writeTexel(data, size, x, y, r, g, b, edge);
    }
  }
}

function finishTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  return texture;
}

function makeLeafClusterTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < 36; y++) {
    for (let x = 0; x < 36; x++) {
      writeTexel(data, size, x, y, 255, 255, 255, 255);
    }
  }
  const greens: Array<[number, number, number]> = [
    [168, 206, 92],
    [150, 192, 82],
    [184, 216, 104],
    [140, 184, 76],
    [176, 210, 98],
    [158, 198, 88],
  ];
  fillEllipse(data, size, 148, 150, 78, 72, 118, 168, 72, 240);
  fillEllipse(data, size, 118, 168, 52, 46, 108, 158, 66, 235);
  fillEllipse(data, size, 176, 132, 48, 44, 128, 176, 78, 235);
  fillEllipse(data, size, 154, 188, 44, 38, 112, 162, 68, 228);
  for (let i = 0; i < 210; i++) {
    const u = hash3(i, 0.2, 1.4, 41);
    const v = hash3(i, 1.8, 0.6, 43);
    const cx = 58 + u * 176;
    const cy = 58 + v * 176;
    const length = 9 + hash3(i, 2.2, 0.9, 47) * 13;
    const width = 4.1 + hash3(i, 0.7, 2.5, 53) * 4.6;
    const angle = hash3(i, 3.1, 1.2, 59) * Math.PI;
    const tone = greens[i % greens.length] ?? greens[0];
    if (!tone) continue;
    fillLeaf(data, size, cx, cy, length, width, angle, tone[0], tone[1], tone[2]);
  }
  for (let i = 0; i < 36; i++) {
    const cx = 72 + hash3(i, 4.4, 0.8, 61) * 148;
    const cy = 70 + hash3(i, 1.3, 3.6, 67) * 150;
    fillEllipse(data, size, cx, cy, 7 + (i % 4), 5 + (i % 3), 154, 196, 86, 225);
  }
  return finishTexture(data, size);
}

function makeImpostorTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 16; y <= 108; y++) {
    const t = (y - 16) / 92;
    const half = t < 0.18 ? 7 : t < 0.55 ? 5 : 4;
    const sway = Math.round(Math.sin(y * 0.11) * 2.1);
    for (let x = 128 - half + sway; x <= 128 + half + sway; x++) {
      const shade = 86 + ((x + y) % 5) * 6;
      writeTexel(data, size, x, y, shade, shade - 20, shade - 40, 255);
    }
  }
  const branches: Array<[number, number, number, number]> = [
    [128, 96, 78, 142],
    [128, 100, 182, 146],
    [128, 108, 92, 162],
    [126, 112, 168, 168],
    [128, 120, 128, 176],
    [128, 104, 108, 154],
    [128, 106, 150, 158],
  ];
  for (const [x0, y0, x1, y1] of branches) {
    const steps = 42;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = Math.round(x0 + (x1 - x0) * t);
      const y = Math.round(y0 + (y1 - y0) * t);
      writeTexel(data, size, x, y, 92, 68, 46, 255);
      writeTexel(data, size, x + 1, y, 78, 56, 38, 255);
    }
  }
  const clumps: Array<[number, number, number, number, number, number, number]> = [
    [128, 176, 46, 36, 92, 148, 58],
    [88, 164, 32, 28, 78, 132, 50],
    [170, 168, 32, 28, 86, 140, 54],
    [112, 204, 30, 26, 112, 164, 68],
    [150, 200, 28, 24, 104, 158, 64],
    [74, 184, 24, 22, 74, 126, 48],
    [186, 188, 24, 22, 82, 136, 52],
    [100, 148, 22, 20, 72, 122, 46],
    [158, 150, 22, 20, 90, 142, 56],
    [128, 222, 24, 20, 120, 170, 74],
    [92, 214, 20, 18, 100, 154, 62],
    [166, 216, 20, 18, 102, 156, 64],
    [62, 160, 16, 16, 68, 118, 44],
    [196, 164, 16, 16, 76, 128, 48],
    [118, 138, 18, 16, 84, 136, 54],
    [140, 188, 26, 22, 98, 152, 60],
  ];
  for (const [cx, cy, rx, ry, r, g, b] of clumps) {
    fillEllipse(data, size, cx, cy, rx, ry, r, g, b);
  }
  for (let i = 0; i < 90; i++) {
    const cx = 64 + hash3(i, 0.5, 1.7, 71) * 128;
    const cy = 132 + hash3(i, 2.1, 0.4, 73) * 100;
    const length = 6 + hash3(i, 1.1, 2.8, 79) * 7;
    const width = 3 + hash3(i, 3.3, 0.9, 83) * 3.1;
    const angle = hash3(i, 0.8, 3.2, 89) * Math.PI;
    fillLeaf(data, size, cx, cy, length, width, angle, 96 + (i % 5) * 6, 146 + (i % 4) * 5, 56);
  }
  return finishTexture(data, size);
}

function getLeafTexture(): THREE.DataTexture {
  if (!leafTexture) leafTexture = makeLeafClusterTexture();
  return leafTexture;
}

function getImpostorTexture(): THREE.DataTexture {
  if (!impostorTexture) impostorTexture = makeImpostorTexture();
  return impostorTexture;
}

function paintImpostor(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const bark = new THREE.Color(0x5a4634);
  const leaf = new THREE.Color(0x5c9438);
  const mixed = new THREE.Color();
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(0.001, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - minY) / span;
    mixed.copy(bark).lerp(leaf, Math.min(1, Math.max(0, (t - 0.2) / 0.26)));
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

export const TREE_MIN_HEIGHT_M = 8;
export const TREE_MAX_HEIGHT_M = 14;

const treeHeightCache = new Map<string, number>();

export function treeMeshHeight(species: number, detail: Detail): number {
  const key = `${speciesIndex(species)}:${detail}`;
  const cached = treeHeightCache.get(key);
  if (cached !== undefined) return cached;
  const geometry = broadleafTreeGeometry(species, detail);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const height = box ? box.max.y - box.min.y : TREE_MIN_HEIGHT_M;
  treeHeightCache.set(key, height);
  return height;
}

export function treeScaleLimits(species: number): { min: number; max: number } {
  const high = treeMeshHeight(species, "high");
  const low = treeMeshHeight(species, "low");
  const tall = Math.max(high, low);
  const short = Math.min(high, low);
  return {
    min: TREE_MIN_HEIGHT_M / Math.max(0.001, short),
    max: TREE_MAX_HEIGHT_M / Math.max(0.001, tall),
  };
}

export function broadleafTreeGeometry(species: number, detail: Detail): THREE.BufferGeometry {
  const index = speciesIndex(species);
  const spec = SPECIES[index];
  if (!spec) {
    const fallback = SPECIES[0];
    if (!fallback) throw new Error("Tree species table is empty");
    return buildTree(fallback, detail, 17);
  }
  return buildTree(spec, detail, 17 + index * 29);
}

export function treeImpostorGeometry(): THREE.BufferGeometry {
  const width = 9.2;
  const height = 13.4;
  const front = new THREE.PlaneGeometry(width, height);
  front.translate(0, height * 0.5, 0);
  paintImpostor(front);
  const side = new THREE.PlaneGeometry(width * 0.92, height);
  side.rotateY(Math.PI * 0.5);
  side.translate(0, height * 0.5, 0);
  paintImpostor(side);
  return merge([front, side]);
}

export function foliageMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: getLeafTexture(),
    alphaTest: 0.38,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0,
  });
}

export function impostorMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: getImpostorTexture(),
    alphaTest: 0.38,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.9,
    metalness: 0,
    depthWrite: true,
  });
}

export interface ScannedPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  triangles: number;
}

export interface ScannedVegetation {
  island: ScannedPart;
  islandLod: ScannedPart;
  jacaranda: ScannedPart;
  shrub: ScannedPart;
}

const ASSET_ROOT = "/fx/dressing";
const ISLAND_HEIGHT = 9.6;
const JACARANDA_HEIGHT = 18.6;
const SHRUB_HEIGHT = 1.35;

function canLoadAssets(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  const count = index ? index.count : position ? position.count : 0;
  return count / 3;
}

function convertLeafMaterial(material: THREE.Material): THREE.Material {
  const source = material as THREE.MeshStandardMaterial;
  const cloned = source.clone();
  const leafy = /leaf|leaves|shrub/i.test(cloned.name) || cloned.transparent || cloned.alphaTest > 0;
  if (leafy) {
    cloned.transparent = false;
    cloned.alphaTest = Math.max(cloned.alphaTest, 0.4);
    cloned.depthWrite = true;
    cloned.side = THREE.DoubleSide;
  }
  cloned.vertexColors = false;
  cloned.needsUpdate = true;
  return cloned;
}

function bakePart(
  root: THREE.Object3D,
  targetHeight: number,
  recenter: boolean,
): ScannedPart | null {
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) meshes.push(mesh);
  });
  if (meshes.length === 0) return null;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const materials: THREE.Material[] = [];
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];
  const normalMatrix = new THREE.Matrix3();
  const vertex = new THREE.Vector3();
  const normal = new THREE.Vector3();

  for (const mesh of meshes) {
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    const pos = geometry.getAttribute("position");
    const nor = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    if (!pos) continue;
    normalMatrix.getNormalMatrix(mesh.matrixWorld);
    const start = indices.length;
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      vertex.fromBufferAttribute(pos, i);
      positions.push(vertex.x, vertex.y, vertex.z);
      if (nor) {
        normal.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
        normals.push(normal.x, normal.y, normal.z);
      } else {
        normals.push(0, 1, 0);
      }
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(0, 0);
      indices.push(base + i);
    }
    const sourceMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const materialIndex = materials.length;
    for (const material of sourceMats) materials.push(convertLeafMaterial(material));
    groups.push({ start, count: pos.count, materialIndex });
    geometry.dispose();
  }

  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);

  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return null;
  const height = Math.max(0.001, box.max.y - box.min.y);
  const scale = targetHeight / height;
  const cx = recenter ? (box.min.x + box.max.x) * 0.5 : 0;
  const cz = recenter ? (box.min.z + box.max.z) * 0.5 : 0;
  geometry.translate(-cx, -box.min.y, -cz);
  geometry.scale(scale, scale, scale);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    material: materials.length === 1 ? materials[0]! : materials,
    triangles: triangleCount(geometry),
  };
}

async function loadPart(url: string, targetHeight: number, recenter: boolean): Promise<ScannedPart | null> {
  try {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    return bakePart(gltf.scene, targetHeight, recenter);
  } catch {
    return null;
  }
}

function cloneMaterial(material: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  if (Array.isArray(material)) return material.map((item) => item.clone());
  return material.clone();
}

function clonePart(part: ScannedPart): ScannedPart {
  return {
    geometry: part.geometry.clone(),
    material: cloneMaterial(part.material),
    triangles: part.triangles,
  };
}

function cloneVegetation(assets: ScannedVegetation): ScannedVegetation {
  return {
    island: clonePart(assets.island),
    islandLod: clonePart(assets.islandLod),
    jacaranda: clonePart(assets.jacaranda),
    shrub: clonePart(assets.shrub),
  };
}

let vegetationCache: Promise<ScannedVegetation | null> | null = null;

async function loadVegetationOnce(): Promise<ScannedVegetation | null> {
  const [island, islandLod, jacaranda, shrub] = await Promise.all([
    loadPart(`${ASSET_ROOT}/island_tree_02.glb`, ISLAND_HEIGHT, false),
    loadPart(`${ASSET_ROOT}/island_tree_02_lod.glb`, ISLAND_HEIGHT, false),
    loadPart(`${ASSET_ROOT}/jacaranda_tree_close.glb`, JACARANDA_HEIGHT, false),
    loadPart(`${ASSET_ROOT}/shrub_03.glb`, SHRUB_HEIGHT, true),
  ]);
  if (!island || !islandLod || !jacaranda || !shrub) return null;
  return { island, islandLod, jacaranda, shrub };
}

export async function loadScannedVegetation(): Promise<ScannedVegetation | null> {
  if (!canLoadAssets()) return null;
  if (!vegetationCache) {
    vegetationCache = loadVegetationOnce().then((assets) => {
      if (!assets) vegetationCache = null;
      return assets;
    });
  }
  const assets = await vegetationCache;
  return assets ? cloneVegetation(assets) : null;
}

let grassCache: Promise<{
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
} | null> | null = null;

export function loadGrassTextures(): Promise<{
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
} | null> {
  if (!canLoadAssets()) return Promise.resolve(null);
  if (grassCache) return grassCache;
  const loader = new THREE.TextureLoader();
  const load = (name: string, colorSpace?: THREE.ColorSpace): Promise<THREE.Texture> =>
    new Promise((resolve, reject) => {
      loader.load(
        `${ASSET_ROOT}/${name}`,
        (texture) => {
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
          texture.anisotropy = 4;
          if (colorSpace) texture.colorSpace = colorSpace;
          resolve(texture);
        },
        undefined,
        reject,
      );
    });
  grassCache = Promise.all([
    load("grass_color.jpg", THREE.SRGBColorSpace),
    load("grass_normal.jpg"),
    load("grass_rough.jpg"),
  ])
    .then(([map, normalMap, roughnessMap]) => ({ map, normalMap, roughnessMap }))
    .catch(() => {
      grassCache = null;
      return null;
    });
  return grassCache;
}

let atlas: THREE.DataTexture | undefined;
export function treeAtlas(): THREE.DataTexture {
  return atlas ??= bakeTrees(SPECIES.map((_, i) => broadleafTreeGeometry(i, "high")), getLeafTexture());
}

export function treeCard(species: number): THREE.PlaneGeometry {
  const card = new THREE.PlaneGeometry(span, span).translate(0, span / 2 - 1, 0);
  const uv = card.getAttribute("uv");
  // Use a diffuse crown normal independent of the billboard's azimuth.
  const normal = card.getAttribute("normal");
  for (let i = 0; i < uv.count; i++) {
    uv.setX(i, (uv.getX(i) + species) / SPECIES.length);
    normal.setXYZ(i, 0, 1, 0);
  }
  return card;
}

export function treeCardMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: treeAtlas(), alphaTest: 0.25, roughness: 0.9 });
  const patch = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + "-tree-atlas";
  material.onBeforeCompile = (shader, renderer) => {
    patch(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      diffuseColor.rgb /= max(diffuseColor.a, 0.001);
    `);
  };
  return material;
}
