import { bevelBox } from "../materials/bevel";
import * as THREE from "three";
import { HERO_SPECS, SKYLINE, heroWorld, type HeroSpec } from "./data";
import { mergeMeshesByMaterial, tag } from "./geom";
import { addCnTower, addRogers } from "./heroes/cnRogers";
import { addFinancialTower } from "./heroes/financial";
import { addResidentialHero } from "./heroes/residential";
import type { SkylineQuality } from "./types";

export interface LandmarkBuild {
  group: THREE.Group;
  heights: Record<string, number>;
  /** Window facades owned by this build. Plain materials are shared and stay cached. */
  materials: THREE.MeshStandardMaterial[];
}

type Vec3 = [number, number, number];

function mat(color: number, roughness: number, metalness = 0.08): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function addMesh(group: THREE.Group, mesh: THREE.Mesh, surface: string): THREE.Mesh {
  tag(mesh, surface, "landmark");
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function boxMesh(
  group: THREE.Group,
  material: THREE.Material,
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

function gableRoofGeometry(length: number, depth: number, rise: number): THREE.BufferGeometry {
  const hx = length * 0.5;
  const hz = depth * 0.5;
  const positions = [
    -hx, 0, -hz, hx, 0, -hz, hx, rise, 0, -hx, rise, 0,
    -hx, 0, hz, hx, 0, hz, hx, rise, 0, -hx, rise, 0,
    -hx, 0, -hz, -hx, 0, hz, -hx, rise, 0,
    hx, 0, -hz, hx, 0, hz, hx, rise, 0,
  ];
  const indices = [
    0, 1, 2, 0, 2, 3,
    4, 7, 6, 4, 6, 5,
    8, 9, 10,
    11, 13, 12,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function addGableRoof(
  group: THREE.Group,
  material: THREE.Material,
  length: number,
  depth: number,
  rise: number,
  x: number,
  y: number,
  z: number,
  yaw = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(gableRoofGeometry(length, depth, rise), material);
  mesh.position.set(x, y, z);
  mesh.rotation.y = yaw;
  return addMesh(group, mesh, "stone");
}

function addPyramidRoof(
  group: THREE.Group,
  material: THREE.Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 4), material);
  mesh.position.set(x, y + height * 0.5, z);
  mesh.rotation.y = Math.PI / 4;
  return addMesh(group, mesh, "stone");
}

function shardGeometry(points: Vec3[], faces: Array<[number, number, number]>): THREE.BufferGeometry {
  const centroid: Vec3 = [0, 0, 0];
  for (const point of points) {
    centroid[0] += point[0];
    centroid[1] += point[1];
    centroid[2] += point[2];
  }
  const inv = 1 / Math.max(1, points.length);
  centroid[0] *= inv;
  centroid[1] *= inv;
  centroid[2] *= inv;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const face of faces) {
    const a = points[face[0]]!;
    const b = points[face[1]]!;
    const c = points[face[2]]!;
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const mx = (a[0] + b[0] + c[0]) / 3 - centroid[0];
    const my = (a[1] + b[1] + c[1]) / 3 - centroid[1];
    const mz = (a[2] + b[2] + c[2]) / 3 - centroid[2];
    const outward = nx * mx + ny * my + nz * mz >= 0;
    const base = positions.length / 3;
    const ordered = outward ? [a, b, c] : [a, c, b];
    for (const point of ordered) positions.push(point[0], point[1], point[2]);
    indices.push(base, base + 1, base + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function tetraShard(tip: Vec3, a: Vec3, b: Vec3, c: Vec3): THREE.BufferGeometry {
  return shardGeometry([tip, a, b, c], [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 1],
    [1, 3, 2],
  ]);
}

function wedgeShard(points: Vec3[]): THREE.BufferGeometry {
  return shardGeometry(points, [
    [0, 1, 2],
    [0, 2, 3],
    [4, 6, 5],
    [4, 7, 6],
    [0, 4, 5],
    [0, 5, 1],
    [1, 5, 6],
    [1, 6, 2],
    [2, 6, 7],
    [2, 7, 3],
    [3, 7, 4],
    [3, 4, 0],
  ]);
}

function triPlane(a: Vec3, b: Vec3, c: Vec3, thickness: number): THREE.BufferGeometry {
  const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const len = Math.hypot(nx, ny, nz) || 1;
  const ox = (nx / len) * thickness * 0.5;
  const oy = (ny / len) * thickness * 0.5;
  const oz = (nz / len) * thickness * 0.5;
  const front: Vec3[] = [
    [a[0] + ox, a[1] + oy, a[2] + oz],
    [b[0] + ox, b[1] + oy, b[2] + oz],
    [c[0] + ox, c[1] + oy, c[2] + oz],
  ];
  const back: Vec3[] = [
    [a[0] - ox, a[1] - oy, a[2] - oz],
    [b[0] - ox, b[1] - oy, b[2] - oz],
    [c[0] - ox, c[1] - oy, c[2] - oz],
  ];
  return shardGeometry([...front, ...back], [
    [0, 1, 2],
    [3, 5, 4],
    [0, 3, 4],
    [0, 4, 1],
    [1, 4, 5],
    [1, 5, 2],
    [2, 5, 3],
    [2, 3, 0],
  ]);
}

function addCampus(group: THREE.Group): void {
  const stone = mat(0xb09a82, 0.78, 0.04);
  const trim = mat(0xc8b79f, 0.66, 0.05);
  const roof = mat(0x353c38, 0.82, 0.06);
  const dome = mat(0x4a7054, 0.46, 0.24);
  const hallX = -1223;
  const hallZ = 1741;
  const hall = new THREE.Mesh(new THREE.CylinderGeometry(28, 29, 18, 20), stone);
  hall.position.set(hallX, 9, hallZ);
  addMesh(group, hall, "stone");
  const porch = new THREE.Mesh(new THREE.CylinderGeometry(31.5, 31.5, 1.3, 20), trim);
  porch.position.set(hallX, 18.2, hallZ);
  addMesh(group, porch, "stone");
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.78, 10, 6), trim);
    column.position.set(hallX + Math.cos(angle) * 30.2, 5.2, hallZ + Math.sin(angle) * 30.2);
    addMesh(group, column, "stone");
  }
  const hallDome = new THREE.Mesh(new THREE.SphereGeometry(18.6, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), dome);
  hallDome.position.set(hallX, 18.8, hallZ);
  addMesh(group, hallDome, "stone");
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.3, 3.8, 8), trim);
  lantern.position.set(hallX, 30.2, hallZ);
  addMesh(group, lantern, "stone");

  const ucX = -1211;
  const ucZ = 1922;
  boxMesh(group, stone, "stone", 92, 18, 20, ucX, 9, ucZ + 32);
  boxMesh(group, stone, "stone", 20, 18, 74, ucX - 38, 9, ucZ);
  boxMesh(group, stone, "stone", 20, 18, 68, ucX + 36, 9, ucZ - 2);
  boxMesh(group, stone, "stone", 64, 16.5, 18, ucX - 2, 8.25, ucZ - 34);
  addGableRoof(group, roof, 94, 22, 8.2, ucX, 18, ucZ + 32);
  addGableRoof(group, roof, 76, 22, 8, ucX - 38, 18, ucZ, Math.PI / 2);
  addGableRoof(group, roof, 70, 22, 8, ucX + 36, 18, ucZ - 2, Math.PI / 2);
  addGableRoof(group, roof, 66, 20, 7.4, ucX - 2, 16.5, ucZ - 34);
  const towers: Array<[number, number]> = [
    [ucX - 38, ucZ + 32],
    [ucX + 36, ucZ + 30],
    [ucX - 38, ucZ - 32],
    [ucX + 36, ucZ - 30],
  ];
  for (const [tx, tz] of towers) {
    boxMesh(group, stone, "stone", 16, 32, 16, tx, 16, tz);
    addPyramidRoof(group, roof, 11.4, 13.5, tx, 32, tz);
  }
  boxMesh(group, trim, "stone", 9, 12, 3.4, ucX + 36, 6.4, ucZ + 39);
}

