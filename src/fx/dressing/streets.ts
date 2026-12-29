import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { DRESSING } from "./data";
import { addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import type { Quality } from "./types";

const RED_STREETS = new Set(["King Street West", "King Street East"]);

export function buildStreets(quality: Quality): THREE.Group {
  const group = new THREE.Group();
  group.name = "dressing-streets";
  const red = new MeshAccum();
  const bikes = new MeshAccum();
  const walks = new MeshAccum();
  const wires = new MeshAccum();
  const rails = new MeshAccum();
  const redColor = new THREE.Color(0xb4232c);
  const bikeColor = new THREE.Color(0x2f6b3c);
  const walkColor = new THREE.Color(0xe8e2d4);
  const wireColor = new THREE.Color(0x2a2e32);
  const railColor = new THREE.Color(0x9aa1a6);
  const bikeNames = new Set(DRESSING.bikeStreets.map((item) => item.name));

  for (const road of CITY.roads) {
    if (RED_STREETS.has(road.name)) {
      addRibbon(red, road.pts, Math.min(4.2, road.width * 0.55), 0.052, redColor, 0);
    }
    if (road.tram) {
      addRibbon(rails, road.pts, 0.08, 0.058, railColor, -0.72);
      addRibbon(rails, road.pts, 0.08, 0.058, railColor, 0.72);
      if (quality !== "low") addOverhead(wires, road.pts, wireColor, quality === "high" ? 22 : 34);
    }
    if (bikeNames.has(road.name) && road.kind !== "motorway") {
      const offset = road.width * 0.5 - 0.85;
      addRibbon(bikes, road.pts, 1.35, 0.046, bikeColor, offset);
      if (quality === "high") addRibbon(bikes, road.pts, 1.35, 0.046, bikeColor, -offset);
    }
  }

  if (quality !== "low") {
    for (const path of DRESSING.cycleways) {
      if (path.side === "path") addRibbon(bikes, path.pts, 1.6, 0.04, bikeColor);
    }
  }

  addCrosswalks(walks, walkColor, quality);

  const redMesh = meshFrom(red, surfaceMaterial(0.72), "red-transit-lanes", "asphalt", "road");
  const bikeMesh = meshFrom(bikes, surfaceMaterial(0.7), "bike-lanes", "asphalt", "road");
  const walkMesh = meshFrom(walks, surfaceMaterial(0.62), "crosswalks", "asphalt", "road");
  const wireMesh = meshFrom(wires, surfaceMaterial(0.45, 0.35), "streetcar-wires", "metal", "prop");
  const railMesh = meshFrom(rails, surfaceMaterial(0.38, 0.45), "dressing-tram-rails", "metal", "road");
  for (const mesh of [redMesh, bikeMesh, walkMesh, wireMesh, railMesh]) {
    if (mesh) group.add(mesh);
  }
  return group;
}

function addOverhead(accum: MeshAccum, pts: number[], color: THREE.Color, step: number): void {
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
    accum.quad(ax, 5.35, az, bx, 5.35, bz, bx, 5.4, bz, ax, 5.4, az, color);
    let dist = step - carry;
    while (dist < len) {
      const t = dist / len;
      const x = ax + dx * t;
      const z = az + dz * t;
      const nx = (-dz / len) * 0.05;
      const nz = (dx / len) * 0.05;
      accum.quad(x - nx, 0, z - nz, x + nx, 0, z + nz, x + nx, 5.4, z + nz, x - nx, 5.4, z - nz, color);
      dist += step;
    }
    carry = (carry + len) % step;
  }
}

function addCrosswalks(accum: MeshAccum, color: THREE.Color, quality: Quality): void {
  const stride = quality === "low" ? 2 : 1;
  CITY.signs.forEach((sign, index) => {
    if (index % stride !== 0) return;
    for (let i = -3; i <= 3; i++) {
      const x = sign.x - 6.5 + i * 0.55;
      const z = sign.z - 6.5;
      accum.quad(x - 0.16, 0.05, z - 1.6, x + 0.16, 0.05, z - 1.6, x + 0.16, 0.05, z + 1.6, x - 0.16, 0.05, z + 1.6, color);
    }
  });
}

export function redLaneStreetNames(): string[] {
  return [...RED_STREETS];
}
