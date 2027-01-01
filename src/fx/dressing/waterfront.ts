import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { DRESSING } from "./data";
import { nearestRoadDistance } from "./exclusion";
import { distToSegment, inVisualBounds, pointInRing, ringBounds, samplePolyline, polylineLength } from "./geom";
import { MeshAccum, meshFrom } from "./mesh";
import { boatGeometry, sailboatGeometry } from "./boats";
import { DressingRng } from "./rng";
import { DRESSING_SEED, type Placement, type Quality } from "./types";

const MOTOR_VARIANT = 0;
const SAIL_VARIANT = 1;

export function buildWaterfront(quality: Quality): {
  group: THREE.Group;
  boats: Placement[];
  mesh: THREE.InstancedMesh | null;
  sailMesh: THREE.InstancedMesh | null;
} {
  const group = new THREE.Group();
  group.name = "dressing-waterfront";

  const marinaMesh = buildMarinaWater();
  const quayMesh = buildQuays();
  const pierMesh = buildPiers(quality);
  if (marinaMesh) group.add(marinaMesh);
  if (quayMesh) group.add(quayMesh);
  if (pierMesh) group.add(pierMesh);

  const boats = planBoats(quality);
  const motors = boats.filter((boat) => boat.variant !== SAIL_VARIANT);
  const sails = boats.filter((boat) => boat.variant === SAIL_VARIANT);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.06,
    emissive: 0x8a8a8a,
    emissiveIntensity: 0.42,
    side: THREE.DoubleSide,
  });
  const mesh = makeBoatMesh(motors, boatGeometry(), material, "harbour-boats");
  const sailMaterial = motors.length > 0 ? material.clone() : material;
  const sailMesh = makeBoatMesh(sails, sailboatGeometry(), sailMaterial, "harbour-sailboats");
  if (mesh) group.add(mesh);
  if (sailMesh) group.add(sailMesh);
  return { group, boats, mesh: mesh ?? sailMesh, sailMesh };
}

function openRing(pts: number[]): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const last = pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1] ? pts.length - 2 : pts.length;
  for (let i = 0; i < last; i += 2) {
    const x = pts[i]!;
    const z = pts[i + 1]!;
    const prev = ring[ring.length - 1];
    if (prev && Math.hypot(prev[0] - x, prev[1] - z) < 0.05) continue;
    ring.push([x, z]);
  }
  if (ring.length >= 2) {
    const first = ring[0]!;
    const lastPt = ring[ring.length - 1]!;
    if (Math.hypot(first[0] - lastPt[0], first[1] - lastPt[1]) < 0.05) ring.pop();
  }
  return ring;
}

function ringArea(ring: Array<[number, number]>): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function waterMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x2a5d78,
    roughness: 0.24,
    metalness: 0.16,
    side: THREE.DoubleSide,
  });
}

function fillRing(pts: number[], y: number): THREE.BufferGeometry | null {
  const ring = openRing(pts);
  if (ring.length < 3) return null;
  if (ringArea(ring) < 0) ring.reverse();
  const shape = new THREE.Shape();
  shape.moveTo(ring[0]![0], -ring[0]![1]);
  for (let i = 1; i < ring.length; i++) shape.lineTo(ring[i]![0], -ring[i]![1]);
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  const pos = geometry.getAttribute("position");
  const index = geometry.getIndex();
  if (!index) return geometry;
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i);
    const ib = index.getX(i + 1);
    const ic = index.getX(i + 2);
    const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
    const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
    const hit = nearestRoadDistance(cx, cz);
    if (hit.dist <= hit.half + 1.6) continue;
    kept.push(ia, ib, ic);
  }
  if (kept.length === 0) {
    geometry.dispose();
    return null;
  }
  geometry.setIndex(kept);
  geometry.computeVertexNormals();
  return geometry;
}

