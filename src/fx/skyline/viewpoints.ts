import * as THREE from "three";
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
  return { position, target, fov: a.fov + (b.fov - a.fov) * blend, viewpoint: a };
}

export { VIEWPOINTS };
