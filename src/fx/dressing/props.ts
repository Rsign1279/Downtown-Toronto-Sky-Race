import { bevelBox } from "../materials/bevel";
import * as THREE from "three";

type Detail = "high" | "low";

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    const col = part.getAttribute("color");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
      else colors.push(1, 1, 1);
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
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) geometry.rotateX(rx);
  if (ry !== 0) geometry.rotateY(ry);
  if (rz !== 0) geometry.rotateZ(rz);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function cyl(
  rTop: number,
  rBot: number,
  h: number,
  x: number,
  y: number,
  z: number,
  color: number,
  segs = 8,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  if (rx !== 0) geometry.rotateX(rx);
  if (ry !== 0) geometry.rotateY(ry);
  if (rz !== 0) geometry.rotateZ(rz);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function sphere(
  r: number,
  x: number,
  y: number,
  z: number,
  color: number,
  w = 6,
  h = 4,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(r, w, h);
  geometry.scale(sx, sy, sz);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function disc(
  r: number,
  x: number,
  y: number,
  z: number,
  color: number,
  segs = 8,
): THREE.BufferGeometry {
  const geometry = new THREE.CircleGeometry(r, segs);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function tubeBetween(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r0: number,
  r1: number,
  color: number,
  segs = 5,
): THREE.BufferGeometry {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 0.001;
  const geometry = new THREE.CylinderGeometry(r1, r0, len, segs);
  geometry.translate(0, len * 0.5, 0);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(dx / len, dy / len, dz / len),
  );
  geometry.applyQuaternion(quat);
  geometry.translate(ax, ay, az);
  return paint(geometry, new THREE.Color(color));
}

function extrudeProfile(
  profile: Array<[number, number]>,
  length: number,
  color: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(profile[0]![0], profile[0]![1]);
  for (let i = 1; i < profile.length; i++) shape.lineTo(profile[i]![0], profile[i]![1]);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, steps: 1 });
  geometry.rotateY(Math.PI / 2);
  geometry.translate(0, 0, -length * 0.5);
  geometry.computeVertexNormals();
  return paint(geometry, new THREE.Color(color));
}

function segs(detail: Detail, high: number, low: number): number {
  return detail === "high" ? high : low;
}

export function streetlightGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const steel = 0x3d464c;
  const dark = 0x242a2e;
  const head = 0x4e585f;
  const lens = 0xffe6b0;
  const n = segs(detail, 6, 5);
  const arm = segs(detail, 5, 4);
  if (detail === "low") {
    return merge([
      cyl(0.07, 0.11, 5.2, 0, 2.6, 0, steel, n),
      tubeBetween(0, 5.28, 0, 1.02, 5.16, 0, 0.034, 0.028, steel, arm),
      sphere(0.16, 1.05, 5.12, 0, head, 5, 3, 1.45, 0.55, 0.85),
    ]);
  }
  const parts: THREE.BufferGeometry[] = [
    cyl(0.19, 0.21, 0.05, 0, 0.025, 0, dark, n),
    cyl(0.12, 0.15, 0.14, 0, 0.11, 0, dark, n),
    cyl(0.07, 0.112, 2.35, 0, 1.32, 0, steel, n),
    cyl(0.048, 0.07, 2.55, 0, 3.75, 0, steel, n),
    box(0.055, 0.24, 0.04, 0.066, 1.12, 0, dark),
  ];
  const curve: Array<[number, number]> = [
    [0.0, 5.36],
    [0.28, 5.5],
    [0.64, 5.4],
    [1.02, 5.18],
  ];
  for (let i = 0; i < curve.length - 1; i++) {
    const a = curve[i]!;
    const b = curve[i + 1]!;
    parts.push(tubeBetween(a[0], a[1], 0, b[0], b[1], 0, 0.032, 0.028, steel, arm));
  }
  parts.push(
    sphere(0.17, 1.05, 5.14, 0, head, 5, 3, 1.55, 0.52, 0.82),
    box(0.3, 0.025, 0.14, 1.05, 5.08, 0, lens),
  );
  return merge(parts);
}

