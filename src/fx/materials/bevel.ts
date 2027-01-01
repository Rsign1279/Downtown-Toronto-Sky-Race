import * as THREE from "three";
import type { Quality } from "./types";

export const MIN_BEVEL_DIM = 0.055;
export const MIN_BEVEL_RADIUS = 0.008;
export const MAX_BEVEL_RADIUS_FACTOR = 0.42;
export const CURB_THICKNESS = 0.16;
export const CURB_BEVEL_RADIUS = 0.05;
export const BARRIER_THICKNESS = 0.16;
export const BARRIER_BEVEL_RADIUS = 0.045;
export const CAMERA_BEVEL_STEP = 6;
export const NEARBY_CURB_TRIANGLE_BUDGET = 12000;

/** Pressed panels round off over several centimetres. Anything tighter is under two pixels from the chase camera. */
export const CAR_BEVEL_SHARE = 0.16;
export const PROP_BEVEL_SHARE = 0.11;
export const CAR_BEVEL_MAX = 0.075;
export const PROP_BEVEL_MAX = 0.06;

export function bevelRadiusFor(minDim: number, car: boolean): number {
  const share = minDim * (car ? CAR_BEVEL_SHARE : PROP_BEVEL_SHARE);
  return Math.max(MIN_BEVEL_RADIUS, Math.min(car ? CAR_BEVEL_MAX : PROP_BEVEL_MAX, share));
}

/** Width on screen, in pixels, of a rounded edge seen square on. */
export function edgePixels(radius: number, distance: number, fovDegrees: number, screenHeight: number): number {
  const arc = (radius * Math.PI) / 2;
  return (arc / (2 * distance * Math.tan((fovDegrees * Math.PI) / 360))) * screenHeight;
}

const ownedGeometries = new Set<THREE.BufferGeometry>();

export function bevelSegments(quality: Quality, distance: number): number {
  if (quality === "low" || distance > 48) return 1;
  if (quality === "medium" || distance > 22) return 2;
  return 3;
}

export function ribbonBevelSegments(quality: Quality): number {
  if (quality === "high") return 2;
  return 1;
}

export function ribbonNearbyDistance(quality: Quality): number {
  if (quality === "high") return 42;
  if (quality === "medium") return 28;
  return 0;
}

export function clampBevelRadius(w: number, h: number, d: number, radius: number): number {
  const minDim = Math.min(w, h, d);
  const maxRadius = Math.max(0, minDim * MAX_BEVEL_RADIUS_FACTOR);
  if (maxRadius <= 1e-6) return 0;
  const minRadius = Math.min(MIN_BEVEL_RADIUS, maxRadius);
  return Math.min(maxRadius, Math.max(minRadius, radius));
}

export function canBevelDimensions(w: number, h: number, d: number): boolean {
  return Math.min(w, h, d) >= MIN_BEVEL_DIM;
}

export function triangleCountOf(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  if (index) return index.count / 3;
  return position ? position.count / 3 : 0;
}

export function ownBevelGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  ownedGeometries.add(geometry);
  geometry.userData.fxOwnedBevel = true;
  return geometry;
}

export function disposeOwnedBevelGeometries(): void {
  for (const geometry of ownedGeometries) geometry.dispose();
  ownedGeometries.clear();
}

