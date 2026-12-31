import * as THREE from "three";
import { DRESSING, type DressingRail } from "./data";
import { inVisualBounds, polylineLength, samplePolyline } from "./geom";
import { MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import type { Quality } from "./types";

export interface TrainAgent {
  pts: number[];
  distance: number;
  speed: number;
  length: number;
}

const CARS_PER_TRAIN = 5;
const CAR_SPACING = 21.4;
const GAUGE = 0.7175;
const BALLAST_TOP = 0.34;
const SLEEPER_H = 0.12;
const RAIL_H = 0.15;
const RAIL_TOP = BALLAST_TOP + SLEEPER_H + RAIL_H;

interface Sample {
  x: number;
  z: number;
  yaw: number;
  nx: number;
  nz: number;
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

export function trainGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    box(2.92, 0.32, 20.4, 0, 0.38, 0, 0x2a2e32),
    box(3.08, 1.48, 20.6, 0, 1.22, 0, 0x1b6a3a),
    box(3.12, 0.16, 20.5, 0, 1.92, 0, 0xe8edf0),
    box(3.02, 1.28, 20.1, 0, 2.62, 0, 0xf2f4f6),
    box(2.86, 0.16, 19.8, 0, 3.32, 0, 0x3a4046),
    box(2.7, 0.1, 18.8, 0, 3.44, 0, 0x2c3136),
    box(0.07, 0.52, 16.4, -1.56, 1.28, 0, 0x152028),
    box(0.07, 0.52, 16.4, 1.56, 1.28, 0, 0x152028),
    box(0.07, 0.48, 16.2, -1.53, 2.68, 0, 0x17242e),
    box(0.07, 0.48, 16.2, 1.53, 2.68, 0, 0x17242e),
    box(2.35, 0.62, 0.08, 0, 2.62, 10.08, 0x152028),
    box(2.35, 0.62, 0.08, 0, 2.62, -10.08, 0x152028),
    box(2.55, 0.22, 2.35, 0, 0.28, 6.55, 0x1a1d20),
    box(2.55, 0.22, 2.35, 0, 0.28, -6.55, 0x1a1d20),
    box(2.72, 0.38, 0.38, 0, 0.28, 7.15, 0x14171a),
    box(2.72, 0.38, 0.38, 0, 0.28, 5.95, 0x14171a),
    box(2.72, 0.38, 0.38, 0, 0.28, -5.95, 0x14171a),
    box(2.72, 0.38, 0.38, 0, 0.28, -7.15, 0x14171a),
  ];
  return merge(parts);
}

export function mainlineRails(): DressingRail[] {
  return DRESSING.rail.filter((rail) => {
    if (rail.kind !== "rail") return false;
    if (rail.service === "yard" || rail.service === "crossover") return false;
    const mid = samplePolyline(rail.pts, polylineLength(rail.pts) * 0.5);
    return Boolean(mid && inVisualBounds(mid.x, mid.z, 80));
  });
}

function densify(pts: number[], step: number): Sample[] {
  const length = polylineLength(pts);
  if (length < 0.4) return [];
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const samples: Sample[] = [];
  for (let i = 0; i < count; i++) {
    const dist = (length * i) / (count - 1);
    const sample = samplePolyline(pts, dist);
    if (!sample) continue;
    samples.push({
      x: sample.x,
      z: sample.z,
      yaw: sample.yaw,
      nx: Math.cos(sample.yaw),
      nz: -Math.sin(sample.yaw),
    });
  }
  for (let i = 1; i < samples.length - 1; i++) {
    const prev = samples[i - 1]!;
    const next = samples[i + 1]!;
    let nx = prev.nx + next.nx;
    let nz = prev.nz + next.nz;
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    samples[i]!.nx = nx;
    samples[i]!.nz = nz;
  }
  return samples;
}

function addStrip(
  accum: MeshAccum,
  samples: Sample[],
  leftOff: number,
  leftY: number,
  rightOff: number,
  rightY: number,
  color: THREE.Color,
): void {
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    accum.quad(
      a.x + a.nx * rightOff, rightY, a.z + a.nz * rightOff,
      b.x + b.nx * rightOff, rightY, b.z + b.nz * rightOff,
      b.x + b.nx * leftOff, leftY, b.z + b.nz * leftOff,
      a.x + a.nx * leftOff, leftY, a.z + a.nz * leftOff,
      color,
    );
  }
}