export function signalGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const pole = 0x2c3338;
  const housing = 0x1a1d20;
  const visor = 0x101214;
  const n = segs(detail, 6, 5);
  if (detail === "low") {
    return merge([
      cyl(0.06, 0.09, 4.3, 0, 2.15, 0, pole, n),
      box(0.26, 0.94, 0.2, 0, 4.18, 0.16, housing),
      disc(0.07, 0, 4.5, 0.27, 0xc4453a, 6),
      disc(0.07, 0, 4.18, 0.27, 0xd4b03a, 6),
      disc(0.07, 0, 3.86, 0.27, 0x3dcc6a, 6),
    ]);
  }
  return merge([
    cyl(0.15, 0.17, 0.07, 0, 0.035, 0, 0x1c2124, n),
    cyl(0.068, 0.095, 4.28, 0, 2.18, 0, pole, n),
    box(0.07, 0.07, 0.55, 0, 4.42, 0.28, pole),
    box(0.3, 1.1, 0.22, 0, 4.16, 0.3, housing),
    box(0.26, 0.035, 0.16, 0, 4.62, 0.46, visor, 0.48, 0, 0),
    box(0.26, 0.035, 0.16, 0, 4.28, 0.46, visor, 0.48, 0, 0),
    box(0.26, 0.035, 0.16, 0, 3.94, 0.46, visor, 0.48, 0, 0),
    cyl(0.085, 0.085, 0.04, 0, 4.5, 0.4, 0x2a1010, 8, Math.PI / 2, 0, 0),
    cyl(0.085, 0.085, 0.04, 0, 4.16, 0.4, 0x2a2410, 8, Math.PI / 2, 0, 0),
    cyl(0.085, 0.085, 0.04, 0, 3.82, 0.4, 0x102818, 8, Math.PI / 2, 0, 0),
    disc(0.072, 0, 4.5, 0.425, 0xd24a3c, 8),
    disc(0.072, 0, 4.16, 0.425, 0xe0bc42, 8),
    disc(0.072, 0, 3.82, 0.425, 0x3dcc6a, 8),
  ]);
}

export function hydrantGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const body = 0xd4b43a;
  const deep = 0xb89428;
  const cap = 0x2f3330;
  const brass = 0xcbb56a;
  const n = segs(detail, 6, 5);
  if (detail === "low") {
    return merge([
      cyl(0.14, 0.17, 0.5, 0, 0.28, 0, body, n),
      cyl(0.12, 0.14, 0.12, 0, 0.58, 0, deep, n),
      cyl(0.055, 0.055, 0.12, 0.18, 0.36, 0, cap, 5, 0, 0, Math.PI / 2),
    ]);
  }
  return merge([
    cyl(0.21, 0.23, 0.06, 0, 0.03, 0, deep, n),
    cyl(0.155, 0.185, 0.1, 0, 0.1, 0, body, n),
    cyl(0.132, 0.148, 0.4, 0, 0.34, 0, body, n),
    cyl(0.15, 0.136, 0.07, 0, 0.57, 0, deep, n),
    cyl(0.115, 0.14, 0.1, 0, 0.65, 0, body, n),
    cyl(0.045, 0.065, 0.07, 0, 0.73, 0, brass, 6),
    cyl(0.03, 0.03, 0.04, 0, 0.785, 0, cap, 5),
    cyl(0.052, 0.052, 0.11, 0.19, 0.37, 0, cap, 6, 0, 0, Math.PI / 2),
    cyl(0.052, 0.052, 0.11, -0.19, 0.37, 0, cap, 6, 0, 0, Math.PI / 2),
    cyl(0.066, 0.066, 0.13, 0, 0.35, 0.19, cap, 6, Math.PI / 2, 0, 0),
    cyl(0.07, 0.07, 0.025, 0.25, 0.37, 0, brass, 6, 0, 0, Math.PI / 2),
    cyl(0.07, 0.07, 0.025, -0.25, 0.37, 0, brass, 6, 0, 0, Math.PI / 2),
    cyl(0.084, 0.084, 0.025, 0, 0.35, 0.265, brass, 6, Math.PI / 2, 0, 0),
  ]);
}

