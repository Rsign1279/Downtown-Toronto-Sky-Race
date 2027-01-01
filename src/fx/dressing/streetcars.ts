import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { polylineLength, samplePolyline } from "./geom";
import { finishPacked } from "./detail";
import type { Detail } from "./lod";
import { DressingRng } from "./rng";
import { DRESSING_SEED, type Quality } from "./types";

export interface StreetcarAgent {
  pts: number[];
  distance: number;
  speed: number;
  length: number;
}

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    const col = part.getAttribute("color");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
      else colors.push(1, 1, 1);
    }
    const index = part.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i++) indices.push(index.getX(i) + offset);
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(offset + i);
    }
    offset += pos.count;
    part.dispose();
  }
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, color: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

function cyl(rTop: number, rBot: number, h: number, x: number, y: number, z: number, color: number, segs = 8): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  geometry.rotateZ(Math.PI / 2);
  geometry.translate(x, y, z);
  return paint(geometry, new THREE.Color(color));
}

export function streetcarGeometry(): THREE.BufferGeometry {
  const red = 0xd0122d;
  const cream = 0xf4efe4;
  const glass = 0x10161c;
  const dark = 0x1a1e22;
  const parts: THREE.BufferGeometry[] = [
    box(2.38, 0.28, 14.6, 0, 0.32, 0, dark),
    box(2.58, 1.18, 15.4, 0, 0.98, 0, red),
    box(2.5, 1.28, 14.8, 0, 2.16, 0, cream),
    box(2.42, 0.16, 14.4, 0, 2.86, 0, 0xe8e2d4),
    box(2.18, 0.12, 13.2, 0, 3.0, 0, 0xd4cec0),
    box(2.32, 0.92, 0.62, 0, 1.52, 7.62, red),
    box(2.32, 0.92, 0.62, 0, 1.52, -7.62, red),
    box(2.2, 1.02, 0.48, 0, 2.18, 7.7, cream),
    box(2.2, 1.02, 0.48, 0, 2.18, -7.7, cream),
    box(2.02, 0.78, 0.08, 0, 2.2, 7.96, glass),
    box(2.02, 0.78, 0.08, 0, 2.2, -7.96, glass),
    box(1.2, 0.2, 0.08, 0, 2.68, 7.9, dark),
    box(0.26, 0.16, 0.08, -0.82, 1.08, 7.96, 0xf2dc86),
    box(0.26, 0.16, 0.08, 0.82, 1.08, 7.96, 0xf2dc86),
    box(0.26, 0.16, 0.08, -0.82, 1.08, -7.96, 0xc43a3a),
    box(0.26, 0.16, 0.08, 0.82, 1.08, -7.96, 0xc43a3a),
    box(0.1, 0.1, 1.8, 0, 3.18, 0.2, dark),
    box(1.15, 0.05, 0.08, 0, 4.55, 0.2, 0x3a4046),
    box(0.05, 1.35, 0.05, -0.48, 3.85, 0.2, 0x3a4046),
    box(0.05, 1.35, 0.05, 0.48, 3.85, 0.2, 0x3a4046),
    box(0.08, 0.08, 0.9, 0, 4.72, 0.2, 0x2c3136),
    box(0.62, 1.15, 0.07, -1.28, 1.18, 4.6, 0x9a1c2a),
    box(0.62, 1.15, 0.07, 1.28, 1.18, 4.6, 0x9a1c2a),
    box(0.62, 1.15, 0.07, -1.28, 1.18, -1.4, 0x9a1c2a),
    box(0.62, 1.15, 0.07, 1.28, 1.18, -1.4, 0x9a1c2a),
    box(0.9, 0.18, 1.4, 0, 3.12, -2.4, 0x3a4046),
  ];

  for (const side of [-1, 1]) {
    const x = side * 1.3;
    for (let i = 0; i < 7; i++) {
      const z = -5.8 + i * 1.9;
      parts.push(box(0.07, 0.86, 1.42, x, 2.18, z, glass));
    }
  }

  for (const z of [-4.6, 4.6]) {
    parts.push(box(2.08, 0.2, 1.8, 0, 0.22, z, dark));
    parts.push(cyl(0.27, 0.27, 0.16, -1.1, 0.27, z - 0.55, 0x15181b, 8));
    parts.push(cyl(0.27, 0.27, 0.16, 1.1, 0.27, z - 0.55, 0x15181b, 8));
    parts.push(cyl(0.27, 0.27, 0.16, -1.1, 0.27, z + 0.55, 0x15181b, 8));
    parts.push(cyl(0.27, 0.27, 0.16, 1.1, 0.27, z + 0.55, 0x15181b, 8));
  }

  return merge(parts);
}

