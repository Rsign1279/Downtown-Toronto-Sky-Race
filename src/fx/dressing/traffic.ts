import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { polylineLength, samplePolyline } from "./geom";
import { trafficCarGeometry } from "./geometries";
import { DressingRng } from "./rng";
import { DRESSING_SEED, type Quality } from "./types";

export interface TrafficAgent {
  pts: number[];
  distance: number;
  speed: number;
  length: number;
  tint: number;
}

export function buildTraffic(quality: Quality, circuitId: string | null): { agents: TrafficAgent[]; mesh: THREE.InstancedMesh | null; group: THREE.Group } {
  const group = new THREE.Group();
  group.name = "dressing-traffic";
  const circuit = circuitId ? CITY.circuits.find((item) => item.id === circuitId) : null;
  const closed = new Set(circuit?.streets ?? []);
  const roads = CITY.roads.filter(
    (road) =>
      road.pts.length >= 4 &&
      road.kind !== "motorway" &&
      road.kind !== "motorway_link" &&
      !closed.has(road.name) &&
      polylineLength(road.pts) > 40,
  );
  const rng = new DressingRng(DRESSING_SEED ^ 0x77);
  const count = quality === "low" ? 6 : quality === "medium" ? 14 : 24;
  const agents: TrafficAgent[] = [];
  for (let i = 0; i < count && roads.length > 0; i++) {
    const road = roads[rng.int(0, roads.length - 1)]!;
    const length = polylineLength(road.pts);
    agents.push({
      pts: road.pts,
      distance: rng.range(0, length),
      speed: rng.range(7, 13),
      length,
      tint: rng.next(),
    });
  }
  let mesh: THREE.InstancedMesh | null = null;
  if (agents.length > 0) {
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.18 });
    mesh = new THREE.InstancedMesh(trafficCarGeometry(), material, agents.length);
    mesh.name = "ambient-traffic";
    mesh.userData.surface = "carpaint";
    mesh.userData.kind = "car";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.Color();
    agents.forEach((agent, index) => {
      color.setHSL(agent.tint, 0.35, 0.42);
      mesh!.setColorAt(index, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }
  return { agents, mesh, group };
}

export function updateTraffic(agents: TrafficAgent[], mesh: THREE.InstancedMesh | null, dt: number): void {
  if (!mesh) return;
  const dummy = new THREE.Object3D();
  agents.forEach((agent, index) => {
    agent.distance = (agent.distance + agent.speed * dt) % Math.max(8, agent.length);
    const sample = samplePolyline(agent.pts, agent.distance);
    if (!sample) return;
    dummy.position.set(sample.x, 0.02, sample.z);
    dummy.rotation.set(0, sample.yaw, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
}