export function benchGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const wood = 0x7a5538;
  const woodDark = 0x5e4028;
  const metal = 0x3a4046;
  if (detail === "low") {
    return merge([
      box(1.5, 0.06, 0.42, 0, 0.43, 0.02, wood),
      box(1.5, 0.36, 0.05, 0, 0.68, -0.2, woodDark),
      box(0.05, 0.42, 0.05, -0.66, 0.21, 0.14, metal),
      box(0.05, 0.42, 0.05, 0.66, 0.21, 0.14, metal),
    ]);
  }
  const parts: THREE.BufferGeometry[] = [
    box(0.04, 0.42, 0.04, -0.68, 0.21, 0.16, metal),
    box(0.04, 0.42, 0.04, 0.68, 0.21, 0.16, metal),
    box(0.04, 0.76, 0.04, -0.68, 0.38, -0.18, metal),
    box(0.04, 0.76, 0.04, 0.68, 0.38, -0.18, metal),
    box(1.4, 0.03, 0.03, 0, 0.4, 0.16, metal),
    box(1.4, 0.03, 0.03, 0, 0.4, -0.16, metal),
    box(0.045, 0.07, 0.07, -0.68, 0.035, 0.16, metal),
    box(0.045, 0.07, 0.07, 0.68, 0.035, 0.16, metal),
  ];
  for (let i = 0; i < 5; i++) {
    parts.push(box(1.48, 0.028, 0.058, 0, 0.442, -0.15 + i * 0.075, i % 2 === 0 ? wood : woodDark));
  }
  for (let i = 0; i < 3; i++) {
    parts.push(box(1.48, 0.065, 0.028, 0, 0.58 + i * 0.095, -0.205, i % 2 === 0 ? wood : woodDark));
  }
  return merge(parts);
}

export function binGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const body = 0x3a4740;
  const dark = 0x2a332e;
  const rim = 0x4a5650;
  const n = segs(detail, 8, 6);
  if (detail === "low") {
    return merge([
      cyl(0.2, 0.17, 0.7, 0, 0.35, 0, body, n),
      cyl(0.21, 0.21, 0.05, 0, 0.72, 0, dark, n),
    ]);
  }
  return merge([
    cyl(0.155, 0.175, 0.04, 0, 0.02, 0, dark, n),
    cyl(0.205, 0.168, 0.66, 0, 0.37, 0, body, n),
    cyl(0.22, 0.22, 0.03, 0, 0.715, 0, rim, n),
    cyl(0.17, 0.198, 0.065, 0, 0.762, 0, dark, n),
    cyl(0.07, 0.07, 0.022, 0, 0.805, 0, rim, 6),
    box(0.16, 0.09, 0.028, 0, 0.5, 0.198, 0x1a221e),
  ]);
}

export function shelterGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const frame = 0x6a737a;
  const roof = 0x3e4850;
  const glass = 0x9bb8c8;
  const wood = 0x6b4a32;
  const dark = 0x2c3338;
  if (detail === "low") {
    return merge([
      box(3.2, 0.08, 1.3, 0, 2.34, 0, roof),
      box(0.07, 2.26, 0.07, -1.48, 1.13, -0.52, frame),
      box(0.07, 2.26, 0.07, 1.48, 1.13, -0.52, frame),
      box(0.07, 2.26, 0.07, -1.48, 1.13, 0.52, frame),
      box(0.07, 2.26, 0.07, 1.48, 1.13, 0.52, frame),
      box(2.96, 1.46, 0.03, 0, 1.22, -0.56, glass),
    ]);
  }
  return merge([
    paint(bevelBox(3.3, 0.055, 1.4, 0.012, 1).translate(0, 2.39, 0.02), new THREE.Color(roof)),
    box(3.34, 0.035, 0.07, 0, 2.33, 0.68, frame),
    box(0.055, 2.28, 0.055, -1.52, 1.14, -0.56, frame),
    box(0.055, 2.28, 0.055, 1.52, 1.14, -0.56, frame),
    box(0.055, 2.28, 0.055, -1.52, 1.14, 0.56, frame),
    box(0.055, 2.28, 0.055, 1.52, 1.14, 0.56, frame),
    box(3.0, 1.56, 0.022, 0, 1.24, -0.59, glass),
    box(0.022, 1.44, 1.06, -1.54, 1.22, 0, glass),
    box(0.022, 1.44, 1.06, 1.54, 1.22, 0, glass),
    box(1.48, 0.045, 0.36, 0, 0.46, 0.06, wood),
    box(1.48, 0.26, 0.035, 0, 0.67, -0.13, wood),
    box(0.04, 0.42, 0.04, -0.66, 0.21, 0.16, dark),
    box(0.04, 0.42, 0.04, 0.66, 0.21, 0.16, dark),
    box(0.08, 0.06, 0.08, -1.52, 0.03, -0.56, dark),
    box(0.08, 0.06, 0.08, 1.52, 0.03, -0.56, dark),
  ]);
}

