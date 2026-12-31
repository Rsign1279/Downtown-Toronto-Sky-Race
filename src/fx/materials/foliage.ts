import * as THREE from "three";
import { CITY } from "../../world/cityData";
import type { Quality } from "./types";

const FOLIAGE_NAME = "fx-foliage";

function leafTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = "rgba(92, 64, 42, 1)";
  ctx.fillRect(0, 236, 256, 20);
  for (let i = 0; i < 90; i++) {
    const x = 28 + ((i * 47) % 200);
    const y = 18 + ((i * 29) % 210);
    const rx = 10 + (i % 7);
    const ry = 16 + (i % 9);
    ctx.fillStyle = i % 3 === 0 ? "rgba(78, 128, 52, 0.95)" : i % 3 === 1 ? "rgba(112, 148, 62, 0.92)" : "rgba(58, 104, 44, 0.94)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, (i % 5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function canopyGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const addPlane = (yaw: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const corners = [
      [-2.3, 1.5, 0],
      [2.3, 1.5, 0],
      [2.3, 5.6, 0],
      [-2.3, 5.6, 0],
    ];
    const quad = [0, 1, 2, 0, 2, 3];
    for (const index of quad) {
      const corner = corners[index]!;
      const x = corner[0]!;
      const y = corner[1]!;
      positions.push(x * c, y, x * s);
      normals.push(s, 0.15, c);
      uvs.push(index === 0 || index === 3 ? 0 : 1, index < 2 ? 0 : 1);
    }
  };
  addPlane(0);
  addPlane(Math.PI / 2);
  addPlane(Math.PI / 4);
  addPlane(-Math.PI / 4);
  const trunk = [
    [-0.16, 0, -0.16],
    [0.16, 0, -0.16],
    [0.16, 1.7, -0.16],
    [-0.16, 1.7, -0.16],
    [-0.16, 0, 0.16],
    [0.16, 0, 0.16],
    [0.16, 1.7, 0.16],
    [-0.16, 1.7, 0.16],
  ];
  const faces = [
    [0, 1, 2, 3],
    [5, 4, 7, 6],
    [4, 0, 3, 7],
    [1, 5, 6, 2],
  ];
  for (const face of faces) {
    const ids = [face[0]!, face[1]!, face[2]!, face[0]!, face[2]!, face[3]!];
    for (const id of ids) {
      const p = trunk[id]!;
      positions.push(p[0]!, p[1]!, p[2]!);
      normals.push(0, 1, 0);
      uvs.push(0.5, 0.96);
    }
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
}

function treeBudget(quality: Quality): number {
  if (quality === "low") return 400;
  if (quality === "medium") return 900;
  return 1600;
}

export function sceneHasFoliage(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((object) => {
    if (found) return;
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === FOLIAGE_NAME || mesh.userData.surface === "foliage" || mesh.userData.kind === "vegetation") found = true;
  });
  return found;
}

export function ensureFoliage(root: THREE.Object3D, quality: Quality, focusX = -1200, focusZ = -340): number {
  if (sceneHasFoliage(root)) return 0;
  const map = leafTexture();
  if (!map) return 0;
  const spots: Array<{ x: number; z: number; scale: number; yaw: number; dist: number }> = [];
  const limit = treeBudget(quality);
  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const ax = road.pts[i]!;
      const az = road.pts[i + 1]!;
      const bx = road.pts[i + 2]!;
      const bz = road.pts[i + 3]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 8) continue;
      const steps = Math.max(1, Math.floor(len / 16));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const side = s % 2 === 0 ? 1 : -1;
        const nx = (-dz / len) * side;
        const nz = (dx / len) * side;
        const offset = road.width * 0.5 + 3.4;
        const x = ax + dx * t + nx * offset;
        const z = az + dz * t + nz * offset;
        spots.push({
          x,
          z,
          scale: 0.85 + ((s + road.id) % 5) * 0.08,
          yaw: Math.atan2(dx, dz) + side * 0.4,
          dist: (x - focusX) * (x - focusX) + (z - focusZ) * (z - focusZ),
        });
      }
    }
  }
  spots.sort((a, b) => a.dist - b.dist);
  const near = spots.filter((spot) => spot.dist < 420 * 420);
  const chosen = (near.length >= Math.min(limit, 80) ? near : spots).slice(0, limit);
  spots.length = 0;
  spots.push(...chosen);
  if (!spots.length) return 0;
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    alphaTest: 0.35,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
  });
  const mesh = new THREE.InstancedMesh(canopyGeometry(), material, spots.length);
  mesh.name = FOLIAGE_NAME;
  mesh.userData.surface = "foliage";
  mesh.userData.kind = "vegetation";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  spots.forEach((spot, index) => {
    position.set(spot.x, 0.2, spot.z);
    quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.yaw);
    scale.setScalar(spot.scale);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(index, matrix);
    color.setHSL(0.27 + (index % 5) * 0.012, 0.42, 0.28 + (index % 4) * 0.03);
    mesh.setColorAt(index, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  root.add(mesh);
  return spots.length;
}

export function disposeFoliage(root: THREE.Object3D): void {
  const mesh = root.getObjectByName(FOLIAGE_NAME) as THREE.InstancedMesh | undefined;
  if (!mesh) return;
  root.remove(mesh);
  mesh.geometry.dispose();
  const material = mesh.material as THREE.MeshStandardMaterial;
  material.map?.dispose();
  material.dispose();
}