function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const pos = part.getAttribute("position");
    const nor = part.getAttribute("normal");
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (nor) normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      else normals.push(0, 1, 0);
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
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function buildMarinaWater(): THREE.Mesh | null {
  const parts: THREE.BufferGeometry[] = [];
  for (const marina of DRESSING.marinas) {
    const geom = fillRing(marina.pts, 0.028);
    if (geom) parts.push(geom);
  }
  for (const slip of CITY.water.slips) {
    const geom = fillRing(slip, 0.026);
    if (geom) parts.push(geom);
  }
  const geometry = mergeGeometries(parts);
  if (!geometry) return null;
  const mesh = new THREE.Mesh(geometry, waterMaterial());
  mesh.name = "waterfront-marinas";
  mesh.receiveShadow = true;
  mesh.userData.surface = "water";
  mesh.userData.kind = "water";
  return mesh;
}

function waterSide(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len;
  const nz = dx / len;
  const mx = (ax + bx) * 0.5;
  const mz = (az + bz) * 0.5;
  const leftWet = isWet(mx + nx * 10, mz + nz * 10);
  const rightWet = isWet(mx - nx * 10, mz - nz * 10);
  if (leftWet !== rightWet) return leftWet ? 1 : -1;
  return mz - 8 < mz + 8 && !isWet(mx, mz + 10) ? -1 : 1;
}

export function isWet(x: number, z: number): boolean {
  if (DRESSING.marinas.some((marina) => pointInRing(x, z, marina.pts))) return true;
  if (CITY.water.slips.some((slip) => pointInRing(x, z, slip))) return true;
  return z < shorelineZ(x) - 1.5;
}

function shorelineZ(x: number): number {
  const shore = CITY.water.shoreline;
  let best = Infinity;
  let z = -800;
  for (let i = 0; i < shore.length - 2; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    const dist = distToSegment(x, az, ax, az, bx, bz);
    if (dist < best && x >= Math.min(ax, bx) - 2 && x <= Math.max(ax, bx) + 2) {
      best = dist;
      const t = Math.abs(bx - ax) < 1e-4 ? 0 : (x - ax) / (bx - ax);
      z = az + (bz - az) * Math.max(0, Math.min(1, t));
    }
  }
  return z;
}

function addPrism(
  accum: MeshAccum,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  width: number,
  y0: number,
  y1: number,
  offset: number,
  top: THREE.Color,
  side: THREE.Color,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 0.45) return;
  const nx = (-dz / len) * width * 0.5;
  const nz = (dx / len) * width * 0.5;
  const ox = (-dz / len) * offset;
  const oz = (dx / len) * offset;
  const x0 = ax + ox + nx;
  const z0 = az + oz + nz;
  const x1 = bx + ox + nx;
  const z1 = bz + oz + nz;
  const x2 = bx + ox - nx;
  const z2 = bz + oz - nz;
  const x3 = ax + ox - nx;
  const z3 = az + oz - nz;
  accum.quad(x0, y1, z0, x1, y1, z1, x2, y1, z2, x3, y1, z3, top);
  accum.quad(x0, y0, z0, x3, y0, z3, x2, y0, z2, x1, y0, z1, side);
  accum.quad(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0, side);
  accum.quad(x1, y0, z1, x2, y0, z2, x2, y1, z2, x1, y1, z1, side);
  accum.quad(x2, y0, z2, x3, y0, z3, x3, y1, z3, x2, y1, z2, side);
  accum.quad(x3, y0, z3, x0, y0, z0, x0, y1, z0, x3, y1, z3, side);
}

function addPiling(accum: MeshAccum, x: number, z: number, topY: number, color: THREE.Color): void {
  const r = 0.16;
  const y0 = -0.02;
  accum.quad(x - r, y0, z - r, x + r, y0, z - r, x + r, topY, z - r, x - r, topY, z - r, color);
  accum.quad(x + r, y0, z - r, x + r, y0, z + r, x + r, topY, z + r, x + r, topY, z - r, color);
  accum.quad(x + r, y0, z + r, x - r, y0, z + r, x - r, topY, z + r, x + r, topY, z + r, color);
  accum.quad(x - r, y0, z + r, x - r, y0, z - r, x - r, topY, z - r, x - r, topY, z + r, color);
}

