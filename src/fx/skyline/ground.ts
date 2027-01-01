import * as THREE from "three";
import { tag } from "./geom";
import { lakeOutline, LAKE_REACH } from "./islandData";
import { buildIslands, type Clearing } from "./islands";
import type { SkylineQuality } from "./types";

const GROUND_SIZE = 18000;
const GROUND_Y = -0.12;
const BLOCK_M = 92;

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function urbanTone(ix: number, iz: number): [number, number, number] {
  const h = hash2(ix, iz);
  const h2 = hash2(ix + 19, iz - 7);
  const park = hash2(Math.floor(ix / 4), Math.floor(iz / 4)) > 0.82;
  const asphalt: [number, number, number] = [0.33, 0.34, 0.35];
  const concrete: [number, number, number] = [0.50, 0.49, 0.46];
  const plaza: [number, number, number] = [0.46, 0.47, 0.44];
  const lot: [number, number, number] = [0.40, 0.41, 0.39];
  const lawn: [number, number, number] = [0.34, 0.42, 0.30];
  const base = park ? lawn : h < 0.28 ? asphalt : h < 0.58 ? concrete : h < 0.8 ? plaza : lot;
  const lift = (h2 - 0.5) * 0.045;
  return [
    Math.min(0.64, Math.max(0.16, base[0] + lift)),
    Math.min(0.64, Math.max(0.16, base[1] + lift)),
    Math.min(0.62, Math.max(0.15, base[2] + lift * 0.85)),
  ];
}

function paintUrbanCanvas(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 2048;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const blockPx = Math.max(6, Math.round((46 / GROUND_SIZE) * canvas.width));
  const cols = Math.ceil(canvas.width / blockPx);
  const rows = Math.ceil(canvas.height / blockPx);
  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const tone = urbanTone(ix, iz);
      const r = Math.round(tone[0] * 255);
      const g = Math.round(tone[1] * 255);
      const b = Math.round(tone[2] * 255);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(ix * blockPx, iz * blockPx, blockPx, blockPx);
      ctx.fillStyle = `rgba(36, 38, 40, ${0.42 + hash2(ix, iz + 3) * 0.12})`;
      const street = Math.max(1, Math.round(blockPx * 0.16));
      ctx.fillRect(ix * blockPx, iz * blockPx, blockPx, street);
      ctx.fillRect(ix * blockPx, iz * blockPx, street, blockPx);
      ctx.fillStyle = `rgba(168, 164, 154, ${0.16 + hash2(ix + 2, iz) * 0.08})`;
      ctx.fillRect(ix * blockPx + street, iz * blockPx + street, Math.max(1, blockPx - street * 2), Math.max(1, Math.round(blockPx * 0.08)));
    }
  }
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = ((i * 13) % 17) - 8;
    data[i] = Math.min(255, Math.max(0, data[i]! + n));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1]! + n));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2]! + n));
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function paintVertexBlocks(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const ix = Math.floor((position.getX(i) + GROUND_SIZE * 0.5) / BLOCK_M);
    const iz = Math.floor((position.getZ(i) + GROUND_SIZE * 0.5) / BLOCK_M);
    colors.set(urbanTone(ix, iz), i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

/** City blocks north of the shoreline. Nothing lies under the lake, so the two never fight for the same pixels. */
function landGeometry(): THREE.BufferGeometry {
  const shore = lakeOutline().slice(0, -4);
  const west = shore[0]!;
  const east = shore[shore.length - 1]!;
  const ring: Array<[number, number]> = [...shore, [LAKE_REACH, east[1]], [LAKE_REACH, GROUND_SIZE * 0.5], [-LAKE_REACH, GROUND_SIZE * 0.5], [-LAKE_REACH, west[1]]];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [x, z] of ring) {
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    uvs.push(x / GROUND_SIZE + 0.5, z / GROUND_SIZE + 0.5);
  }
  for (const face of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
    const [a, b, c] = [ring[face[0]!]!, ring[face[1]!]!, ring[face[2]!]!];
    const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (turn > 0) indices.push(face[0]!, face[2]!, face[1]!);
    else indices.push(face[0]!, face[1]!, face[2]!);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Concrete dock wall along the surveyed shore, with a pale cap. */
function quayGeometry(): THREE.BufferGeometry {
  const shore = lakeOutline().slice(0, -4);
  const positions: number[] = [];
  const indices: number[] = [];
  const top = 0.34;
  for (let i = 0; i < shore.length - 1; i++) {
    const a = shore[i]!;
    const b = shore[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    // The shore runs west to east with the lake on its right.
    const nx = ((b[1] - a[1]) / len) * 0.5;
    const nz = (-(b[0] - a[0]) / len) * 0.5;
    for (const [px, pz, qx, qz, yp, yq] of [
      [nx, nz, nx, nz, -0.6, top],
      [nx, nz, -nx, -nz, top, top],
      [-nx, -nz, -nx, -nz, top, -0.1],
    ] as Array<[number, number, number, number, number, number]>) {
      const base = positions.length / 3;
      positions.push(a[0] + px, yp, a[1] + pz, b[0] + px, yp, b[1] + pz, b[0] + qx, yq, b[1] + qz, a[0] + qx, yq, a[1] + qz);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function buildUrbanGround(quality: SkylineQuality = "high", clearings: Clearing[] = []): THREE.Group {
  const group = new THREE.Group();
  group.name = "skyline-urban-ground";

  const map = paintUrbanCanvas();
  const geometry = landGeometry();
  if (!map) paintVertexBlocks(geometry);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: map ?? null,
    vertexColors: !map,
    roughness: 0.94,
    metalness: 0.02,
  });
  if (map) material.addEventListener("dispose", () => map.dispose());
  const ground = new THREE.Mesh(geometry, material);
  ground.position.y = GROUND_Y;
  ground.name = "skyline-surround-ground";
  ground.receiveShadow = true;
  tag(ground, "asphalt", "ground");
  group.add(ground);

  const shore = new THREE.Mesh(quayGeometry(), new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9 }));
  shore.name = "skyline-harbour-shore";
  tag(shore, "concrete", "ground");
  group.add(shore);

  group.add(buildIslands(quality, clearings));
  return group;
}
