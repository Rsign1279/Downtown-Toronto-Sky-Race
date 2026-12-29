import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { DRESSING } from "./data";
import { inVisualBounds, pointInRing, ringCentroid, samplePolyline, polylineLength } from "./geom";
import { addPoly, addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import { boatGeometry } from "./geometries";
import { DressingRng } from "./rng";
import { DRESSING_SEED, type Placement, type Quality } from "./types";

export function buildWaterfront(quality: Quality): { group: THREE.Group; boats: Placement[]; mesh: THREE.InstancedMesh | null } {
  const group = new THREE.Group();
  group.name = "dressing-waterfront";
  const quays = new MeshAccum();
  const piers = new MeshAccum();
  const quayColor = new THREE.Color(0x9a9488);
  const pierColor = new THREE.Color(0x8b8478);
  addRibbon(quays, CITY.water.shoreline, 7.5, 0.08, quayColor, 3.2);
  for (const pier of DRESSING.piers) {
    addRibbon(piers, pier.pts, pier.closed ? 6 : 4.2, 0.12, pierColor);
  }
  for (const wall of DRESSING.breakwaters) {
    addRibbon(piers, wall.pts, 3.2, 0.16, quayColor);
  }
  const marinaFill = new MeshAccum();
  for (const marina of DRESSING.marinas) {
    addPoly(marinaFill, marina.pts, 0.03, new THREE.Color(0x1a4a68));
  }
  const quayMesh = meshFrom(quays, surfaceMaterial(0.86), "waterfront-quays", "concrete", "road");
  const pierMesh = meshFrom(piers, surfaceMaterial(0.8), "waterfront-piers", "concrete", "road");
  const marinaMesh = meshFrom(marinaFill, surfaceMaterial(0.28, 0.18), "waterfront-marinas", "water", "water");
  for (const mesh of [quayMesh, pierMesh, marinaMesh]) {
    if (mesh) group.add(mesh);
  }

  const boats = planBoats(quality);
  let mesh: THREE.InstancedMesh | null = null;
  if (boats.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.48 });
    mesh = new THREE.InstancedMesh(boatGeometry(), material, boats.length);
    mesh.name = "harbour-boats";
    mesh.userData.surface = "metal";
    mesh.userData.kind = "prop";
    const dummy = new THREE.Object3D();
    boats.forEach((boat, index) => {
      dummy.position.set(boat.x, boat.y, boat.z);
      dummy.rotation.set(0, boat.yaw, 0);
      dummy.scale.setScalar(boat.scale);
      dummy.updateMatrix();
      mesh!.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
  return { group, boats, mesh };
}

export function planBoats(quality: Quality): Placement[] {
  const rng = new DressingRng(DRESSING_SEED ^ 0x51);
  const count = quality === "low" ? 8 : quality === "medium" ? 16 : 28;
  const boats: Placement[] = [];
  const shore = CITY.water.shoreline;
  const length = polylineLength(shore);
  for (let i = 0; i < count; i++) {
    const sample = samplePolyline(shore, ((i + 0.5) / count) * length);
    if (!sample) continue;
    const dist = 36 + rng.range(0, 90);
    const x = sample.x + rng.signed() * 18;
    const z = sample.z - dist;
    if (!inVisualBounds(x, z, 40)) continue;
    boats.push({
      x,
      y: 0.05,
      z,
      yaw: rng.range(0, Math.PI * 2),
      scale: rng.range(1.15, 1.8),
      variant: rng.int(0, 3),
      tint: rng.next(),
    });
  }
  const harbour = [
    { x: -620, z: -820 },
    { x: -480, z: -860 },
    { x: -340, z: -900 },
    { x: -180, z: -940 },
    { x: -40, z: -980 },
    { x: 120, z: -1020 },
    { x: -700, z: -1100 },
    { x: -250, z: -1120 },
  ];
  for (const spot of harbour) {
    boats.push({
      x: spot.x + rng.signed() * 16,
      y: 0.05,
      z: spot.z + rng.signed() * 16,
      yaw: rng.range(0, Math.PI * 2),
      scale: rng.range(1.3, 2.1),
      variant: rng.int(0, 3),
      tint: rng.next(),
    });
  }
  for (const marina of DRESSING.marinas) {
    const c = ringCentroid(marina.pts);
    if (!pointInRing(c.x, c.z, marina.pts)) continue;
    boats.push({
      x: c.x,
      y: 0.05,
      z: c.z,
      yaw: rng.range(0, Math.PI * 2),
      scale: 1.1,
      variant: 1,
      tint: 0.4,
    });
  }
  return boats;
}

export function updateBoats(boats: Placement[], mesh: THREE.InstancedMesh | null, time: number): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  boats.forEach((boat, index) => {
    dummy.position.set(boat.x, 0.05 + Math.sin(time * 0.8 + boat.tint * 6) * 0.06, boat.z);
    dummy.rotation.set(Math.sin(time * 0.5 + index) * 0.03, boat.yaw, Math.cos(time * 0.4 + index) * 0.02);
    dummy.scale.setScalar(boat.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
}