function solidMaterial(roughness: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness,
    metalness: 0.03,
  });
}

function buildQuays(): THREE.Mesh | null {
  const accum = new MeshAccum();
  const top = new THREE.Color(0xb0aa9c);
  const side = new THREE.Color(0x8a8478);
  const shore = CITY.water.shoreline;
  for (let i = 0; i < shore.length - 2; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    const sideSign = waterSide(ax, az, bx, bz);
    addPrism(accum, ax, az, bx, bz, 5.4, -0.04, 0.58, -sideSign * 2.5, top, side);
  }
  return meshFrom(accum, solidMaterial(0.88), "waterfront-quays", "concrete", "road");
}

function buildPiers(quality: Quality): THREE.Mesh | null {
  const accum = new MeshAccum();
  const timber = new THREE.Color(0x8a6a45);
  const timberSide = new THREE.Color(0x6d5336);
  const concrete = new THREE.Color(0x9a9488);
  const concreteSide = new THREE.Color(0x7c766c);
  const pile = new THREE.Color(0x5a4634);
  const pilingStep = quality === "low" ? 9 : 6.5;

  for (const pier of DRESSING.piers) {
    const pts = pier.pts;
    if (pts.length < 4) continue;
    const width = pier.closed ? 5.2 : 3.4;
    for (let i = 0; i < pts.length - 2; i += 2) {
      addPrism(accum, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!, width, 0.02, 0.46, 0, timber, timberSide);
      if (quality === "low") continue;
      const ax = pts[i]!;
      const az = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const bz = pts[i + 3]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 2) continue;
      const steps = Math.max(1, Math.round(len / pilingStep));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        addPiling(accum, ax + (bx - ax) * t, az + (bz - az) * t, 0.44, pile);
      }
    }
  }

  for (const wall of DRESSING.breakwaters) {
    const pts = wall.pts;
    if (pts.length < 4) continue;
    for (let i = 0; i < pts.length - 2; i += 2) {
      addPrism(accum, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!, 3.6, 0, 0.72, 0, concrete, concreteSide);
    }
  }
  return meshFrom(accum, solidMaterial(0.82), "waterfront-piers", "wood", "road");
}

