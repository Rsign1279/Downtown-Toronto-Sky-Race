import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { DRESSING } from "./data";
import { addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import type { Quality } from "./types";

const RED_STREETS = new Set(["King Street West", "King Street East"]);
const BIKE_WIDTH = 1.45;
const PATH_WIDTH = 1.5;
const EDGE_WIDTH = 0.18;
const SIGN_REACH = 18;

const Y_RED = 0.041;
const Y_GREEN = 0.044;
const Y_BIKE = 0.048;
const Y_WALK = 0.052;
const Y_GROOVE = 0.039;
const Y_RAIL = 0.061;
const Y_POLE = 0.036;
const WIRE_Y = 5.48;

export function buildStreets(quality: Quality): THREE.Group {
  const group = new THREE.Group();
  group.name = "dressing-streets";
  const red = new MeshAccum();
  const bikes = new MeshAccum();
  const walks = new MeshAccum();
  const wires = new MeshAccum();
  const rails = new MeshAccum();
  const redColor = new THREE.Color(0xd23a3e);
  const pathPave = new THREE.Color(0x524e46);
  const conflictGreen = new THREE.Color(0x3c5344);
  const paintWhite = new THREE.Color(0xf7f2e6);
  const walkColor = new THREE.Color(0xffffff);
  const wireColor = new THREE.Color(0x1c2126);
  const grooveColor = new THREE.Color(0x14181c);
  const railColor = new THREE.Color(0x3e454b);
  const poleBase = new THREE.Color(0x2a3036);
  const bikeSides = new Map(DRESSING.bikeStreets.map((item) => [item.name, item.side]));
  const wear = new THREE.Color();

  for (const road of CITY.roads) {
    if (RED_STREETS.has(road.name)) {
      addWornTransitLane(red, road.pts, Math.min(4.35, road.width * 0.36), Y_RED, redColor, wear, paintWhite);
    }
    if (road.tram) {
      addRailGroove(rails, road.pts, grooveColor, railColor);
      if (quality !== "low") addOverhead(wires, road.pts, road.width, wireColor, poleBase, quality === "high" ? 26 : 38);
    }
    const side = bikeSides.get(road.name);
    if (side && road.kind !== "motorway") {
      const offsets = laneOffsets(side, road.width, quality);
      for (const offset of offsets) {
        addBikeEdges(bikes, road.pts, offset, paintWhite, quality);
        addConflictPatches(bikes, road, offset, conflictGreen);
        if (quality !== "low") addBikeMarks(bikes, road.pts, offset, paintWhite, quality);
      }
    }
  }

  if (quality !== "low") {
    for (const path of DRESSING.cycleways) {
      if (path.side !== "path") continue;
      addRibbon(bikes, path.pts, PATH_WIDTH, 0.04, pathPave);
      addRibbon(bikes, path.pts, EDGE_WIDTH, Y_BIKE, paintWhite, PATH_WIDTH * 0.5 - 0.05);
      addRibbon(bikes, path.pts, EDGE_WIDTH, Y_BIKE, paintWhite, -(PATH_WIDTH * 0.5 - 0.05));
    }
  }

  addCrosswalks(walks, walkColor, quality);

  const redMat = paintMaterial(0.72);
  const bikeMat = paintMaterial(0.78);
  const walkMat = paintMaterial(0.5);
  const wireMat = surfaceMaterial(0.48, 0.22);
  const railMat = surfaceMaterial(0.42, 0.62);
  redMat.side = THREE.DoubleSide;
  bikeMat.side = THREE.DoubleSide;
  walkMat.side = THREE.DoubleSide;
  wireMat.side = THREE.DoubleSide;
  railMat.side = THREE.DoubleSide;
  const redMesh = meshFrom(red, redMat, "red-transit-lanes", "asphalt", "road");
  const bikeMesh = meshFrom(bikes, bikeMat, "bike-lanes", "asphalt", "road");
  const walkMesh = meshFrom(walks, walkMat, "crosswalks", "asphalt", "road");
  const wireMesh = meshFrom(wires, wireMat, "streetcar-wires", "metal", "prop");
  const railMesh = meshFrom(rails, railMat, "dressing-tram-rails", "metal", "road");
  for (const mesh of [redMesh, bikeMesh, walkMesh, wireMesh, railMesh]) {
    if (mesh) group.add(mesh);
  }
  return group;
}

function paintMaterial(roughness: number): THREE.MeshStandardMaterial {
  const material = surfaceMaterial(roughness);
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -2;
  return material;
}

function laneOffsets(side: string, roadWidth: number, quality: Quality): number[] {
  const offset = Math.max(0.78, roadWidth * 0.5 - 0.88);
  if (quality !== "high") {
    return side === "right" ? [-offset] : [offset];
  }
  if (side === "left") return [offset];
  if (side === "right") return [-offset];
  return [offset, -offset];
}

function addBikeEdges(
  accum: MeshAccum,
  pts: number[],
  offset: number,
  color: THREE.Color,
  quality: Quality,
): void {
  const inner = offset - Math.sign(offset || 1) * (BIKE_WIDTH * 0.5 - 0.04);
  addRibbon(accum, pts, EDGE_WIDTH, Y_BIKE, color, inner);
  if (quality === "low") return;
  const outer = offset + Math.sign(offset || 1) * (BIKE_WIDTH * 0.5 - 0.04);
  addRibbon(accum, pts, EDGE_WIDTH * 0.85, Y_BIKE, color, outer);
}

function addConflictPatches(
  accum: MeshAccum,
  road: { pts: number[]; width: number },
  offset: number,
  color: THREE.Color,
): void {
  const reach = road.width * 0.5 + SIGN_REACH;
  for (const sign of CITY.signs) {
    const hit = closestOnRoad(road.pts, sign.x, sign.z);
    if (!hit || hit.dist > reach) continue;
    addOrientedPatch(accum, hit.px, hit.pz, hit.tx, hit.tz, 2.6, BIKE_WIDTH * 0.72, Y_GREEN, color, offset);
  }
}

function addBikeMarks(accum: MeshAccum, pts: number[], offset: number, color: THREE.Color, quality: Quality): void {
  const step = quality === "high" ? 42 : 58;
  let carry = 14;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.3) continue;
    let dist = step - carry;
    while (dist < len) {
      const t = dist / len;
      const x = ax + dx * t;
      const z = az + dz * t;
      addOrientedPatch(accum, x, z, dx, dz, 1.05, 0.09, Y_BIKE + 0.002, color, offset);
      if (quality === "high") {
        addOrientedPatch(accum, x, z, dx, dz, 0.42, 0.42, Y_BIKE + 0.002, color, offset);
      }
      dist += step;
    }
    carry = (carry + len) % step;
  }
}

