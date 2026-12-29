import * as THREE from "three";
import { DRESSING, type DressingRail } from "./data";
import { inVisualBounds, polylineLength, samplePolyline } from "./geom";
import { addRibbon, MeshAccum, meshFrom, surfaceMaterial } from "./mesh";
import { trainGeometry } from "./geometries";
import type { Quality } from "./types";

export interface TrainAgent {
  pts: number[];
  distance: number;
  speed: number;
  length: number;
}

export function mainlineRails(): DressingRail[] {
  return DRESSING.rail.filter((rail) => {
    if (rail.kind !== "rail") return false;
    if (rail.service === "yard" || rail.service === "crossover") return false;
    const mid = samplePolyline(rail.pts, polylineLength(rail.pts) * 0.5);
    return Boolean(mid && inVisualBounds(mid.x, mid.z, 80));
  });
}

export function buildRail(quality: Quality): { group: THREE.Group; trains: TrainAgent[]; mesh: THREE.InstancedMesh | null } {
  const group = new THREE.Group();
  group.name = "dressing-rail";
  const ballast = new MeshAccum();
  const steel = new MeshAccum();
  const ballastColor = new THREE.Color(0x6a6258);
  const steelColor = new THREE.Color(0x8d9398);
  const rails = mainlineRails();
  const limit = quality === "low" ? 80 : quality === "medium" ? 180 : rails.length;
  rails.slice(0, limit).forEach((rail) => {
    addRibbon(ballast, rail.pts, 4.4, 0.03, ballastColor);
    addRibbon(steel, rail.pts, 0.09, 0.07, steelColor, -0.72);
    addRibbon(steel, rail.pts, 0.09, 0.07, steelColor, 0.72);
  });
  const ballastMesh = meshFrom(ballast, surfaceMaterial(0.9), "rail-ballast", "stone", "road");
  const steelMesh = meshFrom(steel, surfaceMaterial(0.35, 0.5), "rail-steel", "metal", "road");
  if (ballastMesh) group.add(ballastMesh);
  if (steelMesh) group.add(steelMesh);

  const trains: TrainAgent[] = [];
  const trainCount = quality === "low" ? 1 : quality === "medium" ? 2 : 4;
  const candidates = rails.filter((rail) => rail.usage === "main" && polylineLength(rail.pts) > 80);
  for (let i = 0; i < Math.min(trainCount, candidates.length); i++) {
    const rail = candidates[i]!;
    trains.push({
      pts: rail.pts,
      distance: (i * 90) % Math.max(40, polylineLength(rail.pts) - 20),
      speed: 11 + i * 1.4,
      length: polylineLength(rail.pts),
    });
  }

  let mesh: THREE.InstancedMesh | null = null;
  if (trains.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55 });
    mesh = new THREE.InstancedMesh(trainGeometry(), material, trains.length * 3);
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
    for (let car = 0; car < 3; car++) {
      const sample = samplePolyline(train.pts, Math.max(0, train.distance - car * 15.2));
      if (!sample) continue;
      dummy.position.set(sample.x, 0.05, sample.z);
      dummy.rotation.set(0, sample.yaw, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
  }
  mesh.count = index;
  mesh.instanceMatrix.needsUpdate = true;
}
