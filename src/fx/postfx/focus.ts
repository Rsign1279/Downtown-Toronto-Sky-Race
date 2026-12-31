import * as THREE from "three";
import { finiteOr } from "./math";

export interface FocusQuery {
  cameraMode: string;
  inMenu: boolean;
  inReplay: boolean;
}

const CLOSE_CAMERAS = new Set(["cockpit", "hood", "bumper"]);

export function defaultFocusDistance(camera: THREE.PerspectiveCamera, query: FocusQuery): number {
  const mode = query.cameraMode;
  if (mode === "overhead") return Math.max(40, finiteOr(camera.position.y, 420));
  if (mode === "chase") return 8.6;
  if (CLOSE_CAMERAS.has(mode)) return 14;
  if (query.inMenu) return 9.5;
  if (query.inReplay) return 8.6;
  return 12;
}

function materialMetalness(material: THREE.Material | THREE.Material[] | undefined): number {
  if (!material) return 0;
  const list = Array.isArray(material) ? material : [material];
  let peak = 0;
  for (const entry of list) {
    const metal = (entry as THREE.MeshStandardMaterial).metalness;
    if (typeof metal === "number" && Number.isFinite(metal)) peak = Math.max(peak, metal);
  }
  return peak;
}

function materialLooksLikeGlass(material: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!material) return false;
  const list = Array.isArray(material) ? material : [material];
  for (const entry of list) {
    const std = entry as THREE.MeshStandardMaterial;
    if (std.transparent && typeof std.opacity === "number" && std.opacity < 0.95) return true;
  }
  return false;
}

export function isTaggedCar(object: THREE.Object3D): boolean {
  return object.userData?.kind === "car";
}

export function isPlayerTagged(object: THREE.Object3D): boolean {
  const data = object.userData ?? {};
  return data.player === true || data.role === "player" || data.control === "player";
}

export function carLikeScore(group: THREE.Object3D): number {
  let wheelGroups = 0;
  let meshChildren = 0;
  let metalMeshes = 0;
  let glass = false;
  for (const child of group.children) {
    const nested = child as THREE.Group;
    if (nested.isGroup) {
      let nestedMeshes = 0;
      for (const part of nested.children) {
        if ((part as THREE.Mesh).isMesh) nestedMeshes += 1;
      }
      if (nestedMeshes >= 2) wheelGroups += 1;
      continue;
    }
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    meshChildren += 1;
    if (materialMetalness(mesh.material) >= 0.5) metalMeshes += 1;
    if (materialLooksLikeGlass(mesh.material)) glass = true;
  }
  if (wheelGroups >= 3 && metalMeshes >= 1 && meshChildren >= 6) return 3;
  if (wheelGroups >= 4 && metalMeshes >= 1) return 3;
  if (meshChildren >= 8 && metalMeshes >= 1 && glass) return 2;
  if (meshChildren >= 8 && metalMeshes >= 1) return 1;
  return 0;
}

function worldDistance(camera: THREE.PerspectiveCamera, object: THREE.Object3D): number {
  const point = new THREE.Vector3();
  object.getWorldPosition(point);
  const dist = camera.position.distanceTo(point);
  return Number.isFinite(dist) ? dist : Number.POSITIVE_INFINITY;
}

function carInFront(camera: THREE.PerspectiveCamera, object: THREE.Object3D): boolean {
  const point = new THREE.Vector3();
  object.getWorldPosition(point);
  const toSubject = point.clone().sub(camera.position);
  if (toSubject.lengthSq() < 1e-6) return false;
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  if (toSubject.dot(forward) <= 0.35) return false;
  const projected = point.project(camera);
  return Math.abs(projected.x) < 1.45 && Math.abs(projected.y) < 1.45 && projected.z < 1;
}

function carNearCenter(camera: THREE.PerspectiveCamera, object: THREE.Object3D): boolean {
  const point = new THREE.Vector3();
  object.getWorldPosition(point);
  const projected = point.project(camera);
  return Math.abs(projected.x) < 0.55 && Math.abs(projected.y) < 0.72 && projected.z < 1;
}

function castFocusRay(subjects: THREE.Object3D[], camera: THREE.PerspectiveCamera, x: number, y: number): number | null {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
  raycaster.near = Math.max(camera.near, 0.2);
  raycaster.far = Math.min(Math.max(camera.far, 8), 2400);
  const hits = raycaster.intersectObjects(subjects, false);
  for (const hit of hits) {
    if (!hit.object.visible) continue;
    if (hit.distance > camera.near + 0.35 && Number.isFinite(hit.distance)) return hit.distance;
  }
  return null;
}