function addWornTransitLane(
  accum: MeshAccum,
  pts: number[],
  width: number,
  y: number,
  color: THREE.Color,
  wear: THREE.Color,
  barColor: THREE.Color,
): void {
  let traveled = 0;
  let barCarry = 6;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.max(1, Math.ceil(len / 2.4));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const x0 = ax + dx * t0;
      const z0 = az + dz * t0;
      const x1 = ax + dx * t1;
      const z1 = az + dz * t1;
      const along = traveled + len * t0;
      const fade = 0.5 + 0.5 * Math.sin(along * 0.19 + x0 * 0.07);
      const chip = 0.5 + 0.5 * Math.sin(along * 0.41);
      const half = width * 0.5 * (0.96 + 0.04 * fade);
      wear.copy(color).offsetHSL(0.004 * (fade - 0.5), -0.03 * fade, 0.025 * fade - 0.01);
      if (chip < 0.08) wear.offsetHSL(0, -0.08, -0.04);
      accum.quad(
        x0 + nx * half, y, z0 + nz * half,
        x1 + nx * half, y, z1 + nz * half,
        x1 - nx * half, y, z1 - nz * half,
        x0 - nx * half, y, z0 - nz * half,
        wear,
      );
    }
    let dist = 11 - barCarry;
    while (dist < len) {
      const t = dist / len;
      addOrientedPatch(accum, ax + dx * t, az + dz * t, dx, dz, 0.28, width * 0.92, y + 0.002, barColor, 0);
      dist += 11;
    }
    barCarry = (barCarry + len) % 11;
    traveled += len;
  }
}

function addRailGroove(accum: MeshAccum, pts: number[], groove: THREE.Color, steel: THREE.Color): void {
  for (const offset of [-0.72, 0.72]) {
    addRibbon(accum, pts, 0.38, Y_GROOVE, groove, offset);
    addRibbon(accum, pts, 0.09, 0.048, groove, offset);
    addRibbon(accum, pts, 0.045, Y_RAIL, steel, offset);
  }
}

function closestOnRoad(
  pts: number[],
  x: number,
  z: number,
): { dist: number; px: number; pz: number; tx: number; tz: number } | null {
  let best = Infinity;
  let px = 0;
  let pz = 0;
  let tx = 1;
  let tz = 0;
  let found = false;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-8) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    const qx = ax + dx * t;
    const qz = az + dz * t;
    const dist = Math.hypot(x - qx, z - qz);
    if (dist < best) {
      best = dist;
      px = qx;
      pz = qz;
      tx = dx;
      tz = dz;
      found = true;
    }
  }
  return found ? { dist: best, px, pz, tx, tz } : null;
}

