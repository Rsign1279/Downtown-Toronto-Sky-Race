import * as THREE from "three";
import { DRESSING, type DressingPark } from "./data";
import { insideBuildingFootprint, onRacingSurface } from "./exclusion";
import { distToSegment, inVisualBounds, pointInRing, polylineLength, ringBounds, ringCentroid, samplePolyline } from "./geom";
import { addPoly, addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import { loadGrassTextures, type ScannedPart } from "./trees";
import type { Quality } from "./types";

const GRASS_TILE_M = 3.6;

export function buildParks(quality: Quality): THREE.Group {
  const group = new THREE.Group();
  group.name = "dressing-parks";
  const lawns = new MeshAccum();
  const pitches = new MeshAccum();
  const paths = new MeshAccum();
  const lawn = new THREE.Color(0x4aaa3c);
  const garden = new THREE.Color(0x56b846);
  const meadow = new THREE.Color(0x4ea03a);
  const woodFloor = new THREE.Color(0x3f7c32);
  const pitch = new THREE.Color(0x36a03a);
  const path = new THREE.Color(0xd0c4ae);
  const skirt = new THREE.Color(0x469638);
  const limit = quality === "low" ? 1800 : quality === "medium" ? 2600 : 4200;
  let drawn = 0;
  for (const wood of DRESSING.woods) {
    const c = ringCentroid(wood.pts);
    if (!inVisualBounds(c.x, c.z, 40)) continue;
    addPoly(lawns, wood.pts, 0.016, woodFloorColor(wood.id, woodFloor));
  }
  for (const park of DRESSING.parks) {
    const c = ringCentroid(park.pts);
    const bounds = ringBounds(park.pts);
    const visible =
      inVisualBounds(c.x, c.z, 40) ||
      inVisualBounds(bounds.minX, bounds.minZ, 20) ||
      inVisualBounds(bounds.maxX, bounds.maxZ, 20);
    if (!visible) continue;
    if (drawn >= limit) break;
    addPoly(lawns, park.pts, 0.022, parkLawnColor(park, lawn, garden, meadow));
    drawn += 1;
    if (park.pts.length >= 6) addRibbon(lawns, park.pts, 2.4, 0.018, skirt);
    if (quality !== "low") addLawnMottle(lawns, park, quality);
    const span = parkSpan(park.pts);
    if (quality !== "low" && park.pts.length >= 8 && (park.name || span >= 28)) {
      addRibbon(paths, park.pts, park.name ? 1.85 : 1.45, 0.036, path);
      addInteriorPaths(paths, park, path, quality);
    }
  }
  for (const field of DRESSING.pitches) {
    const c = ringCentroid(field.pts);
    if (!inVisualBounds(c.x, c.z, 40)) continue;
    addPoly(pitches, field.pts, 0.028, pitchColor(field.id, pitch));
  }
  const lawnMesh = meshFrom(lawns, surfaceMaterial(0.92), "park-lawns", "grass", "vegetation");
  const pitchMesh = meshFrom(pitches, surfaceMaterial(0.88), "park-fields", "grass", "vegetation");
  const pathMesh = meshFrom(paths, surfaceMaterial(0.86), "park-paths", "concrete", "road");
  for (const mesh of [lawnMesh, pitchMesh]) {
    if (!mesh) continue;
    applyPlanarUvs(mesh.geometry, GRASS_TILE_M);
    group.add(mesh);
  }
  if (pathMesh) group.add(pathMesh);
  void applyGrassTextures(lawnMesh, pitchMesh);
  return group;
}

function applyPlanarUvs(geometry: THREE.BufferGeometry, tile: number): void {
  const pos = geometry.getAttribute("position");
  if (!pos) return;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) / tile;
    uvs[i * 2 + 1] = pos.getZ(i) / tile;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
}

async function applyGrassTextures(lawnMesh: THREE.Mesh | null, pitchMesh: THREE.Mesh | null): Promise<void> {
  const textures = await loadGrassTextures();
  if (!textures) return;
  for (const mesh of [lawnMesh, pitchMesh]) {
    if (!mesh) continue;
    const previous = mesh.material as THREE.Material;
    mesh.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.map,
      normalMap: textures.normalMap,
      roughnessMap: textures.roughnessMap,
      roughness: 1,
      metalness: 0,
      vertexColors: false,
    });
    previous.dispose();
  }
}