function kingStride(quality: Quality): number {
  if (quality === "low") return 3;
  if (quality === "medium") return 2;
  return 1;
}

function otherStreetcarCount(quality: Quality): number {
  if (quality === "low") return 2;
  if (quality === "medium") return 3;
  return 5;
}

function pushStreetcar(
  agents: StreetcarAgent[],
  road: { pts: number[] },
  rng: DressingRng,
): void {
  const length = polylineLength(road.pts);
  agents.push({
    pts: road.pts,
    distance: rng.range(8, Math.max(9, length - 8)),
    speed: rng.range(6.2, 9.4),
    length,
  });
}

export function buildStreetcars(
  quality: Quality,
  circuitId: string | null,
): { group: THREE.Group; agents: StreetcarAgent[]; mesh: THREE.InstancedMesh | null } {
  const group = new THREE.Group();
  group.name = "dressing-streetcars";
  const circuit = circuitId ? CITY.circuits.find((item) => item.id === circuitId) : null;
  const closed = new Set(circuit?.streets ?? []);
  const eligible = CITY.roads.filter(
    (road) => road.tram && !closed.has(road.name) && road.pts.length >= 4 && polylineLength(road.pts) > 50,
  );
  const rng = new DressingRng(DRESSING_SEED ^ 0x5c);
  const agents: StreetcarAgent[] = [];
  const kingNames = ["King Street West", "King Street East"];
  const stride = kingStride(quality);

  for (const name of kingNames) {
    if (closed.has(name)) continue;
    const segs = eligible
      .filter((road) => road.name === name)
      .sort((a, b) => polylineLength(b.pts) - polylineLength(a.pts));
    segs.forEach((road, index) => {
      if (index % stride !== 0) return;
      pushStreetcar(agents, road, rng);
    });
  }

  const others = eligible.filter((road) => !kingNames.includes(road.name));
  const longestByStreet = new Map<string, (typeof eligible)[number]>();
  for (const road of others) {
    const current = longestByStreet.get(road.name);
    if (!current || polylineLength(road.pts) > polylineLength(current.pts)) longestByStreet.set(road.name, road);
  }
  const pool = [...longestByStreet.values()];
  const extra = otherStreetcarCount(quality);
  for (let i = 0; i < extra && pool.length > 0; i++) {
    const road = pool[i % pool.length]!;
    pushStreetcar(agents, road, rng);
  }

  if (agents.length === 0 && eligible.length > 0) {
    pushStreetcar(agents, eligible[0]!, rng);
  }

  let mesh: THREE.InstancedMesh | null = null;
  if (agents.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.46, metalness: 0.12 });
    mesh = new THREE.InstancedMesh(streetcarGeometry(), material, agents.length);
    mesh.name = "toronto-streetcars";
    mesh.userData.surface = "carpaint";
    mesh.userData.kind = "prop";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
  }
  return { group, agents, mesh };
}

const dummy = new THREE.Object3D();

export function updateStreetcars(
  agents: StreetcarAgent[],
  mesh: THREE.InstancedMesh | null,
  dt: number,
  camera?: THREE.Camera,
  detail: Detail | null = null,
): void {
  if (!mesh) return;
  const cam = detail && camera ? camera.position : null;
  let count = 0;
  for (let index = 0; index < agents.length; index++) {
    const agent = agents[index]!;
    agent.distance = (agent.distance + agent.speed * dt) % Math.max(8, agent.length);
    const sample = samplePolyline(agent.pts, agent.distance);
    if (!sample) continue;
    if (cam && Math.hypot(sample.x - cam.x, sample.z - cam.z) > detail!.range) continue;
    dummy.position.set(sample.x, 0.04, sample.z);
    dummy.rotation.set(0, sample.yaw, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(cam ? count : index, dummy.matrix);
    count += 1;
  }
  if (cam) {
    mesh.count = count;
    finishPacked(mesh);
    mesh.userData.packed = true;
    return;
  }
  if (mesh.userData.packed) {
    mesh.userData.packed = false;
    mesh.count = agents.length;
    mesh.visible = true;
    mesh.boundingSphere = null;
    mesh.instanceMatrix.clearUpdateRanges();
  }
  mesh.instanceMatrix.needsUpdate = true;
}