function addBallastBed(ballast: MeshAccum, pts: number[]): void {
  const samples = densify(pts, 6.5);
  if (samples.length < 2) return;
  const shoulder = new THREE.Color(0x3d3832);
  const slope = new THREE.Color(0x6d655a);
  const top = new THREE.Color(0x8d8476);
  const crib = new THREE.Color(0x4a453e);
  addStrip(ballast, samples, 2.28, 0.015, 1.78, 0.07, shoulder);
  addStrip(ballast, samples, -1.78, 0.07, -2.28, 0.015, shoulder);
  addStrip(ballast, samples, 1.78, 0.07, 1.46, BALLAST_TOP, slope);
  addStrip(ballast, samples, -1.46, BALLAST_TOP, -1.78, 0.07, slope);
  addStrip(ballast, samples, 1.46, BALLAST_TOP, 0.92, BALLAST_TOP, top);
  addStrip(ballast, samples, -0.92, BALLAST_TOP, -1.46, BALLAST_TOP, top);
  addStrip(ballast, samples, 0.92, BALLAST_TOP, -0.92, BALLAST_TOP - 0.03, crib);
}

function addRailBar(steel: MeshAccum, pts: number[], offset: number): void {
  const samples = densify(pts, 5.5);
  if (samples.length < 2) return;
  const head = new THREE.Color(0xc5ccd1);
  const web = new THREE.Color(0x8b9298);
  const foot = new THREE.Color(0x6e757b);
  const halfHead = 0.036;
  const halfFoot = 0.055;
  const y0 = BALLAST_TOP + SLEEPER_H;
  const y1 = y0 + RAIL_H;
  addStrip(steel, samples, offset + halfFoot, y0, offset - halfFoot, y0, foot);
  addStrip(steel, samples, offset + halfFoot, y0, offset + halfHead, y1, web);
  addStrip(steel, samples, offset - halfHead, y1, offset - halfFoot, y0, web);
  addStrip(steel, samples, offset + halfHead, y1, offset - halfHead, y1, head);
}

function sleeperStep(quality: Quality): number {
  if (quality === "low") return 3.1;
  if (quality === "medium") return 2.15;
  return 1.65;
}

function addSleeper(accum: MeshAccum, x: number, z: number, yaw: number, color: THREE.Color): void {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const nx = Math.cos(yaw);
  const nz = -Math.sin(yaw);
  const halfW = 1.29;
  const halfT = 0.12;
  const y0 = BALLAST_TOP;
  const y1 = BALLAST_TOP + SLEEPER_H;
  const corner = (sw: number, st: number, y: number): [number, number, number] => [
    x + nx * halfW * sw + fx * halfT * st,
    y,
    z + nz * halfW * sw + fz * halfT * st,
  ];
  const a = corner(-1, -1, y1);
  const b = corner(1, -1, y1);
  const c = corner(1, 1, y1);
  const d = corner(-1, 1, y1);
  accum.quad(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], color);
  const a0 = corner(-1, -1, y0);
  const b0 = corner(1, -1, y0);
  const c0 = corner(1, 1, y0);
  const d0 = corner(-1, 1, y0);
  accum.quad(a0[0], a0[1], a0[2], a[0], a[1], a[2], b[0], b[1], b[2], b0[0], b0[1], b0[2], color);
  accum.quad(c0[0], c0[1], c0[2], c[0], c[1], c[2], d[0], d[1], d[2], d0[0], d0[1], d0[2], color);
}

function addSleepers(accum: MeshAccum, rails: DressingRail[], spacing: number): void {
  const color = new THREE.Color(0x4a3c2e);
  for (const rail of rails) {
    const length = polylineLength(rail.pts);
    for (let dist = spacing * 0.5; dist < length; dist += spacing) {
      const sample = samplePolyline(rail.pts, dist);
      if (!sample) continue;
      addSleeper(accum, sample.x, sample.z, sample.yaw, color);
    }
  }
}

