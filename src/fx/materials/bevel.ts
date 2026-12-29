import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Quality } from "./types";

export function bevelSegments(quality: Quality, distance: number): number {
  if (quality === "low" || distance > 48) return 1;
  if (quality === "medium" || distance > 22) return 2;
  return 3;
}

export function bevelBox(w: number, h: number, d: number, radius: number, segments = 2): THREE.BufferGeometry {
  const r = Math.max(0.001, Math.min(radius, w * 0.49, h * 0.49, d * 0.49));
  const segs = Math.max(1, Math.round(segments));
  const geometry = new RoundedBoxGeometry(w, h, d, segs, r);
  applyWeightedNormals(geometry);
  geometry.userData.bevel = { w, h, d, radius: r, segments: segs };
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function applyWeightedNormals(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position");
  if (!position) return;
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const index = geometry.getIndex();
  const triCount = index ? index.count / 3 : position.count / 3;
  const accum = new Float32Array(position.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const face = new THREE.Vector3();
  const read = (tri: number, corner: number): number => {
    const i = tri * 3 + corner;
    return index ? index.getX(i) : i;
  };
  for (let t = 0; t < triCount; t++) {
    const ia = read(t, 0);
    const ib = read(t, 1);
    const ic = read(t, 2);
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    face.crossVectors(ab, ac);
    for (const idx of [ia, ib, ic]) {
      accum[idx * 3] = (accum[idx * 3] ?? 0) + face.x;
      accum[idx * 3 + 1] = (accum[idx * 3 + 1] ?? 0) + face.y;
      accum[idx * 3 + 2] = (accum[idx * 3 + 2] ?? 0) + face.z;
    }
  }
  const normals = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const nx = accum[i * 3] ?? 0;
    const ny = accum[i * 3 + 1] ?? 0;
    const nz = accum[i * 3 + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[i * 3] = nx / len;
    normals[i * 3 + 1] = ny / len;
    normals[i * 3 + 2] = nz / len;
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
}

export function geometryHealth(geometry: THREE.BufferGeometry): { degenerate: number; inverted: number; triangles: number } {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const index = geometry.getIndex();
  if (!position) return { degenerate: 0, inverted: 0, triangles: 0 };
  const triCount = index ? index.count / 3 : position.count / 3;
  let degenerate = 0;
  let inverted = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const face = new THREE.Vector3();
  const center = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  geometry.computeBoundingBox();
  const mid = new THREE.Vector3();
  geometry.boundingBox?.getCenter(mid);
  const read = (tri: number, corner: number): number => {
    const i = tri * 3 + corner;
    return index ? index.getX(i) : i;
  };
  for (let t = 0; t < triCount; t++) {
    const ia = read(t, 0);
    const ib = read(t, 1);
    const ic = read(t, 2);
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    face.crossVectors(ab, ac);
    const area = face.length() * 0.5;
    if (area < 1e-10) {
      degenerate += 1;
      continue;
    }
    face.normalize();
    center.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    if (normal) {
      n.fromBufferAttribute(normal, ia);
      tmp.fromBufferAttribute(normal, ib);
      n.add(tmp);
      tmp.fromBufferAttribute(normal, ic);
      n.add(tmp);
      if (n.lengthSq() > 0 && n.normalize().dot(face) < -0.15) inverted += 1;
    }
    tmp.copy(center).sub(mid);
    if (tmp.dot(face) < -1e-3) inverted += 1;
  }
  return { degenerate, inverted, triangles: triCount };
}

export function shouldBevelMesh(mesh: THREE.Mesh, cameraPos: THREE.Vector3, quality: Quality): boolean {
  if (quality === "low") return false;
  const kind = String(mesh.userData.kind ?? "");
  const name = mesh.name.toLowerCase();
  const eligible =
    kind === "car" ||
    kind === "prop" ||
    name.includes("barrier") ||
    name.includes("curb") ||
    mesh.userData.surface === "carpaint" ||
    mesh.geometry?.type === "BoxGeometry";
  if (!eligible) return false;
  const world = new THREE.Vector3();
  mesh.getWorldPosition(world);
  const distance = world.distanceTo(cameraPos);
  if (quality === "medium" && distance > 36) return false;
  if (distance > 70) return false;
  return mesh.geometry?.type === "BoxGeometry" || Boolean(mesh.userData.bevelSource);
}

export function boxSizeOf(geometry: THREE.BufferGeometry): { w: number; h: number; d: number } | null {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box) return null;
  return {
    w: Math.max(0.01, box.max.x - box.min.x),
    h: Math.max(0.01, box.max.y - box.min.y),
    d: Math.max(0.01, box.max.z - box.min.z),
  };
}