function addOrientedPatch(
  accum: MeshAccum,
  x: number,
  z: number,
  tx: number,
  tz: number,
  length: number,
  width: number,
  y: number,
  color: THREE.Color,
  offset: number,
): void {
  const len = Math.hypot(tx, tz) || 1;
  const ux = tx / len;
  const uz = tz / len;
  const nx = -uz;
  const nz = ux;
  const hx = ux * length * 0.5;
  const hz = uz * length * 0.5;
  const wx = nx * width * 0.5;
  const wz = nz * width * 0.5;
  const ox = nx * offset;
  const oz = nz * offset;
  accum.quad(
    x - hx + ox + wx, y, z - hz + oz + wz,
    x + hx + ox + wx, y, z + hz + oz + wz,
    x + hx + ox - wx, y, z + hz + oz - wz,
    x - hx + ox - wx, y, z - hz + oz - wz,
    color,
  );
}

function addOverhead(
  accum: MeshAccum,
  pts: number[],
  roadWidth: number,
  color: THREE.Color,
  baseColor: THREE.Color,
  step: number,
): void {
  const curb = roadWidth * 0.5 + 1.45;
  let carry = 0;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.3) continue;
    const ux = dx / len;
    const uz = dz / len;
    const segs = Math.max(1, Math.ceil(len / 8));
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const sag0 = 0.18 * Math.sin(Math.PI * t0);
      const sag1 = 0.18 * Math.sin(Math.PI * t1);
      addThinWire(
        accum,
        ax + dx * t0, WIRE_Y - sag0, az + dz * t0,
        ax + dx * t1, WIRE_Y - sag1, az + dz * t1,
        color,
      );
    }
    let dist = step - carry;
    while (dist < len) {
      const t = dist / len;
      const x = ax + dx * t;
      const z = az + dz * t;
      const px = x + (-uz) * curb;
      const pz = z + ux * curb;
      addPole(accum, px, pz, ux, uz, color, baseColor);
      addThinWire(accum, px, WIRE_Y + 0.08, pz, x, WIRE_Y, z, color);
      dist += step;
    }
    carry = (carry + len) % step;
  }
}

function addThinWire(
  accum: MeshAccum,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  color: THREE.Color,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * 0.018;
  const nz = (dx / len) * 0.018;
  accum.quad(ax + nx, ay, az + nz, bx + nx, by, bz + nz, bx - nx, by, bz - nz, ax - nx, ay, az - nz, color);
  accum.quad(ax, ay - 0.016, az, bx, by - 0.016, bz, bx, by + 0.016, bz, ax, ay + 0.016, az, color);
}

function addPole(
  accum: MeshAccum,
  x: number,
  z: number,
  ux: number,
  uz: number,
  color: THREE.Color,
  baseColor: THREE.Color,
): void {
  const nx = -uz;
  const nz = ux;
  const base = 0.18;
  accum.quad(
    x - ux * base - nx * base, Y_POLE, z - uz * base - nz * base,
    x + ux * base - nx * base, Y_POLE, z + uz * base - nz * base,
    x + ux * base + nx * base, Y_POLE, z + uz * base + nz * base,
    x - ux * base + nx * base, Y_POLE, z - uz * base + nz * base,
    baseColor,
  );
  const shaft = 0.055;
  accum.quad(
    x - nx * shaft, Y_POLE, z - nz * shaft,
    x + nx * shaft, Y_POLE, z + nz * shaft,
    x + nx * shaft, WIRE_Y + 0.18, z + nz * shaft,
    x - nx * shaft, WIRE_Y + 0.18, z - nz * shaft,
    color,
  );
  accum.quad(
    x - ux * shaft, Y_POLE, z - uz * shaft,
    x + ux * shaft, Y_POLE, z + uz * shaft,
    x + ux * shaft, WIRE_Y + 0.18, z + uz * shaft,
    x - ux * shaft, WIRE_Y + 0.18, z - uz * shaft,
    color,
  );
}

function addCrosswalks(accum: MeshAccum, color: THREE.Color, quality: Quality): void {
  const stride = quality === "low" ? 2 : 1;
  CITY.signs.forEach((sign, index) => {
    if (index % stride !== 0) return;
    for (const road of CITY.roads) {
      if (road.kind === "motorway" || road.kind === "motorway_link") continue;
      const hit = closestOnRoad(road.pts, sign.x, sign.z);
      if (!hit || hit.dist > 14) continue;
      const bars = quality === "low" ? 6 : 8;
      const span = Math.min(road.width * 0.82, 10.2);
      const gap = span / bars;
      for (let i = 0; i < bars; i++) {
        const across = -span * 0.5 + (i + 0.5) * gap;
        addOrientedPatch(accum, hit.px, hit.pz, hit.tx, hit.tz, 3.8, Math.max(0.48, gap * 0.62), Y_WALK, color, across);
      }
    }
  });
}

export function redLaneStreetNames(): string[] {
  return [...RED_STREETS];
}