function viewFocusDistance(scene: THREE.Scene, camera: THREE.PerspectiveCamera): number | null {
  camera.updateMatrixWorld();
  const samples: Array<[number, number]> = [
    [0, -0.04],
    [0, 0.14],
    [0, -0.2],
    [-0.32, -0.04],
    [0.32, -0.04],
  ];
  // Raycaster traverses hidden LODs and instanced props unless filtered first.
  const subjects: THREE.Object3D[] = [];
  scene.traverseVisible((object) => {
    if ((object as THREE.Mesh).isMesh) subjects.push(object);
  });
  const hits: number[] = [];
  for (const [x, y] of samples) {
    const distance = castFocusRay(subjects, camera, x, y);
    if (distance != null) hits.push(distance);
  }
  if (hits.length > 0) {
    hits.sort((a, b) => a - b);
    return hits[Math.floor(hits.length / 2)] ?? hits[0] ?? null;
  }
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  if (forward.y < -0.03) {
    const travel = (0.4 - camera.position.y) / forward.y;
    if (travel > 2 && Number.isFinite(travel)) return travel;
  }
  return null;
}

function collectTaggedCars(scene: THREE.Scene): THREE.Object3D[] {
  const tagged: THREE.Object3D[] = [];
  scene.traverseVisible((object) => {
    // Instanced traffic sits at the world origin, not at any one vehicle.
    if (isTaggedCar(object) && !(object as THREE.InstancedMesh).isInstancedMesh) tagged.push(object);
  });
  return tagged;
}

function collectCarLike(scene: THREE.Scene): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  scene.traverseVisible((object) => {
    if (carLikeScore(object) >= 2) found.push(object);
  });
  return found;
}

function pickSubject(camera: THREE.PerspectiveCamera, candidates: THREE.Object3D[]): THREE.Object3D | null {
  if (candidates.length === 0) return null;
  const visible = candidates.filter((candidate) => carInFront(camera, candidate));
  if (visible.length === 0) return null;
  const players = visible.filter(isPlayerTagged);
  const pool = players.length > 0 ? players : visible;
  let best: THREE.Object3D | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of pool) {
    const dist = worldDistance(camera, candidate);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

function adjustedFocus(distance: number, camera: THREE.PerspectiveCamera, query: FocusQuery): number {
  let focus = distance;
  if (CLOSE_CAMERAS.has(query.cameraMode)) focus = Math.max(focus, 12);
  if (query.cameraMode === "overhead" || camera.position.y > 80) {
    focus = Math.max(focus, finiteOr(camera.position.y, focus) * 0.92);
  }
  if (query.inMenu) focus = Math.max(focus, 8);
  const far = Math.max(finiteOr(camera.far, 4200), 8);
  return Math.min(Math.max(focus, 1.2), far * 0.5);
}

export interface FocusEstimate {
  distance: number;
  scenic: boolean;
}

export function estimateFocus(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  query: FocusQuery,
): FocusEstimate {
  camera.updateMatrixWorld();
  if (query.cameraMode === "overhead" || camera.position.y > 80) {
    const tagged = collectTaggedCars(scene);
    const subject = pickSubject(camera, tagged.length > 0 ? tagged : collectCarLike(scene));
    const carDist = subject ? worldDistance(camera, subject) : Number.POSITIVE_INFINITY;
    const heightFocus = Math.max(40, finiteOr(camera.position.y, 420) * 0.92);
    const focus = Number.isFinite(carDist) ? Math.max(carDist, heightFocus) : heightFocus;
    return { distance: adjustedFocus(focus, camera, query), scenic: true };
  }
  const tagged = collectTaggedCars(scene);
  const subject = pickSubject(camera, tagged.length > 0 ? tagged : collectCarLike(scene));
  if (subject) {
    const dist = worldDistance(camera, subject);
    if (Number.isFinite(dist) && dist > 0.05) {
      if (query.inMenu || query.inReplay) {
        return { distance: adjustedFocus(dist, camera, query), scenic: false };
      }
      if (carNearCenter(camera, subject) && dist < 36) {
        return { distance: adjustedFocus(dist, camera, query), scenic: false };
      }
    }
  }
  const view = viewFocusDistance(scene, camera);
  if (subject) {
    const dist = worldDistance(camera, subject);
    if (Number.isFinite(dist) && dist > 0.05 && carNearCenter(camera, subject)) {
      const viewHitsCarBody = view != null && Math.abs(view - dist) < 8;
      const carInFrontOfView = view == null || dist <= view + 6 || viewHitsCarBody;
      if (carInFrontOfView) {
        return { distance: adjustedFocus(dist, camera, query), scenic: false };
      }
    }
  }
  if (view != null) return { distance: adjustedFocus(view, camera, query), scenic: true };
  if ((query.cameraMode === "chase" || CLOSE_CAMERAS.has(query.cameraMode)) && !query.inMenu && !query.inReplay) {
    return { distance: adjustedFocus(defaultFocusDistance(camera, query), camera, query), scenic: false };
  }
  return {
    distance: adjustedFocus(Math.max(48, finiteOr(camera.position.y, 48) * 1.35), camera, query),
    scenic: true,
  };
}

export function estimateFocusDistance(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  query: FocusQuery,
): number {
  return estimateFocus(scene, camera, query).distance;
}