function addLegislative(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const stone = mat(0xa8644c, 0.76, 0.04);
  const trim = mat(0xc4a48a, 0.64, 0.05);
  const darkStone = mat(0x7d5646, 0.8, 0.04);
  const roof = mat(0x2f3633, 0.84, 0.07);
  const body = new THREE.Mesh(bevelBox(132, 22, 46, 0.18, 1), stone);
  body.position.set(x, 11, z + 2);
  body.name = "hero-queens-park";
  addMesh(group, body, "stone");
  boxMesh(group, stone, "stone", 40, 20, 64, x - 58, 10, z - 6);
  boxMesh(group, stone, "stone", 40, 20, 64, x + 58, 10, z - 6);
  boxMesh(group, stone, "stone", 38, 24, 24, x, 12, z - 26);
  boxMesh(group, trim, "stone", 34, 15, 9, x, 7.5, z - 40);
  boxMesh(group, darkStone, "stone", 120, 2.4, 1.2, x, 9.2, z - 21.2);
  boxMesh(group, darkStone, "stone", 120, 2.4, 1.2, x, 16.2, z - 21.2);
  for (let i = 0; i < 8; i++) {
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.94, 13.4, 8), trim);
    column.position.set(x - 14 + i * 4, 6.7, z - 44.2);
    addMesh(group, column, "stone");
  }
  const towers: Array<[number, number, number, number]> = [
    [x - 72, z - 32, 15, 34],
    [x + 72, z - 32, 15, 34],
    [x - 72, z + 20, 13.5, 30],
    [x + 72, z + 20, 13.5, 30],
  ];
  for (const [tx, tz, tw, th] of towers) {
    boxMesh(group, stone, "stone", tw, th, tw, tx, th * 0.5, tz);
    addPyramidRoof(group, roof, tw * 0.8, 12.5, tx, th, tz);
  }
  boxMesh(group, stone, "stone", 20, 36, 20, x, 30, z - 20);
  boxMesh(group, trim, "stone", 22, 2.6, 22, x, 48.2, z - 20);
  addPyramidRoof(group, roof, 14.6, 7.8, x, 49.5, z - 20);
  addGableRoof(group, roof, 134, 48, 12.4, x, 22, z + 2);
  addGableRoof(group, roof, 66, 42, 11.2, x - 58, 20, z - 6, Math.PI / 2);
  addGableRoof(group, roof, 66, 42, 11.2, x + 58, 20, z - 6, Math.PI / 2);
  addGableRoof(group, roof, 40, 26, 9.2, x, 24, z - 26);
  addGableRoof(group, roof, 78, 30, 8.8, x, 20.4, z + 24);

  const lawnZ = z - 142;
  const lawn = new THREE.Mesh(new THREE.CircleGeometry(92, 28), mat(0x3d6a36, 0.95, 0));
  lawn.rotation.x = -Math.PI / 2;
  lawn.scale.set(1.12, 0.8, 1);
  lawn.position.set(x + 2, 0.05, lawnZ);
  tag(lawn, "grass", "landmark");
  group.add(lawn);
  const pathMat = mat(0xb3aa9a, 0.9, 0.02);
  boxMesh(group, pathMat, "stone", 7.6, 0.08, 156, x + 2, 0.08, lawnZ);
  boxMesh(group, pathMat, "stone", 168, 0.08, 6.8, x + 2, 0.08, lawnZ);
  boxMesh(group, pathMat, "stone", 5.4, 0.08, 124, x - 42, 0.08, lawnZ + 4);
  boxMesh(group, pathMat, "stone", 5.4, 0.08, 124, x + 46, 0.08, lawnZ + 4);
  addCampus(group);
  return 56;
}

