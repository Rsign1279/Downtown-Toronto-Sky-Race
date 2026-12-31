import * as THREE from "three";
import {
  barrierGeometry as buildBarrier,
  benchGeometry as buildBench,
  binGeometry as buildBin,
  coneGeometry as buildCone,
  fenceGeometry as buildFence,
  hydrantGeometry as buildHydrant,
  lampGeometry as buildLamp,
  shelterGeometry as buildShelter,
  signalGeometry as buildSignal,
  spectatorGeometry as buildSpectator,
  streetlightGeometry as buildStreetlight,
  loadScannedStreetProps,
} from "./props";

export { loadScannedStreetProps };
export type { ScannedStreetProps } from "./props";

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
  segs = 6,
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

function wheel(radius: number, width: number, x: number, y: number, z: number, tire: number, hub: number, segs = 6): THREE.BufferGeometry {
  const source = new THREE.CylinderGeometry(radius, radius, width, segs);
  source.rotateZ(Math.PI / 2);
  source.rotateX(Math.PI / 6);
  source.translate(x, y, z);
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const index = source.getIndex();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tireColor = new THREE.Color(tire);
  const hubColor = new THREE.Color(hub);
  const innerSign = x >= 0 ? -1 : 1;
  const triCount = index ? index.count / 3 : position.count / 3;
  let next = 0;
  for (let t = 0; t < triCount; t++) {
    const ia = index ? index.getX(t * 3) : t * 3;
    const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const nx = (normal.getX(ia) + normal.getX(ib) + normal.getX(ic)) / 3;
    if (Math.abs(nx) > 0.85 && nx * innerSign > 0) continue;
    const hubFace = Math.abs(nx) > 0.85;
    const color = hubFace ? hubColor : tireColor;
    for (const vi of [ia, ib, ic]) {
      positions.push(position.getX(vi), position.getY(vi), position.getZ(vi));
      normals.push(normal.getX(vi), normal.getY(vi), normal.getZ(vi));
      colors.push(color.r, color.g, color.b);
      indices.push(next);
      next += 1;
    }
  }
  source.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function streetlightGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildStreetlight(detail);
}

export function signalGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildSignal(detail);
}

export function hydrantGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildHydrant(detail);
}

export function benchGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildBench(detail);
}

export function binGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildBin(detail);
}

export function shelterGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildShelter(detail);
}

export function barrierGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildBarrier(detail);
}

export function coneGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildCone(detail);
}

export function fenceGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildFence(detail);
}

export function spectatorGeometry(detail: "high" | "low" = "high"): THREE.BufferGeometry {
  return buildSpectator(detail);
}

export function treeGeometry(detail: "high" | "low"): THREE.BufferGeometry {
  if (detail === "low") {
    return merge([
      cyl(0.16, 0.22, 2.6, 0, 1.3, 0, 0x5a4634, 5),
      cyl(0.2, 2.1, 3.4, 0, 3.6, 0, 0x3f6d38, 6),
    ]);
  }
  return merge([
    cyl(0.18, 0.26, 3.1, 0, 1.55, 0, 0x5a4634, 6),
    cyl(0.25, 2.35, 3.2, 0, 3.8, 0, 0x3d6a36, 7),
    cyl(0.18, 1.7, 2.4, 0.2, 5.3, -0.12, 0x4a7a3c, 7),
  ]);
}

export function boatGeometry(): THREE.BufferGeometry {
  return merge([
    box(2.4, 0.7, 7.2, 0, 0.4, 0, 0xe8e4d8),
    box(1.8, 0.9, 2.6, 0, 1.05, -0.4, 0xf4f1ea),
    box(0.12, 2.4, 0.12, 0, 1.9, 0.6, 0x8a9096),
  ]);
}

export function trainGeometry(): THREE.BufferGeometry {
  return merge([
    box(2.8, 2.6, 14.5, 0, 1.5, 0, 0x2f6b3a),
    box(2.6, 0.7, 13.8, 0, 2.95, 0, 0xd8dde2),
    box(2.4, 0.7, 0.2, 0, 1.7, 7.2, 0x1c2420),
  ]);
}

export function trafficCarGeometry(): THREE.BufferGeometry {
  const paintBody = 0xffffff;
  const glass = 0x8aa0b0;
  const tire = 0x1a1c1e;
  const hub = 0x8a9096;
  return merge([
    box(1.68, 0.42, 4.05, 0, 0.4, 0, paintBody),
    box(1.52, 0.46, 1.9, 0, 0.84, -0.18, glass),
    box(1.5, 0.08, 0.12, 0, 0.46, 2.02, 0xf2f0d8),
    box(1.5, 0.08, 0.1, 0, 0.46, -2.02, 0xc42828),
    wheel(0.28, 0.18, 0.78, 0.28, 1.28, tire, hub, 6),
    wheel(0.28, 0.18, -0.78, 0.28, 1.28, tire, hub, 6),
    wheel(0.28, 0.18, 0.78, 0.28, -1.28, tire, hub, 6),
    wheel(0.28, 0.18, -0.78, 0.28, -1.28, tire, hub, 6),
  ]);
}

export function lampGeometry(): THREE.BufferGeometry {
  return buildLamp();
}
