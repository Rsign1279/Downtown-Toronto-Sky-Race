import * as THREE from "three";
import { clearanceHeightAt } from "./clearance";
import { VIEWPOINTS } from "./data";
import type { Viewpoint } from "./types";

export function viewpointById(id: string): Viewpoint {
  const found = VIEWPOINTS.find((item) => item.id === id);
  if (!found) throw new Error(`Missing viewpoint ${id}`);
  return found;
}

export function applyViewpoint(camera: THREE.PerspectiveCamera, viewpoint: Viewpoint): void {
  camera.position.set(viewpoint.position[0], viewpoint.position[1], viewpoint.position[2]);
  camera.lookAt(viewpoint.target[0], viewpoint.target[1], viewpoint.target[2]);
  camera.fov = viewpoint.fov;
  camera.updateProjectionMatrix();
  alignNorthPhoto(camera, viewpoint.position[2], viewpoint.target[2]);
}

// The city projection is +x east, +z north and is not mirrored.
// A Three.js camera looking north puts west on the right, and looking south puts west on the left.
// Both are opposite a real photo, so every reference viewpoint flips the projection.
export function alignNorthPhoto(camera: THREE.PerspectiveCamera, fromZ: number, toZ: number): void {
  camera.updateProjectionMatrix();
  void fromZ;
  void toZ;
  camera.projectionMatrix.elements[0] *= -1;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

export function northPhotoMirrored(fromZ: number, toZ: number): boolean {
  void fromZ;
  void toZ;
  return true;
}

const SIDE_KEY = "skylinePrevSide";

// Flipping the projection reverses screen winding. Three.js only corrects winding for
// negative object scales. DoubleSide then lights the back face, which washes glass to the sky colour.
// BackSide draws the reversed exterior and keeps the authored outward normals.
export function syncMirroredSides(root: THREE.Object3D, mirrored: boolean): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      if (mirrored) {
        if (material.userData[SIDE_KEY] === undefined) material.userData[SIDE_KEY] = material.side;
        const authored = material.userData[SIDE_KEY] as THREE.Side;
        material.side = authored === THREE.DoubleSide ? THREE.DoubleSide : authored === THREE.BackSide ? THREE.FrontSide : THREE.BackSide;
      } else if (material.userData[SIDE_KEY] !== undefined) {
        material.side = material.userData[SIDE_KEY] as THREE.Side;
        delete material.userData[SIDE_KEY];
      }
    }
  });
}

export function flyoverPose(time: number): { position: THREE.Vector3; target: THREE.Vector3; fov: number; viewpoint: Viewpoint } {
  const count = VIEWPOINTS.length;
  const cycle = 9;
  const t = ((time % (count * cycle)) + count * cycle) % (count * cycle);
  const index = Math.floor(t / cycle);
  const next = (index + 1) % count;
  const local = (t % cycle) / cycle;
  const blend = local * local * (3 - 2 * local);
  const a = VIEWPOINTS[index]!;
  const b = VIEWPOINTS[next]!;
  const position = new THREE.Vector3().fromArray(a.position).lerp(new THREE.Vector3().fromArray(b.position), blend);
  const target = new THREE.Vector3().fromArray(a.target).lerp(new THREE.Vector3().fromArray(b.target), blend);
  const need = clearanceHeightAt(position.x, position.z, 8);
  const arc = Math.sin(Math.PI * local);
  position.y = Math.max(position.y, 6, need + 10 * arc);
  return { position, target, fov: a.fov + (b.fov - a.fov) * blend, viewpoint: a };
}

export { VIEWPOINTS };