function addRom(group: THREE.Group, spec: HeroSpec): number {
  const { x, z } = heroWorld(spec);
  const historicStone = mat(0xb39a7e, 0.74, 0.04);
  const historicTrim = mat(0xcbb79a, 0.64, 0.05);
  const recess = mat(0x6d5c4c, 0.78, 0.04);
  const historicRoof = mat(0x4a4742, 0.8, 0.06);
  const historic = new THREE.Mesh(bevelBox(52, 22, 86, 0.18, 1), historicStone);
  historic.position.set(x + 30, 11, z + 10);
  historic.name = "hero-rom";
  addMesh(group, historic, "stone");
  boxMesh(group, historicStone, "stone", 90, 19.5, 38, x - 6, 9.75, z + 38);
  boxMesh(group, historicStone, "stone", 32, 17.5, 46, x + 10, 8.75, z + 20);
  boxMesh(group, historicTrim, "stone", 54, 2.2, 88, x + 30, 22.2, z + 10);
  boxMesh(group, historicRoof, "stone", 50, 1.7, 84, x + 30, 23.6, z + 10);
  boxMesh(group, historicRoof, "stone", 88, 1.6, 36, x - 6, 20.8, z + 38);
  for (let i = 0; i < 7; i++) {
    boxMesh(group, recess, "stone", 1.2, 8, 5, x + 56.2, 9.2, z - 24 + i * 11);
    boxMesh(group, recess, "stone", 4.8, 7.2, 1.2, x - 32 + i * 12, 8.6, z + 57.2);
  }

  const aluminum = mat(0xc8d0d6, 0.28, 0.56);
  const aluminumDark = mat(0xaeb8c0, 0.32, 0.5);
  const glass = mat(0x7a93a2, 0.15, 0.4);
  const glassDark = mat(0x5a7180, 0.18, 0.36);
  aluminum.envMapIntensity = 0.95;
  aluminumDark.envMapIntensity = 0.82;
  glass.envMapIntensity = 1.08;
  glassDark.envMapIntensity = 0.92;
  aluminum.side = THREE.DoubleSide;
  aluminumDark.side = THREE.DoubleSide;
  glass.side = THREE.DoubleSide;
  glassDark.side = THREE.DoubleSide;

  const crystal = new THREE.Mesh(
    wedgeShard([
      [-8, 4, -40],
      [-26, 3, -10],
      [10, 3.4, -4],
      [-2, 4.2, 12],
      [-22, 26, -18],
      [-4, 35.6, -26],
      [16, 29, -12],
      [-10, 24, 8],
    ]),
    aluminum,
  );
  crystal.position.set(x - 10, 0, z - 18);
  crystal.rotation.y = 0.34;
  crystal.name = "hero-rom-crystal";
  addMesh(group, crystal, "glass");

  const planes: Array<{ geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial; x: number; y: number; z: number; rx: number; ry: number; rz: number }> = [
    {
      geometry: triPlane([-22, 4, -18], [20, 5, -24], [2, 35.2, -6], 1.15),
      material: glass,
      x: x - 4,
      y: 0.75,
      z: z - 20,
      rx: 0.06,
      ry: -0.38,
      rz: 0.1,
    },
    {
      geometry: triPlane([-18, 3.5, 8], [16, 4.2, -16], [-4, 33.8, -2], 1.05),
      material: aluminumDark,
      x: x - 18,
      y: 0.75,
      z: z - 8,
      rx: -0.08,
      ry: 0.68,
      rz: -0.14,
    },
    {
      geometry: triPlane([-14, 4, -8], [22, 3.8, 6], [6, 32.4, 14], 1.1),
      material: glassDark,
      x: x + 8,
      y: 0.75,
      z: z - 4,
      rx: 0.05,
      ry: -0.92,
      rz: 0.16,
    },
    {
      geometry: tetraShard([6, 32.2, -20], [-16, 5, -6], [18, 4.4, 2], [-2, 6, 16]),
      material: aluminum,
      x: x - 2,
      y: 0.75,
      z: z + 2,
      rx: 0.12,
      ry: 1.08,
      rz: -0.08,
    },
    {
      geometry: tetraShard([-2, 31.2, 8], [-22, 3.6, -8], [12, 3.2, -18], [16, 4.6, 12]),
      material: glass,
      x: x - 16,
      y: 0.75,
      z: z - 26,
      rx: 0.16,
      ry: 0.22,
      rz: -0.18,
    },
    {
      geometry: triPlane([-16, 6, -10], [18, 5, -4], [0, 30.5, 12], 0.95),
      material: aluminum,
      x: x + 4,
      y: 0.75,
      z: z - 28,
      rx: -0.2,
      ry: 0.48,
      rz: 0.12,
    },
    {
      geometry: wedgeShard([
        [-12, 2.6, -18],
        [14, 3, -20],
        [18, 3.4, 6],
        [-10, 2.8, 10],
        [-16, 20, -10],
        [10, 29.6, -16],
        [20, 23, 4],
        [-8, 18.4, 12],
      ]),
      material: glassDark,
      x: x + 12,
      y: 0.75,
      z: z - 12,
      rx: 0.04,
      ry: -0.74,
      rz: 0.14,
    },
  ];
  for (const plane of planes) {
    const mesh = new THREE.Mesh(plane.geometry, plane.material);
    mesh.position.set(plane.x, plane.y, plane.z);
    mesh.rotation.set(plane.rx, plane.ry, plane.rz);
    addMesh(group, mesh, "glass");
  }
  return 36;
}