export function barrierGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const concrete = 0xc4b8a4;
  const stripe = 0xd4523a;
  const white = 0xf0efe8;
  const foot = 0x3a3f44;
  if (detail === "low") {
    return merge([
      extrudeProfile(
        [
          [-0.3, 0],
          [-0.22, 0.16],
          [-0.1, 0.78],
          [0.1, 0.78],
          [0.22, 0.16],
          [0.3, 0],
        ],
        1.84,
        concrete,
      ),
    ]);
  }
  return merge([
    extrudeProfile(
      [
        [-0.32, 0.0],
        [-0.34, 0.08],
        [-0.24, 0.18],
        [-0.13, 0.52],
        [-0.11, 0.8],
        [0.11, 0.8],
        [0.13, 0.52],
        [0.24, 0.18],
        [0.34, 0.08],
        [0.32, 0.0],
      ],
      1.84,
      concrete,
    ),
    box(1.78, 0.08, 0.2, 0, 0.58, 0, stripe),
    box(1.78, 0.07, 0.18, 0, 0.7, 0, white),
    box(0.16, 0.1, 0.42, -0.78, 0.05, 0, foot),
    box(0.16, 0.1, 0.42, 0.78, 0.05, 0, foot),
  ]);
}

export function coneGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const orange = 0xe36a2c;
  const band = 0xf2f0e6;
  const base = 0x2a2a2a;
  const n = segs(detail, 8, 6);
  if (detail === "low") {
    return merge([
      box(0.32, 0.03, 0.32, 0, 0.015, 0, base),
      cyl(0.03, 0.14, 0.5, 0, 0.28, 0, orange, n),
    ]);
  }
  return merge([
    box(0.36, 0.026, 0.36, 0, 0.013, 0, base),
    cyl(0.1, 0.155, 0.16, 0, 0.11, 0, orange, n),
    cyl(0.078, 0.1, 0.12, 0, 0.25, 0, orange, n),
    cyl(0.07, 0.078, 0.05, 0, 0.335, 0, band, n),
    cyl(0.04, 0.07, 0.16, 0, 0.44, 0, orange, n),
    cyl(0.02, 0.04, 0.06, 0, 0.55, 0, orange, 6),
  ]);
}

export function fenceGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const rail = 0x8a9096;
  const post = 0x6d7378;
  const mesh = 0x9aa0a6;
  if (detail === "low") {
    return merge([
      box(2.2, 0.04, 0.04, 0, 1.1, 0, rail),
      box(2.2, 0.04, 0.04, 0, 0.2, 0, rail),
      box(0.05, 1.18, 0.05, -1.08, 0.59, 0, post),
      box(0.05, 1.18, 0.05, 1.08, 0.59, 0, post),
    ]);
  }
  const parts: THREE.BufferGeometry[] = [
    box(0.05, 1.22, 0.05, -1.08, 0.61, 0, post),
    box(0.05, 1.22, 0.05, 1.08, 0.61, 0, post),
    box(2.2, 0.032, 0.032, 0, 1.16, 0, rail),
    box(2.2, 0.028, 0.028, 0, 0.68, 0, rail),
    box(2.2, 0.028, 0.028, 0, 0.22, 0, rail),
  ];
  for (let i = 0; i < 7; i++) {
    parts.push(box(0.012, 0.9, 0.012, -0.9 + i * 0.3, 0.68, 0, mesh));
  }
  for (let i = 0; i < 3; i++) {
    parts.push(box(2.1, 0.01, 0.01, 0, 0.4 + i * 0.24, 0, mesh));
  }
  return merge(parts);
}