class GeoBuild {
  positions: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];
  private readonly lookup = new Map<string, number>();

  vertex(x: number, y: number, z: number, u = 0, v = 0): number {
    const key = `${x.toFixed(6)}|${y.toFixed(6)}|${z.toFixed(6)}`;
    const existing = this.lookup.get(key);
    if (existing !== undefined) return existing;
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.uvs.push(u, v);
    this.lookup.set(key, index);
    return index;
  }

  tri(ia: number, ib: number, ic: number): void {
    this.indices.push(ia, ib, ic);
  }

  quad(ia: number, ib: number, ic: number, id: number): void {
    const unique = new Set([ia, ib, ic, id]);
    if (unique.size < 3) return;
    if (ia === ib || ia === id) {
      this.tri(ia, ic, id === ia ? ib : id);
      if (ib !== ic && ic !== id && ib !== id) this.tri(ib, ic, id);
      return;
    }
    if (ib === ic) {
      this.tri(ia, ib, id);
      return;
    }
    if (ic === id) {
      this.tri(ia, ib, ic);
      return;
    }
    if (ia === ic) {
      this.tri(ia, ib, id);
      return;
    }
    if (ib === id) {
      this.tri(ia, ib, ic);
      return;
    }
    this.tri(ia, ib, ic);
    this.tri(ia, ic, id);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    this.orientOutward(geometry);
    return geometry;
  }

  private orientOutward(geometry: THREE.BufferGeometry): void {
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex();
    if (!position || !index) return;
    geometry.computeBoundingBox();
    const mid = new THREE.Vector3();
    geometry.boundingBox?.getCenter(mid);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const face = new THREE.Vector3();
    const center = new THREE.Vector3();
    for (let t = 0; t < index.count; t += 3) {
      const ia = index.getX(t);
      const ib = index.getX(t + 1);
      const ic = index.getX(t + 2);
      a.fromBufferAttribute(position, ia);
      b.fromBufferAttribute(position, ib);
      c.fromBufferAttribute(position, ic);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      face.crossVectors(ab, ac);
      center.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(mid);
      if (face.dot(center) < 0) {
        index.setX(t + 1, ic);
        index.setX(t + 2, ib);
      }
    }
    index.needsUpdate = true;
  }
}

function addFace(
  build: GeoBuild,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
): void {
  const ia = build.vertex(ax, ay, az, 0, 0);
  const ib = build.vertex(bx, by, bz, 1, 0);
  const ic = build.vertex(cx, cy, cz, 1, 1);
  const id = build.vertex(dx, dy, dz, 0, 1);
  build.quad(ia, ib, ic, id);
}

function buildRoundedBox(w: number, h: number, d: number, radius: number, segments: number): THREE.BufferGeometry {
  const build = new GeoBuild();
  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const r = radius;
  const ix = Math.max(0, hx - r);
  const iy = Math.max(0, hy - r);
  const iz = Math.max(0, hz - r);
  const segs = Math.max(1, Math.round(segments));

  addFace(build, hx, -iy, -iz, hx, -iy, iz, hx, iy, iz, hx, iy, -iz);
  addFace(build, -hx, -iy, iz, -hx, -iy, -iz, -hx, iy, -iz, -hx, iy, iz);
  addFace(build, -ix, hy, -iz, -ix, hy, iz, ix, hy, iz, ix, hy, -iz);
  addFace(build, -ix, -hy, iz, -ix, -hy, -iz, ix, -hy, -iz, ix, -hy, iz);
  addFace(build, -ix, -iy, hz, ix, -iy, hz, ix, iy, hz, -ix, iy, hz);
  addFace(build, ix, -iy, -hz, -ix, -iy, -hz, -ix, iy, -hz, ix, iy, -hz);

  const edgeStrip = (
    steps: number,
    point: (s: number, end: number) => [number, number, number],
  ) => {
    for (let s = 0; s < steps; s++) {
      const a = point(s, 0);
      const b = point(s, 1);
      const c = point(s + 1, 1);
      const d = point(s + 1, 0);
      addFace(build, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    }
  };

  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edgeStrip(segs, (s, end) => {
        const theta = (s / segs) * Math.PI * 0.5;
        const x = end === 0 ? -ix : ix;
        const y = sy * (iy + r * Math.cos(theta));
        const z = sz * (iz + r * Math.sin(theta));
        return [x, y, z];
      });
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      edgeStrip(segs, (s, end) => {
        const theta = (s / segs) * Math.PI * 0.5;
        const y = end === 0 ? -iy : iy;
        const x = sx * (ix + r * Math.cos(theta));
        const z = sz * (iz + r * Math.sin(theta));
        return [x, y, z];
      });
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      edgeStrip(segs, (s, end) => {
        const theta = (s / segs) * Math.PI * 0.5;
        const z = end === 0 ? -iz : iz;
        const x = sx * (ix + r * Math.cos(theta));
        const y = sy * (iy + r * Math.sin(theta));
        return [x, y, z];
      });
    }
  }

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (let i = 0; i < segs; i++) {
          for (let j = 0; j < segs; j++) {
            const corner = (ii: number, jj: number): [number, number, number] => {
              const theta = (ii / segs) * Math.PI * 0.5;
              const phi = (jj / segs) * Math.PI * 0.5;
              const nx = Math.sin(theta) * Math.cos(phi);
              const ny = Math.cos(theta);
              const nz = Math.sin(theta) * Math.sin(phi);
              return [sx * (ix + r * nx), sy * (iy + r * ny), sz * (iz + r * nz)];
            };
            const a = corner(i, j);
            const b = corner(i + 1, j);
            const c = corner(i + 1, j + 1);
            const d = corner(i, j + 1);
            addFace(build, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
          }
        }
      }
    }
  }

  return build.geometry();
}