export function addParkShrubs(group: THREE.Group, shrub: ScannedPart, quality: Quality): void {
  const placements: Array<{ x: number; z: number; yaw: number; scale: number }> = [];
  const cap = quality === "low" ? 18 : quality === "medium" ? 32 : 48;
  for (const park of DRESSING.parks) {
    if (placements.length >= cap) break;
    if (!park.name && park.kind !== "park") continue;
    const c = ringCentroid(park.pts);
    if (!inVisualBounds(c.x, c.z, 40)) continue;
    const peri = polylineLength(park.pts);
    if (peri < 24) continue;
    const step = quality === "high" ? 9.5 : 13;
    for (let d = 2; d < peri && placements.length < cap; d += step) {
      const sample = samplePolyline(park.pts, d);
      if (!sample) continue;
      const inward = 1.7;
      const x = sample.x - Math.sin(sample.yaw) * inward;
      const z = sample.z - Math.cos(sample.yaw) * inward;
      const px = pointInRing(x, z, park.pts) ? x : sample.x;
      const pz = pointInRing(x, z, park.pts) ? z : sample.z;
      if (!pointInRing(px, pz, park.pts)) continue;
      if (onRacingSurface(px, pz, 0.6) || insideBuildingFootprint(px, pz, 0.4)) continue;
      placements.push({
        x: px,
        z: pz,
        yaw: sample.yaw,
        scale: 0.86 + ((park.id + Math.round(d)) % 7) * 0.04,
      });
    }
  }
  if (placements.length === 0) return;
  const mesh = new THREE.InstancedMesh(shrub.geometry, shrub.material, placements.length);
  mesh.name = "park-shrubs";
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.surface = "foliage";
  mesh.userData.kind = "vegetation";
  const dummy = new THREE.Object3D();
  placements.forEach((item, index) => {
    dummy.position.set(item.x, 0, item.z);
    dummy.rotation.set(0, item.yaw, 0);
    dummy.scale.setScalar(item.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  group.add(mesh);
}

function parkSpan(pts: number[]): number {
  const bounds = ringBounds(pts);
  return Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
}

function parkLawnColor(park: DressingPark, lawn: THREE.Color, garden: THREE.Color, meadow: THREE.Color): THREE.Color {
  const base = park.kind === "garden" ? garden : park.kind === "grassland" || park.kind === "grass" ? meadow : lawn;
  const color = base.clone();
  const u = unitHash(park.id);
  const v = unitHash(park.id ^ 0x9e3779b9);
  color.offsetHSL((u - 0.5) * 0.035, (v - 0.5) * 0.1, (u - 0.5) * 0.07);
  return color;
}

function woodFloorColor(id: number, woodFloor: THREE.Color): THREE.Color {
  const color = woodFloor.clone();
  const u = unitHash(id);
  color.offsetHSL((u - 0.5) * 0.03, 0.04, (u - 0.5) * 0.05);
  return color;
}

function pitchColor(id: number, pitch: THREE.Color): THREE.Color {
  const color = pitch.clone();
  const u = unitHash(id ^ 0x85ebca6b);
  color.offsetHSL((u - 0.5) * 0.02, 0.04, (u - 0.5) * 0.04);
  return color;
}

function addLawnMottle(lawns: MeshAccum, park: DressingPark, quality: Quality): void {
  const span = parkSpan(park.pts);
  if (span < 24) return;
  const origin = interiorOrigin(park.pts);
  if (!origin) return;
  const patches = quality === "high" ? (span >= 80 ? 7 : 4) : span >= 80 ? 4 : 2;
  for (let i = 0; i < patches; i++) {
    const ang = unitHash(park.id + i * 17) * Math.PI * 2;
    const dist = (0.18 + unitHash(park.id + i * 29) * 0.42) * span * 0.42;
    const x = origin.x + Math.cos(ang) * dist;
    const z = origin.z + Math.sin(ang) * dist;
    if (!pointInRing(x, z, park.pts) || distToRing(x, z, park.pts) < 3.2) continue;
    const rx = 3.4 + unitHash(park.id + i * 41) * Math.min(9, span * 0.08);
    const rz = 3.1 + unitHash(park.id + i * 53) * Math.min(8, span * 0.07);
    const color = parkLawnColor(park, new THREE.Color(0x348834), new THREE.Color(0x3f9a3a), new THREE.Color(0x3d8230));
    color.offsetHSL((unitHash(park.id + i * 7) - 0.5) * 0.04, 0.02, (unitHash(park.id + i * 11) - 0.45) * 0.08);
    addEllipse(lawns, park.pts, x, z, rx, rz, 0.024, color);
  }
}

function addEllipse(
  accum: MeshAccum,
  ring: number[],
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  y: number,
  color: THREE.Color,
): void {
  const steps = 10;
  const pts: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const x = cx + Math.cos(a) * rx;
    const z = cz + Math.sin(a) * rz;
    if (!pointInRing(x, z, ring)) return;
    pts.push(x, z);
  }
  pts.push(pts[0]!, pts[1]!);
  addPoly(accum, pts, y, color);
}

function unitHash(n: number): number {
  let x = n >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function addInteriorPaths(paths: MeshAccum, park: DressingPark, color: THREE.Color, quality: Quality): void {
  const bounds = ringBounds(park.pts);
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  const span = Math.max(spanX, spanZ);
  if (span < 22) return;
  const origin = interiorOrigin(park.pts);
  if (!origin) return;

  const major = spanX >= spanZ ? { x: 1, z: 0 } : { x: 0, z: 1 };
  const minor = spanX >= spanZ ? { x: 0, z: 1 } : { x: 1, z: 0 };
  const bend = (unitHash(park.id + 17) - 0.5) * Math.min(12, span * 0.09);
  addThroughPath(paths, park.pts, origin, major, park.name ? 2.15 : 1.7, 0.039, color, bend);
  if (span >= 40) {
    addThroughPath(paths, park.pts, origin, minor, park.name ? 1.75 : 1.45, 0.039, color, -bend * 0.7);
  }
  if (quality === "high" && span >= 90) {
    const diag = unitHash(park.id + 91) > 0.5 ? { x: 0.72, z: 0.72 } : { x: 0.72, z: -0.72 };
    addThroughPath(paths, park.pts, origin, diag, 1.5, 0.039, color, bend * 0.45);
  }
}

function interiorOrigin(pts: number[]): { x: number; z: number } | null {
  const c = ringCentroid(pts);
  if (pointInRing(c.x, c.z, pts)) return c;
  const bounds = ringBounds(pts);
  for (let i = 1; i <= 4; i++) {
    for (let j = 1; j <= 4; j++) {
      const x = bounds.minX + ((bounds.maxX - bounds.minX) * i) / 5;
      const z = bounds.minZ + ((bounds.maxZ - bounds.minZ) * j) / 5;
      if (pointInRing(x, z, pts)) return { x, z };
    }
  }
  return null;
}

function addThroughPath(
  paths: MeshAccum,
  ring: number[],
  origin: { x: number; z: number },
  dir: { x: number; z: number },
  width: number,
  y: number,
  color: THREE.Color,
  bend: number,
): void {
  const ahead = rayRingHit(origin.x, origin.z, dir.x, dir.z, ring);
  const back = rayRingHit(origin.x, origin.z, -dir.x, -dir.z, ring);
  if (!ahead || !back) return;
  const start = insetToward(ahead, origin, 1.4);
  const end = insetToward(back, origin, 1.4);
  const poly = curvedPath(start, end, origin, bend);
  addClippedRibbon(paths, poly, ring, width, y, color);
}

function insetToward(
  from: { x: number; z: number },
  toward: { x: number; z: number },
  dist: number,
): { x: number; z: number } {
  const dx = toward.x - from.x;
  const dz = toward.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return from;
  const t = Math.min(dist, len * 0.35) / len;
  return { x: from.x + dx * t, z: from.z + dz * t };
}

function curvedPath(
  start: { x: number; z: number },
  end: { x: number; z: number },
  origin: { x: number; z: number },
  bend: number,
): number[] {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dz) || 1;
  const cx = origin.x + (-dz / len) * bend;
  const cz = origin.z + (dx / len) * bend;
  const steps = Math.max(6, Math.round(len / 3.2));
  const pts: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push(u * u * start.x + 2 * u * t * cx + t * t * end.x, u * u * start.z + 2 * u * t * cz + t * t * end.z);
  }
  return pts;
}

function addClippedRibbon(
  accum: MeshAccum,
  poly: number[],
  ring: number[],
  width: number,
  y: number,
  color: THREE.Color,
): void {
  let run: number[] = [];
  const flush = (): void => {
    if (run.length >= 4) addRibbon(accum, run, width, y, color);
    run = [];
  };
  for (let i = 0; i < poly.length; i += 2) {
    const x = poly[i]!;
    const z = poly[i + 1]!;
    if (pointInRing(x, z, ring) && distToRing(x, z, ring) >= 0.7) run.push(x, z);
    else flush();
  }
  flush();
}

function distToRing(x: number, z: number, pts: number[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 2; i += 2) {
    best = Math.min(best, distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!));
  }
  return best;
}

function rayRingHit(
  ox: number,
  oz: number,
  dirX: number,
  dirZ: number,
  ring: number[],
): { x: number; z: number } | null {
  const len = Math.hypot(dirX, dirZ);
  if (len < 1e-6) return null;
  const dx = dirX / len;
  const dz = dirZ / len;
  let bestT = Infinity;
  let hit: { x: number; z: number } | null = null;
  for (let i = 0; i < ring.length - 2; i += 2) {
    const ax = ring[i]!;
    const az = ring[i + 1]!;
    const bx = ring[i + 2]!;
    const bz = ring[i + 3]!;
    const sx = bx - ax;
    const sz = bz - az;
    const denom = dx * sz - dz * sx;
    if (Math.abs(denom) < 1e-8) continue;
    const t = ((ax - ox) * sz - (az - oz) * sx) / denom;
    const u = ((ax - ox) * dz - (az - oz) * dx) / denom;
    if (t > 0.35 && u >= 0 && u <= 1 && t < bestT) {
      bestT = t;
      hit = { x: ox + dx * t, z: oz + dz * t };
    }
  }
  return hit;
}