function trainCandidates(rails: DressingRail[]): DressingRail[] {
  const union = rails.filter((rail) => rail.usage === "main" && rail.name === "Union Station Rail Corridor" && polylineLength(rail.pts) > 120);
  const pool = union.length >= 4 ? union : rails.filter((rail) => rail.usage === "main" && polylineLength(rail.pts) > 80);
  return pool.slice().sort((a, b) => polylineLength(b.pts) - polylineLength(a.pts));
}

const RAIL_CELL = 400;

function railsByCell(rails: DressingRail[]): Map<string, DressingRail[]> {
  const cells = new Map<string, DressingRail[]>();
  for (const rail of rails) {
    const middle = Math.floor(rail.pts.length / 4) * 2;
    const key = `${Math.floor(rail.pts[middle]! / RAIL_CELL)},${Math.floor(rail.pts[middle + 1]! / RAIL_CELL)}`;
    const cell = cells.get(key);
    if (cell) cell.push(rail);
    else cells.set(key, [rail]);
  }
  return cells;
}

export function buildRail(quality: Quality): { group: THREE.Group; trains: TrainAgent[]; mesh: THREE.InstancedMesh | null } {
  const group = new THREE.Group();
  group.name = "dressing-rail";
  const rails = mainlineRails();
  const limit = quality === "low" ? 90 : quality === "medium" ? 200 : rails.length;
  const drawn = rails.slice(0, limit);
  const ballastMaterial = surfaceMaterial(0.92);
  const sleeperMaterial = surfaceMaterial(0.9);
  const steelMaterial = surfaceMaterial(0.28, 0.62);
  // One mesh per part of town lets the camera and shadow passes skip track they cannot see.
  for (const local of railsByCell(drawn).values()) {
    const ballast = new MeshAccum();
    const steel = new MeshAccum();
    const sleepers = new MeshAccum();
    for (const rail of local) {
      addBallastBed(ballast, rail.pts);
      addRailBar(steel, rail.pts, -GAUGE);
      addRailBar(steel, rail.pts, GAUGE);
    }
    addSleepers(sleepers, local, sleeperStep(quality));
    const ballastMesh = meshFrom(ballast, ballastMaterial, "rail-ballast", "stone", "road");
    const sleeperMesh = meshFrom(sleepers, sleeperMaterial, "rail-sleepers", "stone", "road");
    const steelMesh = meshFrom(steel, steelMaterial, "rail-steel", "metal", "road");
    if (ballastMesh) group.add(ballastMesh);
    if (sleeperMesh) group.add(sleeperMesh);
    if (steelMesh) group.add(steelMesh);
  }

  const trains: TrainAgent[] = [];
  const trainCount = quality === "low" ? 1 : quality === "medium" ? 3 : 5;
  const candidates = trainCandidates(drawn);
  for (let i = 0; i < Math.min(trainCount, candidates.length); i++) {
    const rail = candidates[i]!;
    const length = polylineLength(rail.pts);
    trains.push({
      pts: rail.pts,
      distance: (i * 110 + 40) % Math.max(50, length - 30),
      speed: 10 + i * 1.2,
      length,
    });
  }

  let mesh: THREE.InstancedMesh | null = null;
  if (trains.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.48, metalness: 0.08 });
    mesh = new THREE.InstancedMesh(trainGeometry(), material, trains.length * CARS_PER_TRAIN);
    mesh.name = "rail-trains";
    mesh.userData.surface = "metal";
    mesh.userData.kind = "prop";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
  }
  return { group, trains, mesh };
}

export function updateTrains(trains: TrainAgent[], mesh: THREE.InstancedMesh | null, dt: number): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  let index = 0;
  for (const train of trains) {
    train.distance = (train.distance + train.speed * dt) % Math.max(20, train.length);
    for (let car = 0; car < CARS_PER_TRAIN; car++) {
      const sample = samplePolyline(train.pts, Math.max(0, train.distance - car * CAR_SPACING));
      if (!sample) continue;
      dummy.position.set(sample.x, RAIL_TOP - 0.09, sample.z);
      dummy.rotation.set(0, sample.yaw, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  mesh.count = index;
  mesh.instanceMatrix.needsUpdate = true;
}