export function addCrane(group: THREE.Group, x: number, z: number, height: number, yaw: number): void {
  const yellow = mat(0xe0a126, 0.42, 0.38);
  const dark = mat(0x8a6418, 0.5, 0.3);
  const mast = new THREE.Mesh(new THREE.BoxGeometry(1.15, height, 1.15), yellow);
  mast.position.set(x, height * 0.5, z);
  mast.name = "hero-crane";
  addMesh(group, mast, "metal");
  const mastB = new THREE.Mesh(new THREE.BoxGeometry(1.15, height, 1.15), yellow);
  mastB.position.set(x + 1.7, height * 0.5, z + 1.7);
  addMesh(group, mastB, "metal");
  const braces = Math.max(4, Math.floor(height / 8));
  for (let i = 1; i < braces; i++) {
    const brace = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 0.22), dark);
    brace.position.set(x + 0.85, (height * i) / braces, z + 0.85);
    brace.rotation.y = Math.PI / 4;
    addMesh(group, brace, "metal");
  }
  const jib = new THREE.Mesh(new THREE.BoxGeometry(46, 0.85, 0.85), yellow);
  jib.position.set(x + Math.cos(yaw) * 18, height - 1.1, z + Math.sin(yaw) * 18);
  jib.rotation.y = -yaw;
  addMesh(group, jib, "metal");
  const counter = new THREE.Mesh(new THREE.BoxGeometry(14, 0.85, 0.85), yellow);
  counter.position.set(x - Math.cos(yaw) * 8, height - 1.1, z - Math.sin(yaw) * 8);
  counter.rotation.y = -yaw;
  addMesh(group, counter, "metal");
  const cab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 2.8), mat(0x2c3338, 0.4, 0.2));
  cab.position.set(x, height - 2.6, z);
  addMesh(group, cab, "metal");
  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.18, 16, 0.18), dark);
  hook.position.set(x + Math.cos(yaw) * 34, height - 9.2, z + Math.sin(yaw) * 34);
  addMesh(group, hook, "metal");
}

