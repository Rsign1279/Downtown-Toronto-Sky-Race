import type * as THREE from "three";
import type { SurfacesContext } from "./types";

const ROAD_NAMES = new Set(["roads", "sidewalks", "curbs"]);

export function findRoadGeometry(ctx: SurfacesContext): THREE.BufferGeometry | null {
  let found: THREE.BufferGeometry | null = null;
  const roots: THREE.Object3D[] = [];
  if (ctx.city) roots.push(ctx.city);
  roots.push(ctx.scene);
  for (const root of roots) {
    root.traverse((object) => {
      if (found) return;
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const surface = mesh.userData.surface || mesh.userData.kind;
      if (surface === "asphalt" || surface === "road" || ROAD_NAMES.has(mesh.name)) {
        found = mesh.geometry;
      }
    });
    if (found) break;
  }
  return found;
}

/** Clone city road geometry so overlay dispose never frees the live city mesh. */
export function createOverlayGeometry(ctx: SurfacesContext, THREE: typeof import("three")): THREE.BufferGeometry {
  const source = findRoadGeometry(ctx);
  if (source) return source.clone();
  const plane = new THREE.PlaneGeometry(2000, 2000);
  plane.rotateX(-Math.PI / 2);
  return plane;
}
