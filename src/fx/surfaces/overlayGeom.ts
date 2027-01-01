import type * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { SurfacesContext } from "./types";

const ROAD_NAMES = new Set(["roads", "sidewalks", "curbs"]);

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
  return mergeMeshes(collectNamedMeshes(ctx, new Set(names)), THREE);
}

/** Clone city road, sidewalk, and curb geometry so overlay dispose never frees the live city mesh. */
export function createOverlayGeometry(ctx: SurfacesContext, THREE: typeof import("three")): THREE.BufferGeometry {
  const meshes = collectRoadMeshes(ctx);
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