const FINANCIAL_IDS = new Set([
  "first-canadian",
  "scotia-plaza",
  "commerce-west",
  "td-bank",
  "td-north",
  "td-west",
  "royal-bank-plaza",
  "bay-adelaide-west",
]);

export function buildLandmarks(quality: SkylineQuality): LandmarkBuild {
  const group = new THREE.Group();
  group.name = "skyline-landmarks";
  const heights: Record<string, number> = {};
  for (const spec of HERO_SPECS) {
    if (spec.style === "cn-tower") heights[spec.id] = addCnTower(group, spec);
    else if (spec.style === "rogers") heights[spec.id] = addRogers(group, spec);
    else if (spec.style === "legislative") heights[spec.id] = addLegislative(group, spec);
    else if (spec.style === "rom") heights[spec.id] = addRom(group, spec);
    else if (FINANCIAL_IDS.has(spec.id) || spec.style === "mies" || spec.style === "gold") {
      heights[spec.id] = addFinancialTower(group, spec, quality);
    } else if (addResidentialHero(group, spec, quality)) {
      heights[spec.id] = spec.height;
    } else {
      heights[spec.id] = addFinancialTower(group, spec, quality);
    }
  }
  const placed = new Set<string>();
  for (const site of SKYLINE.construction) {
    if (site.name === "One Bloor West" || site.name.includes("Pinnacle")) continue;
    if (placed.size >= (quality === "low" ? 3 : 7)) break;
    const key = `${Math.round(site.x / 40)},${Math.round(site.z / 40)}`;
    if (placed.has(key)) continue;
    placed.add(key);
    addCrane(group, site.x + 12, site.z + 8, Math.max(54, site.height + 22), (site.id % 7) * 0.4);
  }
  for (const crane of SKYLINE.cranes) addCrane(group, crane.x, crane.z, crane.height, 0.7);
  const named = new THREE.Group();
  for (const child of [...group.children]) {
    if (child.name.startsWith("hero-")) {
      group.remove(child);
      named.add(child);
    }
  }
  mergeMeshesByMaterial(group);
  for (const child of [...named.children]) {
    named.remove(child);
    group.add(child);
  }
  const materials: THREE.MeshStandardMaterial[] = [];
  group.traverse((object) => {
    const material = (object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (material?.userData?.skylineFacade) materials.push(material);
  });
  return { group, heights, materials };
}

export function hideStandIns(city: THREE.Group | null, hide: boolean): void {
  if (!city) return;
  const cn = heroWorld(HERO_SPECS[0]!);
  const rogers = heroWorld(HERO_SPECS[1]!);
  city.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === "cn-tower-shaft" || mesh.name === "rogers-centre-dome") {
      mesh.visible = !hide;
      return;
    }
    const dx = mesh.position.x - cn.x;
    const dz = mesh.position.z - cn.z;
    if (Math.hypot(dx, dz) < 22 && mesh.position.y > 20) mesh.visible = !hide;
    const rx = mesh.position.x - rogers.x;
    const rz = mesh.position.z - rogers.z;
    if (Math.hypot(rx, rz) < 20 && mesh.geometry?.type === "SphereGeometry") mesh.visible = !hide;
  });
}