export function spectatorGeometry(detail: Detail = "high"): THREE.BufferGeometry {
  const skin = 0xd2b39a;
  const shirt = 0xc8c4bc;
  const pants = 0x3a4148;
  const hair = 0x2a221c;
  const shoe = 0x1c1e22;
  if (detail === "low") {
    return merge([
      box(0.22, 0.7, 0.12, 0, 0.4, 0, pants),
      box(0.28, 0.5, 0.16, 0, 1.02, 0, shirt),
      sphere(0.1, 0, 1.4, 0.01, skin, 5, 3),
    ]);
  }
  return merge([
    box(0.11, 0.065, 0.23, -0.085, 0.032, 0.03, shoe),
    box(0.11, 0.065, 0.23, 0.085, 0.032, 0.03, shoe),
    cyl(0.052, 0.058, 0.7, -0.085, 0.41, 0, pants, 5),
    cyl(0.052, 0.058, 0.7, 0.085, 0.41, 0, pants, 5),
    box(0.26, 0.12, 0.16, 0, 0.82, 0, pants),
    cyl(0.14, 0.155, 0.44, 0, 1.11, 0.01, shirt, 6),
    cyl(0.042, 0.048, 0.09, 0, 1.37, 0.01, skin, 4),
    sphere(0.1, 0, 1.49, 0.015, skin, 5, 4),
    box(0.18, 0.07, 0.18, 0, 1.55, -0.01, hair),
    tubeBetween(-0.15, 1.27, 0.02, -0.25, 0.93, 0.04, 0.038, 0.032, shirt, 4),
    tubeBetween(0.15, 1.27, 0.02, 0.25, 0.93, 0.04, 0.038, 0.032, shirt, 4),
    box(0.06, 0.07, 0.05, -0.26, 0.89, 0.05, skin),
    box(0.06, 0.07, 0.05, 0.26, 0.89, 0.05, skin),
  ]);
}

export function lampGeometry(): THREE.BufferGeometry {
  return paint(new THREE.SphereGeometry(0.12, 7, 5), new THREE.Color(0xffe6b0));
}

export function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  return (index ? index.count : position.count) / 3;
}

export interface ScannedPropAsset {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
  triangles: number;
}

export interface ScannedStreetProps {
  streetlight: ScannedPropAsset;
  hydrant: ScannedPropAsset;
  bench: ScannedPropAsset;
  bin: ScannedPropAsset;
  lampHead: { x: number; y: number; z: number };
}

const LAMP_TARGET_HEIGHT = 6.4;
const BENCH_TARGET_LENGTH = 1.72;

function cloneMaterial(material: THREE.Material): THREE.Material {
  const cloned = material.clone();
  const standard = cloned as THREE.MeshStandardMaterial;
  if ("vertexColors" in standard) standard.vertexColors = false;
  cloned.needsUpdate = true;
  return cloned;
}

function meshGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geometry = mesh.geometry.clone();
  mesh.updateWorldMatrix(true, false);
  geometry.applyMatrix4(mesh.matrixWorld);
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  return geometry;
}

function groundAndCenter(geometry: THREE.BufferGeometry): void {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return;
  const cx = (box.min.x + box.max.x) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;
  geometry.translate(-cx, -box.min.y, -cz);
}

function prepareAsset(
  meshes: THREE.Mesh[],
  transform: (geometry: THREE.BufferGeometry) => void,
): ScannedPropAsset {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  for (const mesh of meshes) {
    const geometry = meshGeometry(mesh);
    transform(geometry);
    geometries.push(geometry);
    const source = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
    materials.push(cloneMaterial(source));
  }
  let geometry: THREE.BufferGeometry;
  if (geometries.length === 1) {
    geometry = geometries[0]!;
  } else {
    geometry = mergeScanned(geometries);
  }
  geometry.computeBoundingSphere();
  return { geometry, materials, triangles: triangleCount(geometry) };
}

function mergeScanned(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  let indexStart = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    const uv = part.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor ? nor.getX(i) : 0, nor ? nor.getY(i) : 1, nor ? nor.getZ(i) : 0);
      uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    const index = part.getIndex();
    const count = index ? index.count : pos.count;
    for (let i = 0; i < count; i++) indices.push((index ? index.getX(i) : i) + offset);
    merged.addGroup(indexStart, count, materialsIndex(parts, part));
    indexStart += count;
    offset += pos.count;
    part.dispose();
  }
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  return merged;
}

function materialsIndex(parts: THREE.BufferGeometry[], part: THREE.BufferGeometry): number {
  return parts.indexOf(part);
}

function collectMeshes(root: THREE.Object3D, keep?: (mesh: THREE.Mesh) => boolean): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (keep && !keep(mesh)) return;
    meshes.push(mesh);
  });
  return meshes;
}

async function loadGltf(url: string): Promise<THREE.Object3D> {
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  return gltf.scene;
}

let streetPropCache: Promise<ScannedStreetProps | null> | null = null;

function cloneProp(asset: ScannedPropAsset): ScannedPropAsset {
  return {
    geometry: asset.geometry.clone(),
    materials: asset.materials.map((material) => material.clone()),
    triangles: asset.triangles,
  };
}