export function bevelBox(w: number, h: number, d: number, radius: number, segments = 2): THREE.BufferGeometry {
  const width = Math.max(1e-4, w);
  const height = Math.max(1e-4, h);
  const depth = Math.max(1e-4, d);
  const r = clampBevelRadius(width, height, depth, radius);
  const segs = Math.max(1, Math.round(segments));
  const geometry = r > 1e-5 ? buildRoundedBox(width, height, depth, r, segs) : new THREE.BoxGeometry(width, height, depth);
  applyWeightedNormals(geometry);
  const triangles = triangleCountOf(geometry);
  geometry.userData.bevel = { w: width, h: height, d: depth, radius: r, segments: segs, triangles };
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
    if (face.lengthSq() < 1e-20) continue;
    for (const idx of [ia, ib, ic]) {
      accum[idx * 3] = (accum[idx * 3] ?? 0) + face.x;
      accum[idx * 3 + 1] = (accum[idx * 3 + 1] ?? 0) + face.y;
      accum[idx * 3 + 2] = (accum[idx * 3 + 2] ?? 0) + face.z;
    }
  }
  geometry.computeBoundingBox();
  const mid = new THREE.Vector3();
  geometry.boundingBox?.getCenter(mid);
  const normals = new Float32Array(position.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    let nx = accum[i * 3] ?? 0;
    let ny = accum[i * 3 + 1] ?? 0;
    let nz = accum[i * 3 + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    p.fromBufferAttribute(position, i).sub(mid);
    if (p.lengthSq() > 1e-10 && nx * p.x + ny * p.y + nz * p.z < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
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
    const span = geometry.boundingBox
      ? geometry.boundingBox.max.distanceTo(geometry.boundingBox.min)
      : 0;
    if (span < 20) {
      tmp.copy(center).sub(mid);
      if (tmp.dot(face) < -1e-3) inverted += 1;
    }
  }
  return { degenerate, inverted, triangles: triCount };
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

function meshName(mesh: THREE.Mesh): string {
  return (mesh.name || mesh.parent?.name || "").toLowerCase();
}

function ancestorHas(mesh: THREE.Object3D, test: (node: THREE.Object3D) => boolean): boolean {
  let node: THREE.Object3D | null = mesh;
  while (node) {
    if (test(node)) return true;
    node = node.parent;
  }
  return false;
}

function topGroupUnderScene(mesh: THREE.Object3D): THREE.Object3D {
  let node: THREE.Object3D = mesh;
  while (node.parent && !(node.parent as THREE.Scene).isScene) node = node.parent;
  return node;
}

export function isCarPart(mesh: THREE.Mesh): boolean {
  if (mesh.userData.fxCar) return true;
  if (ancestorHas(mesh, (node) => node.userData.kind === "car" || Boolean(node.userData.fxCar))) return true;
  const root = topGroupUnderScene(mesh);
  if (root === mesh && mesh.parent && (mesh.parent as THREE.Scene).isScene) return false;
  let found = false;
  root.traverse((object) => {
    if ((object as THREE.Mesh).userData?.fxCar) found = true;
  });
  return found;
}

function isExcludedMesh(mesh: THREE.Mesh): boolean {
  const name = meshName(mesh);
  const kind = String(mesh.userData.kind ?? "");
  if (mesh.userData.fxFacade) return true;
  if (kind === "building" || kind === "landmark" || kind === "road" || kind === "water") return true;
  const tokens = [
    "building",
    "union-station",
    "city-hall",
    "cityhall",
    "lane-mark",
    "lanemark",
    "lane_mark",
    "roads",
    "sidewalk",
    "water",
    "lake",
    "facade",
    "nathan-phillips",
    "gardiner",
    "streetcar",
    "street-sign",
    "sign-pole",
    "curbs",
    "circuit-barriers",
  ];
  return tokens.some((token) => name.includes(token));
}

export function isRibbonMesh(mesh: THREE.Mesh): "curb" | "barrier" | null {
  const name = mesh.name.toLowerCase();
  if (name === "curbs" || name.includes("curb")) return "curb";
  if (name === "circuit-barriers" || name.includes("barrier")) return "barrier";
  return null;
}

function isTrafficHead(mesh: THREE.Mesh, size: { w: number; h: number; d: number }): boolean {
  if (!(mesh as THREE.InstancedMesh).isInstancedMesh) return false;
  const dims = [size.w, size.h, size.d].sort((a, b) => a - b);
  const shortA = dims[0] ?? 0;
  const shortB = dims[1] ?? 0;
  const tall = dims[2] ?? 0;
  return Math.abs(shortA - 0.42) < 0.06 && Math.abs(shortB - 0.42) < 0.06 && Math.abs(tall - 1.15) < 0.08;
}

function isNamedProp(mesh: THREE.Mesh): boolean {
  const name = meshName(mesh);
  const kind = String(mesh.userData.kind ?? "");
  if (kind === "prop" || mesh.userData.fxProp) return true;
  return ["prop", "cone", "bollard", "hydrant", "bench", "planter", "crate", "trash", "bin"].some((token) => name.includes(token));
}

function isNearbyProp(mesh: THREE.Mesh, size: { w: number; h: number; d: number }): boolean {
  if (isExcludedMesh(mesh)) return false;
  return Math.max(size.w, size.h, size.d) < 3.2;
}

export function meshDistanceToCamera(mesh: THREE.Mesh, cameraPos: THREE.Vector3): number {
  const instanced = mesh as THREE.InstancedMesh;
  if (instanced.isInstancedMesh) {
    let best = Infinity;
    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    instanced.updateWorldMatrix(true, false);
    for (let i = 0; i < instanced.count; i++) {
      instanced.getMatrixAt(i, matrix);
      pos.setFromMatrixPosition(matrix).applyMatrix4(instanced.matrixWorld);
      best = Math.min(best, pos.distanceTo(cameraPos));
    }
    return best;
  }
  const world = new THREE.Vector3();
  mesh.getWorldPosition(world);
  return world.distanceTo(cameraPos);
}

export function shouldBevelMesh(mesh: THREE.Mesh, cameraPos: THREE.Vector3, quality: Quality): boolean {
  if (quality === "low") return false;
  if (isRibbonMesh(mesh)) return false;
  const geometry = mesh.geometry;
  if (!geometry || (geometry.type !== "BoxGeometry" && !geometry.userData.bevel)) return false;
  if (isExcludedMesh(mesh) && !isCarPart(mesh)) return false;
  const size = boxSizeOf(geometry);
  if (!size || !canBevelDimensions(size.w, size.h, size.d)) return false;
  const eligible = isCarPart(mesh) || isTrafficHead(mesh, size) || isNamedProp(mesh) || isNearbyProp(mesh, size);
  if (!eligible) return false;
  const distance = meshDistanceToCamera(mesh, cameraPos);
  if (quality === "medium" && distance > 36) return false;
  if (distance > 70) return false;
  return true;
}

interface RibbonQuad {
  ids: [number, number, number, number];
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  color: THREE.Color;
  uv: [THREE.Vector2, THREE.Vector2, THREE.Vector2, THREE.Vector2];
  normal: THREE.Vector3;
}

interface RibbonSegment {
  start: THREE.Vector3;
  end: THREE.Vector3;
  y0: number;
  y1: number;
  color: THREE.Color;
  quads: RibbonQuad[];
}

function readVec3(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number): THREE.Vector3 {
  return new THREE.Vector3(attr.getX(index), attr.getY(index), attr.getZ(index));
}

function extractRibbonQuads(geometry: THREE.BufferGeometry): RibbonQuad[] {
  const position = geometry.getAttribute("position");
  if (!position) return [];
  const color = geometry.getAttribute("color");
  const uv = geometry.getAttribute("uv");
  const normal = geometry.getAttribute("normal");
  const index = geometry.getIndex();
  const triCount = index ? index.count / 3 : position.count / 3;
  const quads: RibbonQuad[] = [];
  const read = (tri: number, corner: number): number => {
    const i = tri * 3 + corner;
    return index ? index.getX(i) : i;
  };
  for (let t = 0; t + 1 < triCount; t += 2) {
    const ids = [read(t, 0), read(t, 1), read(t, 2), read(t + 1, 0), read(t + 1, 1), read(t + 1, 2)];
    const unique: number[] = [];
    for (const id of ids) {
      if (!unique.includes(id)) unique.push(id);
    }
    if (unique.length < 4) continue;
    const ordered = unique.slice(0, 4) as [number, number, number, number];
    const corners = ordered.map((id) => readVec3(position, id)) as RibbonQuad["corners"];
    const qColor = new THREE.Color(1, 1, 1);
    if (color) qColor.setRGB(color.getX(ordered[0]!), color.getY(ordered[0]!), color.getZ(ordered[0]!));
    const qUv = ordered.map((id) => (uv ? new THREE.Vector2(uv.getX(id), uv.getY(id)) : new THREE.Vector2())) as RibbonQuad["uv"];
    const qNormal = normal ? readVec3(normal, ordered[0]!) : new THREE.Vector3(0, 0, 1);
    quads.push({ ids: ordered, corners, color: qColor, uv: qUv, normal: qNormal });
  }
  return quads;
}

function segmentFromQuad(quad: RibbonQuad): RibbonSegment | null {
  const pts = quad.corners.map((corner) => corner.clone());
  pts.sort((a, b) => a.y - b.y);
  const bottom = pts.slice(0, 2);
  const top = pts.slice(2);
  if (bottom.length < 2 || top.length < 2) return null;
  const start = bottom[0]!;
  const end = bottom[1]!;
  if (start.distanceTo(end) < 0.05) return null;
  const y0 = (bottom[0]!.y + bottom[1]!.y) * 0.5;
  const y1 = (top[0]!.y + top[1]!.y) * 0.5;
  if (y1 - y0 < MIN_BEVEL_DIM) return null;
  return {
    start: start.clone(),
    end: end.clone(),
    y0,
    y1,
    color: quad.color.clone(),
    quads: [quad],
  };
}

function almostSame(a: THREE.Vector3, b: THREE.Vector3): boolean {
  return a.distanceToSquared(b) < 0.0009;
}

function tryMerge(a: RibbonSegment, b: RibbonSegment): RibbonSegment | null {
  if (Math.abs(a.y0 - b.y0) > 0.01 || Math.abs(a.y1 - b.y1) > 0.01) return null;
  const dirA = a.end.clone().sub(a.start).setY(0);
  const dirB = b.end.clone().sub(b.start).setY(0);
  if (dirA.lengthSq() < 1e-8 || dirB.lengthSq() < 1e-8) return null;
  dirA.normalize();
  dirB.normalize();
  if (Math.abs(dirA.dot(dirB)) < 0.995) return null;
  let start = a.start;
  let end = a.end;
  if (almostSame(a.end, b.start)) {
    start = a.start;
    end = b.end;
  } else if (almostSame(a.end, b.end)) {
    start = a.start;
    end = b.start;
  } else if (almostSame(a.start, b.start)) {
    start = a.end;
    end = b.end;
  } else if (almostSame(a.start, b.end)) {
    start = a.end;
    end = b.start;
  } else {
    return null;
  }
  return {
    start: start.clone(),
    end: end.clone(),
    y0: a.y0,
    y1: a.y1,
    color: a.color.clone(),
    quads: [...a.quads, ...b.quads],
  };
}

function mergeCollinear(segments: RibbonSegment[]): RibbonSegment[] {
  const remaining = segments.slice();
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < remaining.length; i++) {
      for (let j = i + 1; j < remaining.length; j++) {
        const next = tryMerge(remaining[i]!, remaining[j]!);
        if (!next) continue;
        remaining[i] = next;
        remaining.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return remaining;
}

function segmentCenter(segment: RibbonSegment): THREE.Vector3 {
  return segment.start.clone().add(segment.end).multiplyScalar(0.5).setY((segment.y0 + segment.y1) * 0.5);
}

function segmentDistance(segment: RibbonSegment, cameraLocal: THREE.Vector3): number {
  const start = segment.start;
  const end = segment.end;
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const len2 = dx * dx + dz * dz;
  let t = 0;
  if (len2 > 1e-8) {
    t = ((cameraLocal.x - start.x) * dx + (cameraLocal.z - start.z) * dz) / len2;
    t = Math.max(0, Math.min(1, t));
  }
  const px = start.x + dx * t;
  const pz = start.z + dz * t;
  return Math.hypot(cameraLocal.x - px, cameraLocal.z - pz);
}

function outwardForSegment(segment: RibbonSegment, all: RibbonSegment[]): THREE.Vector3 {
  const dir = segment.end.clone().sub(segment.start).setY(0);
  const len = dir.length() || 1;
  dir.multiplyScalar(1 / len);
  const left = new THREE.Vector3(-dir.z, 0, dir.x);
  const mid = segmentCenter(segment);
  let best: RibbonSegment | null = null;
  let bestDist = Infinity;
  for (const other of all) {
    if (other === segment) continue;
    const otherDir = other.end.clone().sub(other.start).setY(0);
    if (otherDir.lengthSq() < 1e-8) continue;
    otherDir.normalize();
    if (Math.abs(otherDir.dot(dir)) < 0.85) continue;
    const delta = segmentCenter(other).sub(mid);
    delta.y = 0;
    const dist = delta.length();
    if (dist < 2.4 || dist > 28) continue;
    const along = Math.abs(delta.dot(left));
    if (along < dist * 0.65) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = other;
    }
  }
  if (best) {
    const away = mid.clone().sub(segmentCenter(best)).setY(0);
    if (away.lengthSq() > 1e-8) return away.normalize();
  }
  const face = segment.quads[0]?.normal.clone().setY(0) ?? left.clone();
  if (face.lengthSq() < 1e-8) return left;
  face.normalize();
  return face;
}

function transformBevel(
  geometry: THREE.BufferGeometry,
  origin: THREE.Vector3,
  xAxis: THREE.Vector3,
  yAxis: THREE.Vector3,
  zAxis: THREE.Vector3,
  color: THREE.Color | null,
): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const nextPos = new Float32Array(position.count * 3);
  const nextNrm = new Float32Array(position.count * 3);
  const local = new THREE.Vector3();
  const world = new THREE.Vector3();
  const n = new THREE.Vector3();
  const wn = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    local.fromBufferAttribute(position, i);
    world.copy(origin).addScaledVector(xAxis, local.x).addScaledVector(yAxis, local.y).addScaledVector(zAxis, local.z);
    nextPos[i * 3] = world.x;
    nextPos[i * 3 + 1] = world.y;
    nextPos[i * 3 + 2] = world.z;
    if (normal) {
      n.fromBufferAttribute(normal, i);
      wn.set(0, 0, 0).addScaledVector(xAxis, n.x).addScaledVector(yAxis, n.y).addScaledVector(zAxis, n.z).normalize();
      nextNrm[i * 3] = wn.x;
      nextNrm[i * 3 + 1] = wn.y;
      nextNrm[i * 3 + 2] = wn.z;
    }
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(nextPos, 3));
  if (normal) geometry.setAttribute("normal", new THREE.BufferAttribute(nextNrm, 3));
  if (color) {
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function bevelRibbonSegment(
  length: number,
  height: number,
  thickness: number,
  radius: number,
  segments: number,
): THREE.BufferGeometry {
  return bevelBox(Math.max(length, 0.05), height, thickness, radius, segments);
}

function solidFromSegment(
  segment: RibbonSegment,
  outward: THREE.Vector3,
  thickness: number,
  radius: number,
  segments: number,
  withColor: boolean,
): THREE.BufferGeometry {
  // Running each stone into its neighbour hides the rounded ends, which would leave a notch at every joint.
  const length = segment.start.distanceTo(segment.end) + radius * 2;
  const height = segment.y1 - segment.y0;
  const geometry = bevelRibbonSegment(length, height, thickness, radius, segments);
  const xAxis = segment.end.clone().sub(segment.start).setY(0).normalize();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const zAxis = outward.clone().setY(0).normalize();
  if (xAxis.clone().cross(yAxis).dot(zAxis) < 0) zAxis.negate();
  const origin = segmentCenter(segment).addScaledVector(zAxis, thickness * 0.5);
  return transformBevel(geometry, origin, xAxis, yAxis, zAxis, withColor ? segment.color : null);
}

class MergeBuild {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  hasColor = false;
  hasUv = false;
  hasNormal = false;

  append(geometry: THREE.BufferGeometry): void {
    const position = geometry.getAttribute("position");
    if (!position) return;
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const color = geometry.getAttribute("color");
    const index = geometry.getIndex();
    const base = this.positions.length / 3;
    if (color) this.hasColor = true;
    if (uv) this.hasUv = true;
    if (normal) this.hasNormal = true;
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      if (normal) this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      else this.normals.push(0, 1, 0);
      if (uv) this.uvs.push(uv.getX(i), uv.getY(i));
      else this.uvs.push(0, 0);
      if (color) this.colors.push(color.getX(i), color.getY(i), color.getZ(i));
      else this.colors.push(1, 1, 1);
    }
    const triCount = index ? index.count / 3 : position.count / 3;
    for (let t = 0; t < triCount; t++) {
      const ia = index ? index.getX(t * 3) : t * 3;
      const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      this.indices.push(base + ia, base + ib, base + ic);
    }
  }

  appendSourceTriangles(source: THREE.BufferGeometry, skipVertices: Set<number>): void {
    const position = source.getAttribute("position");
    if (!position) return;
    const normal = source.getAttribute("normal");
    const uv = source.getAttribute("uv");
    const color = source.getAttribute("color");
    const index = source.getIndex();
    const triCount = index ? index.count / 3 : position.count / 3;
    const remap = new Map<number, number>();
    const take = (id: number): number => {
      const existing = remap.get(id);
      if (existing !== undefined) return existing;
      const next = this.positions.length / 3;
      this.positions.push(position.getX(id), position.getY(id), position.getZ(id));
      if (normal) this.normals.push(normal.getX(id), normal.getY(id), normal.getZ(id));
      else this.normals.push(0, 1, 0);
      if (uv) this.uvs.push(uv.getX(id), uv.getY(id));
      else this.uvs.push(0, 0);
      if (color) this.colors.push(color.getX(id), color.getY(id), color.getZ(id));
      else this.colors.push(1, 1, 1);
      remap.set(id, next);
      return next;
    };
    if (color) this.hasColor = true;
    if (uv) this.hasUv = true;
    if (normal) this.hasNormal = true;
    for (let t = 0; t < triCount; t++) {
      const ia = index ? index.getX(t * 3) : t * 3;
      const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      if (skipVertices.has(ia) || skipVertices.has(ib) || skipVertices.has(ic)) continue;
      this.indices.push(take(ia), take(ib), take(ic));
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    if (this.hasNormal) geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    if (this.hasUv) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.hasColor) geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export interface RibbonRebuild {
  geometry: THREE.BufferGeometry;
  rebuilt: number;
  addedTriangles: number;
}

export function rebuildNearbyRibbon(
  source: THREE.BufferGeometry,
  cameraLocal: THREE.Vector3,
  quality: Quality,
  kind: "curb" | "barrier",
): RibbonRebuild | null {
  if (quality === "low") return null;
  const quads = extractRibbonQuads(source);
  if (quads.length === 0) return null;
  const rawSegments = quads.map(segmentFromQuad).filter((segment): segment is RibbonSegment => Boolean(segment));
  if (rawSegments.length === 0) return null;
  const nearbyLimit = ribbonNearbyDistance(quality);
  const thickness = kind === "curb" ? CURB_THICKNESS : BARRIER_THICKNESS;
  const radius = kind === "curb" ? CURB_BEVEL_RADIUS : BARRIER_BEVEL_RADIUS;
  const segs = ribbonBevelSegments(quality);
  const withColor = Boolean(source.getAttribute("color"));
  const nearbyRaw = rawSegments.filter((segment) => segmentDistance(segment, cameraLocal) <= nearbyLimit);
  if (nearbyRaw.length === 0) return null;
  const segments = mergeCollinear(nearbyRaw);
  const ranked = segments
    .map((segment) => ({ segment, distance: segmentDistance(segment, cameraLocal) }))
    .sort((a, b) => a.distance - b.distance);

  const nearby: RibbonSegment[] = [];
  let added = 0;
  const sourceTriangles = triangleCountOf(source);
  for (const item of ranked) {
    if (item.distance > nearbyLimit) continue;
    const length = item.segment.start.distanceTo(item.segment.end);
    const height = item.segment.y1 - item.segment.y0;
    if (!canBevelDimensions(length, height, thickness)) continue;
    const preview = bevelRibbonSegment(length, height, thickness, radius, segs);
    const solidTris = triangleCountOf(preview);
    preview.dispose();
    const originalTris = item.segment.quads.length * 2;
    const nextAdded = added + Math.max(0, solidTris - originalTris);
    if (quality === "high" && nextAdded > NEARBY_CURB_TRIANGLE_BUDGET) break;
    nearby.push(item.segment);
    added = nextAdded;
  }
  if (nearby.length === 0) return null;

  const skipVertices = new Set<number>();
  for (const segment of nearby) {
    for (const quad of segment.quads) {
      for (const id of quad.ids) skipVertices.add(id);
    }
  }

  const merge = new MergeBuild();
  merge.appendSourceTriangles(source, skipVertices);
  for (const segment of nearby) {
    const outward = outwardForSegment(segment, rawSegments);
    const solid = solidFromSegment(segment, outward, thickness, radius, segs, withColor);
    merge.append(solid);
    solid.dispose();
  }
  const geometry = merge.geometry();
  const addedTriangles = Math.max(0, triangleCountOf(geometry) - sourceTriangles);
  return { geometry, rebuilt: nearby.length, addedTriangles };
}

export function bevelCurbSegment(length = 4, height = 0.12, segments = 2): THREE.BufferGeometry {
  return bevelRibbonSegment(length, height, CURB_THICKNESS, CURB_BEVEL_RADIUS, segments);
}

export function bevelBarrierSegment(length = 4, height = 1.15, segments = 2): THREE.BufferGeometry {
  return bevelRibbonSegment(length, height, BARRIER_THICKNESS, BARRIER_BEVEL_RADIUS, segments);
}