function makeBoatMesh(
  boats: Placement[],
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  name: string,
): THREE.InstancedMesh | null {
  if (boats.length === 0) {
    geometry.dispose();
    return null;
  }
  const mesh = new THREE.InstancedMesh(geometry, material, boats.length);
  mesh.name = name;
  mesh.userData.surface = "metal";
  mesh.userData.kind = "prop";
  mesh.castShadow = true;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  boats.forEach((boat, index) => {
    dummy.position.set(boat.x, boat.y, boat.z);
    dummy.rotation.set(0, boat.yaw, 0);
    dummy.scale.setScalar(boat.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    tint.setHSL(0.08 + boat.tint * 0.05, 0.04, 0.97);
    mesh.setColorAt(index, tint);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function marinaTargetCount(quality: Quality, name: string): number {
  const named = name.includes("Four") || name.includes("Quay West") || name.includes("National");
  if (quality === "low") return named ? (name.includes("Four") ? 10 : 12) : 5;
  if (quality === "medium") return named ? (name.includes("Four") ? 14 : 16) : 7;
  return named ? (name.includes("Four") ? 18 : 22) : 8;
}

function inAnyMarina(x: number, z: number): boolean {
  return DRESSING.marinas.some((marina) => pointInRing(x, z, marina.pts));
}

function southOfShore(x: number, z: number): boolean {
  const shore = CITY.water.shoreline;
  const zs: number[] = [];
  for (let i = 0; i < shore.length - 2; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    if (x < Math.min(ax, bx) || x > Math.max(ax, bx)) continue;
    const t = Math.abs(bx - ax) < 1e-8 ? 0 : (x - ax) / (bx - ax);
    if (t < 0 || t > 1) continue;
    zs.push(az + (bz - az) * t);
  }
  if (zs.length === 0) return true;
  return z <= Math.max(...zs) + 8;
}

function inAnySlip(x: number, z: number): boolean {
  return CITY.water.slips.some((slip) => pointInRing(x, z, slip));
}

function tooClose(boats: Placement[], x: number, z: number, minDist: number): boolean {
  for (const boat of boats) {
    if (Math.hypot(boat.x - x, boat.z - z) < minDist) return true;
  }
  return false;
}

function pushBoat(
  boats: Placement[],
  rng: DressingRng,
  x: number,
  z: number,
  scaleMin: number,
  scaleMax: number,
  yaw?: number,
  sailBias = 0.52,
): void {
  boats.push({
    x,
    y: 0.08,
    z,
    yaw: yaw ?? rng.range(0, Math.PI * 2),
    scale: rng.range(scaleMin, scaleMax),
    variant: rng.next() < sailBias ? SAIL_VARIANT : MOTOR_VARIANT,
    tint: rng.next(),
  });
}

function nearPier(x: number, z: number, pad: number): boolean {
  for (const pier of DRESSING.piers) {
    const pts = pier.pts;
    for (let i = 0; i < pts.length - 2; i += 2) {
      if (distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!) < pad) return true;
    }
  }
  return false;
}

function placeAlongMarinaPiers(boats: Placement[], rng: DressingRng, marinaPts: number[], target: number, spacing: number): number {
  let placed = 0;
  for (const pier of DRESSING.piers) {
    if (placed >= target) break;
    const pts = pier.pts;
    if (pts.length < 4) continue;
    const mx = (pts[0]! + pts[pts.length - 2]!) * 0.5;
    const mz = (pts[1]! + pts[pts.length - 1]!) * 0.5;
    if (!pointInRing(mx, mz, marinaPts) && distToRing(mx, mz, marinaPts) > 8) continue;
    for (let i = 0; i < pts.length - 2 && placed < target; i += 2) {
      const ax = pts[i]!;
      const az = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const bz = pts[i + 3]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 6) continue;
      const yaw = Math.atan2(bx - ax, bz - az);
      const nx = Math.cos(yaw);
      const nz = -Math.sin(yaw);
      const count = Math.max(1, Math.floor(len / spacing));
      for (let s = 0; s < count && placed < target; s++) {
        const t = (s + 0.5) / count;
        for (const side of [1, -1]) {
          if (placed >= target) break;
          const x = ax + (bx - ax) * t + nx * side * 4.4 + rng.signed() * 0.4;
          const z = az + (bz - az) * t + nz * side * 4.4 + rng.signed() * 0.4;
          if (!pointInRing(x, z, marinaPts)) continue;
          if (!inVisualBounds(x, z, 40)) continue;
          if (tooClose(boats, x, z, spacing * 0.72)) continue;
          pushBoat(boats, rng, x, z, 0.96, 1.18, yaw + Math.PI * 0.5 + rng.signed() * 0.08, 0.62);
          placed += 1;
        }
      }
    }
  }
  return placed;
}

function distToRing(x: number, z: number, pts: number[]): number {
  let best = Infinity;
  const ring = openRing(pts);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    best = Math.min(best, distToSegment(x, z, a[0], a[1], b[0], b[1]));
  }
  return best;
}

function placeMarinaBoats(boats: Placement[], rng: DressingRng, quality: Quality): void {
  for (const marina of DRESSING.marinas) {
    const bounds = ringBounds(marina.pts);
    const target = marinaTargetCount(quality, marina.name);
    const compact = marina.name.includes("Four");
    const spacing = compact ? 7.2 : 9.5;
    const pierTarget = Math.max(4, Math.round(target * 0.55));
    let placed = placeAlongMarinaPiers(boats, rng, marina.pts, pierTarget, spacing);
    const step = compact ? 9 : 13;
    const candidates: Array<{ x: number; z: number }> = [];
    for (let x = bounds.minX + 5; x <= bounds.maxX - 5; x += step) {
      for (let z = bounds.minZ + 5; z <= bounds.maxZ - 5; z += step) {
        const jx = x + rng.signed() * 2.2;
        const jz = z + rng.signed() * 2.2;
        if (!pointInRing(jx, jz, marina.pts)) continue;
        if (!inVisualBounds(jx, jz, 40)) continue;
        if (nearPier(jx, jz, 2.1)) continue;
        candidates.push({ x: jx, z: jz });
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const swap = candidates[i]!;
      candidates[i] = candidates[j]!;
      candidates[j] = swap;
    }
    for (const candidate of candidates) {
      if (placed >= target) break;
      if (tooClose(boats, candidate.x, candidate.z, spacing)) continue;
      pushBoat(boats, rng, candidate.x, candidate.z, 0.96, 1.2, undefined, 0.58);
      placed += 1;
    }
    let attempts = 0;
    const maxAttempts = target * 80;
    while (placed < target && attempts < maxAttempts) {
      attempts += 1;
      const x = rng.range(bounds.minX, bounds.maxX);
      const z = rng.range(bounds.minZ, bounds.maxZ);
      if (!pointInRing(x, z, marina.pts)) continue;
      if (!inVisualBounds(x, z, 40)) continue;
      if (nearPier(x, z, 2.1)) continue;
      if (tooClose(boats, x, z, spacing * 0.85)) continue;
      pushBoat(boats, rng, x, z, 0.96, 1.2, undefined, 0.58);
      placed += 1;
    }
  }
}

export function planBoats(quality: Quality): Placement[] {
  const rng = new DressingRng(DRESSING_SEED ^ 0x51);
  const boats: Placement[] = [];
  placeMarinaBoats(boats, rng, quality);

  const slipCount = quality === "low" ? 2 : quality === "medium" ? 3 : 4;
  for (const slip of CITY.water.slips) {
    const bounds = ringBounds(slip);
    if (bounds.maxZ < -1700) continue;
    let placed = 0;
    let attempts = 0;
    while (placed < slipCount && attempts < 80) {
      attempts += 1;
      const x = rng.range(bounds.minX, bounds.maxX);
      const z = rng.range(bounds.minZ, bounds.maxZ);
      if (!pointInRing(x, z, slip)) continue;
      if (inAnyMarina(x, z)) continue;
      if (!inVisualBounds(x, z, 40)) continue;
      if (tooClose(boats, x, z, 9)) continue;
      pushBoat(boats, rng, x, z, 0.98, 1.2, undefined, 0.5);
      placed += 1;
    }
  }

  const shore = CITY.water.shoreline;
  const length = polylineLength(shore);
  const shoreCount = quality === "low" ? 8 : quality === "medium" ? 12 : 16;
  for (let i = 0; i < shoreCount; i++) {
    const sample = samplePolyline(shore, ((i + 0.5) / shoreCount) * length);
    if (!sample) continue;
    const dist = 48 + rng.range(0, 55);
    const x = sample.x + rng.signed() * 12;
    const z = sample.z - dist;
    if (!inVisualBounds(x, z, 40)) continue;
    if (inAnyMarina(x, z) || inAnySlip(x, z)) continue;
    if (!southOfShore(x, z)) continue;
    if (tooClose(boats, x, z, 16)) continue;
    pushBoat(boats, rng, x, z, 1.02, 1.28, rng.range(-0.4, 0.4), 0.55);
  }

  const harbour = [
    { x: -620, z: -930 },
    { x: -540, z: -948 },
    { x: -470, z: -936 },
    { x: -400, z: -955 },
    { x: -330, z: -942 },
    { x: -270, z: -958 },
    { x: -210, z: -970 },
    { x: -140, z: -990 },
    { x: -80, z: -1010 },
    { x: -700, z: -1020 },
    { x: -500, z: -1060 },
    { x: -340, z: -1085 },
    { x: -180, z: -1070 },
    { x: -20, z: -1040 },
    { x: -360, z: -910 },
    { x: -250, z: -905 },
    { x: -160, z: -915 },
    { x: -230, z: -990 },
    { x: -190, z: -975 },
    { x: -150, z: -1005 },
    { x: -110, z: -980 },
    { x: -70, z: -995 },
    { x: -300, z: -1000 },
    { x: -260, z: -1015 },
  ];
  const harbourCount = quality === "low" ? 10 : quality === "medium" ? 16 : harbour.length;
  for (let i = 0; i < harbourCount; i++) {
    const spot = harbour[i]!;
    const x = spot.x + rng.signed() * 8;
    const z = spot.z + rng.signed() * 8;
    if (!inVisualBounds(x, z, 40)) continue;
    if (inAnyMarina(x, z) || inAnySlip(x, z)) continue;
    if (!southOfShore(x, z)) continue;
    if (tooClose(boats, x, z, 13)) continue;
    pushBoat(boats, rng, x, z, 1.08, 1.34, rng.range(-0.35, 0.35), 0.62);
  }

  const cap = quality === "low" ? 58 : quality === "medium" ? 90 : 118;
  if (boats.length <= cap) return boats;
  const named = boats.filter((boat) =>
    DRESSING.marinas.some((marina) =>
      (marina.name.includes("Four") || marina.name.includes("Quay West") || marina.name.includes("National")) &&
      pointInRing(boat.x, boat.z, marina.pts),
    ),
  );
  const harbourView = boats.filter((boat) =>
    !named.includes(boat) && boat.x > -420 && boat.x < 40 && boat.z > -1120 && boat.z < -860,
  );
  const otherMarina = boats.filter((boat) =>
    !named.includes(boat) && !harbourView.includes(boat) && (inAnyMarina(boat.x, boat.z) || inAnySlip(boat.x, boat.z)),
  );
  const openWater = boats.filter((boat) => !named.includes(boat) && !harbourView.includes(boat) && !otherMarina.includes(boat));
  const keptNamed = named.slice(0, Math.min(named.length, cap - 20));
  const keptHarbour = harbourView.slice(0, Math.min(harbourView.length, Math.max(0, cap - keptNamed.length - 10)));
  const keptOther = otherMarina.slice(0, Math.min(otherMarina.length, Math.max(0, cap - keptNamed.length - keptHarbour.length - 8)));
  const keptOpen = openWater.slice(0, Math.max(0, cap - keptNamed.length - keptHarbour.length - keptOther.length));
  return [...keptNamed, ...keptHarbour, ...keptOther, ...keptOpen];
}

function boatMeshes(mesh: THREE.InstancedMesh): THREE.InstancedMesh[] {
  const parent = mesh.parent;
  if (!parent) return [mesh];
  const found: THREE.InstancedMesh[] = [];
  for (const name of ["harbour-boats", "harbour-sailboats"]) {
    const node = parent.getObjectByName(name);
    if (node instanceof THREE.InstancedMesh) found.push(node);
  }
  return found.length > 0 ? found : [mesh];
}

function poseBoat(dummy: THREE.Object3D, boat: Placement, index: number, time: number): void {
  const bob = Math.sin(time * 0.8 + boat.tint * 6) * 0.035;
  dummy.position.set(boat.x, Math.min(0.18, Math.max(0.06, 0.09 + bob)), boat.z);
  dummy.rotation.set(Math.sin(time * 0.5 + index) * 0.025, boat.yaw, Math.cos(time * 0.4 + index) * 0.018);
  dummy.scale.setScalar(boat.scale);
  dummy.updateMatrix();
}

export function updateBoats(boats: Placement[], mesh: THREE.InstancedMesh | null, time: number): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  const meshes = boatMeshes(mesh);
  const motors = boats.filter((boat) => boat.variant !== SAIL_VARIANT);
  const sails = boats.filter((boat) => boat.variant === SAIL_VARIANT);
  for (const target of meshes) {
    const list = target.name === "harbour-sailboats" ? sails : target.name === "harbour-boats" ? motors : boats;
    list.forEach((boat, index) => {
      poseBoat(dummy, boat, index, time);
      target.setMatrixAt(index, dummy.matrix);
    });
    target.instanceMatrix.needsUpdate = true;
  }
}