function cloneStreetProps(props: ScannedStreetProps): ScannedStreetProps {
  return {
    streetlight: cloneProp(props.streetlight),
    hydrant: cloneProp(props.hydrant),
    bench: cloneProp(props.bench),
    bin: cloneProp(props.bin),
    lampHead: { ...props.lampHead },
  };
}

export async function loadScannedStreetProps(
  base = "/fx/dressing",
): Promise<ScannedStreetProps | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  if (!streetPropCache) {
    streetPropCache = loadStreetPropsOnce(base).then((props) => {
      if (!props) streetPropCache = null;
      return props;
    });
  }
  const props = await streetPropCache;
  return props ? cloneStreetProps(props) : null;
}

async function loadStreetPropsOnce(
  base: string,
): Promise<ScannedStreetProps | null> {
  try {
    const [lampScene, hydrantScene, benchScene, binScene] = await Promise.all([
      loadGltf(`${base}/street_lamp_02.glb`),
      loadGltf(`${base}/fire_hydrant.glb`),
      loadGltf(`${base}/painted_wooden_bench.glb`),
      loadGltf(`${base}/metal_trash_can.glb`),
    ]);

    const lampMeshes = collectMeshes(lampScene);
    const lampProbe = lampMeshes.map((mesh) => meshGeometry(mesh));
    const lampBox = new THREE.Box3();
    for (const geometry of lampProbe) {
      geometry.computeBoundingBox();
      if (geometry.boundingBox) lampBox.union(geometry.boundingBox);
    }
    const lampHeight = Math.max(0.2, lampBox.max.y - lampBox.min.y);
    const lampScale = LAMP_TARGET_HEIGHT / lampHeight;
    const lampMinY = lampBox.min.y;
    for (const geometry of lampProbe) geometry.dispose();

    const glass = lampMeshes.find((mesh) => /glass/i.test(mesh.name) || /glass/i.test((mesh.material as THREE.Material).name));
    const glassBox = new THREE.Box3();
    if (glass) {
      const glassGeometry = meshGeometry(glass);
      glassGeometry.computeBoundingBox();
      if (glassGeometry.boundingBox) glassBox.copy(glassGeometry.boundingBox);
      glassGeometry.dispose();
    } else {
      glassBox.copy(lampBox);
    }
    const headNative = new THREE.Vector3(
      (glassBox.min.x + glassBox.max.x) * 0.5,
      (glassBox.min.y + glassBox.max.y) * 0.5 - lampMinY,
      (glassBox.min.z + glassBox.max.z) * 0.5,
    );
    headNative.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    headNative.multiplyScalar(lampScale);

    const streetlight = prepareAsset(lampMeshes, (geometry) => {
      geometry.translate(0, -lampMinY, 0);
      geometry.rotateY(Math.PI / 2);
      geometry.scale(lampScale, lampScale, lampScale);
    });

    const hydrantMeshes = collectMeshes(hydrantScene, (mesh) => mesh.name === "fire_hydrant" || (mesh.material as THREE.Material).name === "fire_hydrant");
    const hydrant = prepareAsset(hydrantMeshes.length ? hydrantMeshes : collectMeshes(hydrantScene).slice(0, 1), groundAndCenter);

    const benchMeshes = collectMeshes(benchScene);
    const benchProbe = meshGeometry(benchMeshes[0]!);
    benchProbe.computeBoundingBox();
    const benchLength = Math.max(0.2, (benchProbe.boundingBox?.max.x ?? 1) - (benchProbe.boundingBox?.min.x ?? 0));
    benchProbe.dispose();
    const benchScale = BENCH_TARGET_LENGTH / benchLength;
    const bench = prepareAsset(benchMeshes, (geometry) => {
      groundAndCenter(geometry);
      geometry.scale(benchScale, benchScale, benchScale);
    });

    const binMeshes = collectMeshes(binScene, (mesh) => mesh.name.includes("handle_left") || (mesh.material as THREE.Material).name === "metal_trash_can");
    const bin = prepareAsset(binMeshes.length ? binMeshes : collectMeshes(binScene).slice(0, 1), groundAndCenter);

    return {
      streetlight,
      hydrant,
      bench,
      bin,
      lampHead: { x: headNative.x, y: headNative.y, z: headNative.z },
    };
  } catch {
    return null;
  }
}
