import type * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { SurfacesContext } from "./types";

const ROAD_NAMES = new Set(["roads", "sidewalks", "curbs"]);

/** Keep overlay meshes out of the lighting shadow scan so they are not redrawn into cascade maps. */
export function markContactOverlay(mesh: THREE.Object3D): void {
  mesh.userData.kind = "contact";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
}

function isRoadSurface(mesh: THREE.Mesh): boolean {
  if (ROAD_NAMES.has(mesh.name)) return true;
  const surface = mesh.userData.surface;
  const kind = mesh.userData.kind;
  return kind === "road" && (surface === "asphalt" || surface === "concrete");
}

function collectRoadMeshes(ctx: SurfacesContext): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  const seen = new Set<string>();
  const roots: THREE.Object3D[] = [];
  if (ctx.city) roots.push(ctx.city);
  roots.push(ctx.scene);
  for (const root of roots) {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || seen.has(mesh.uuid)) return;
      if (!isRoadSurface(mesh)) return;
      seen.add(mesh.uuid);
      found.push(mesh);
    });
  }
  return found;
}

function normalizePart(source: THREE.BufferGeometry, matrixWorld: THREE.Matrix4, THREE: typeof import("three")): THREE.BufferGeometry {
  const cloned = source.clone();
  cloned.applyMatrix4(matrixWorld);
  const position = cloned.getAttribute("position");
  const normal = cloned.getAttribute("normal");
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", position.clone());
  if (normal) geometry.setAttribute("normal", normal.clone());
  else geometry.computeVertexNormals();
  const index = cloned.getIndex();
  if (index) geometry.setIndex(index.clone());
  cloned.dispose();
  return geometry;
}

export function findRoadGeometry(ctx: SurfacesContext): THREE.BufferGeometry | null {
  const meshes = collectRoadMeshes(ctx);
  return meshes[0]?.geometry ?? null;
}

function collectNamedMeshes(ctx: SurfacesContext, names: Set<string>): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  const seen = new Set<string>();
  const roots: THREE.Object3D[] = [];
  if (ctx.city) roots.push(ctx.city);
  roots.push(ctx.scene);
  for (const root of roots) {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || seen.has(mesh.uuid)) return;
      if (!names.has(mesh.name)) return;
      seen.add(mesh.uuid);
      found.push(mesh);
    });
  }
  return found;
}

function mergeMeshes(meshes: THREE.Mesh[], THREE: typeof import("three")): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    parts.push(normalizePart(mesh.geometry, mesh.matrixWorld, THREE));
  }
  if (parts.length === 1) return parts[0]!;
  if (parts.length > 1) {
    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    if (merged) return merged;
  }
  const plane = new THREE.PlaneGeometry(2000, 2000);
  plane.rotateX(-Math.PI / 2);
  return plane;
}

/** Clone only the named city meshes so road, sidewalk, and curb overlays can use different masks. */
export function createNamedOverlayGeometry(
  ctx: SurfacesContext,
  THREE: typeof import("three"),
  names: string[],
): THREE.BufferGeometry {
  const geometry = mergeMeshes(collectNamedMeshes(ctx, new Set(names)), THREE);
  clipOverlayGeometry(geometry, 0, 0, 130);
  return geometry;
}

interface OverlayWindow {
  source: Uint32Array;
  centroids: Float32Array;
  lastX: number;
  lastZ: number;
  radius: number;
}

function triangleSource(geometry: THREE.BufferGeometry): Uint32Array {
  const index = geometry.getIndex();
  if (index) return Uint32Array.from(index.array as ArrayLike<number>);
  const count = geometry.getAttribute("position").count;
  const source = new Uint32Array(count);
  for (let i = 0; i < count; i++) source[i] = i;
  return source;
}

function triangleCentroids(geometry: THREE.BufferGeometry, source: Uint32Array): Float32Array {
  const position = geometry.getAttribute("position");
  const triangles = Math.floor(source.length / 3);
  const centroids = new Float32Array(triangles * 2);
  for (let t = 0; t < triangles; t++) {
    const a = source[t * 3]!;
    const b = source[t * 3 + 1]!;
    const c = source[t * 3 + 2]!;
    centroids[t * 2] = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
    centroids[t * 2 + 1] = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
  }
  return centroids;
}

/** Keep only road triangles near the camera so distant city roads are not shaded by every overlay. */
export function clipOverlayGeometry(
  geometry: THREE.BufferGeometry,
  x: number,
  z: number,
  radius = 130,
): void {
  let windowState = geometry.userData.overlayWindow as OverlayWindow | undefined;
  if (!windowState) {
    const source = triangleSource(geometry);
    windowState = {
      source,
      centroids: triangleCentroids(geometry, source),
      lastX: Number.POSITIVE_INFINITY,
      lastZ: Number.POSITIVE_INFINITY,
      radius,
    };
    geometry.userData.overlayWindow = windowState;
  }
  if (Math.hypot(x - windowState.lastX, z - windowState.lastZ) < 12 && windowState.radius === radius) return;
  windowState.lastX = x;
  windowState.lastZ = z;
  windowState.radius = radius;
  const kept: number[] = [];
  const radiusSq = radius * radius;
  const triangles = windowState.centroids.length / 2;
  for (let t = 0; t < triangles; t++) {
    const dx = windowState.centroids[t * 2]! - x;
    const dz = windowState.centroids[t * 2 + 1]! - z;
    if (dx * dx + dz * dz > radiusSq) continue;
    kept.push(windowState.source[t * 3]!, windowState.source[t * 3 + 1]!, windowState.source[t * 3 + 2]!);
  }
  geometry.setIndex(kept);
  geometry.computeBoundingSphere();
}

/** Clone city road, sidewalk, and curb geometry so overlay dispose never frees the live city mesh. */
export function createOverlayGeometry(ctx: SurfacesContext, THREE: typeof import("three")): THREE.BufferGeometry {
  const meshes = collectRoadMeshes(ctx);
  const parts: THREE.BufferGeometry[] = [];
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    parts.push(normalizePart(mesh.geometry, mesh.matrixWorld, THREE));
  }
  let geometry: THREE.BufferGeometry;
  if (parts.length === 1) geometry = parts[0]!;
  else if (parts.length > 1) {
    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    geometry = merged ?? parts[0]!;
  } else {
    const plane = new THREE.PlaneGeometry(2000, 2000);
    plane.rotateX(-Math.PI / 2);
    geometry = plane;
  }
  clipOverlayGeometry(geometry, 0, 0, 130);
  return geometry;
}
