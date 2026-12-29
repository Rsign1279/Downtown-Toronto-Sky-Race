import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { driveCircuit } from "../src/sim/autopilot";
import { Simulation } from "../src/sim/simulation";
import { collideObbWalls, nearestRoad, type Obb } from "../src/sim/world";
import { vec3 } from "../src/sim/math";
import { CITY, landmarkById, projectLatLon } from "../src/world/cityData";
import { circuitBarrierCount, circuitEdges, createTorontoWorld } from "../src/world/cityWorld";
import { buildCityGroup, measureCityRender } from "../src/render/cityScene";
import { SIM_DT } from "./helpers";

const REFERENCES: Record<string, { lat: number; lon: number }> = {
  "cn-tower": { lat: 43.642567, lon: -79.387054 },
  "rogers-centre": { lat: 43.64139, lon: -79.38917 },
  "union-station": { lat: 43.64444, lon: -79.38028 },
  "city-hall": { lat: 43.65333, lon: -79.38389 },
  "nathan-phillips-square": { lat: 43.6525, lon: -79.38361 },
  gooderham: { lat: 43.648366, lon: -79.374284 },
};

const DISTANCE_PAIRS: Array<[string, string]> = [
  ["cn-tower", "rogers-centre"],
  ["cn-tower", "union-station"],
  ["union-station", "city-hall"],
  ["city-hall", "nathan-phillips-square"],
  ["union-station", "gooderham"],
  ["cn-tower", "gooderham"],
  ["rogers-centre", "city-hall"],
];

function carObb(x: number, z: number, yaw: number): Obb {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    center: vec3(x, 0.7, z),
    axisX: vec3(c, 0, s),
    axisY: vec3(0, 1, 0),
    axisZ: vec3(-s, 0, c),
    half: vec3(0.95, 0.6, 2.2),
  };
}

function linePoints(line: number[]): Array<{ x: number; z: number }> {
  const points: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < line.length; i += 2) points.push({ x: line[i]!, z: line[i + 1]! });
  return points;
}

describe("downtown Toronto world", () => {
  it("places landmarks within 40 m of independent published coordinates", () => {
    for (const [id, ref] of Object.entries(REFERENCES)) {
      const landmark = landmarkById(id);
      const projected = projectLatLon(ref.lat, ref.lon);
      const delta = Math.hypot(landmark.x - projected.x, landmark.z - projected.z);
      expect(delta, id).toBeLessThan(40);
    }
  });

  it("matches real distances between landmarks within 25 m", () => {
    for (const [a, b] of DISTANCE_PAIRS) {
      const left = REFERENCES[a]!;
      const right = REFERENCES[b]!;
      const pa = projectLatLon(left.lat, left.lon);
      const pb = projectLatLon(right.lat, right.lon);
      const real = Math.hypot(pa.x - pb.x, pa.z - pb.z);
      const la = landmarkById(a);
      const lb = landmarkById(b);
      const baked = Math.hypot(la.x - lb.x, la.z - lb.z);
      expect(Math.abs(baked - real), `${a} to ${b}`).toBeLessThan(25);
    }
  });

  it("includes the required landmarks, lake shoreline, Gardiner, and street names", () => {
    const ids = CITY.landmarks.map((landmark) => landmark.id);
    expect(ids).toEqual(expect.arrayContaining([
      "cn-tower",
      "rogers-centre",
      "union-station",
      "city-hall",
      "nathan-phillips-square",
      "gooderham",
    ]));
    expect(CITY.water.shoreline.length).toBeGreaterThan(40);
    expect(CITY.gardiner.length).toBeGreaterThan(4);
    expect(CITY.roads.some((road) => road.name === "King Street West" && road.tram)).toBe(true);
    expect(CITY.signs.some((sign) => sign.a.includes("King") || sign.b.includes("King"))).toBe(true);
    expect(CITY.signs.some((sign) => sign.a.includes("Front") || sign.b.includes("Front"))).toBe(true);
    expect(CITY.source.attribution).toContain("OpenStreetMap");
    expect(CITY.buildings.length).toBeGreaterThan(2000);
  });

  it("keeps three closed circuits on real streets with checkpoint data", () => {
    expect(CITY.circuits).toHaveLength(3);
    const characters = new Set(CITY.circuits.map((circuit) => circuit.character));
    expect(characters.size).toBe(3);
    for (const circuit of CITY.circuits) {
      const points = linePoints(circuit.line);
      const first = points[0]!;
      const last = points[points.length - 1]!;
      expect(Math.hypot(first.x - last.x, first.z - last.z)).toBeLessThan(0.2);
      expect(circuit.length).toBeGreaterThan(600);
      expect(circuit.checkpoints.length).toBeGreaterThan(10);
      expect(circuit.cornerGaps.every((gap) => gap < 1)).toBe(true);
      let length = 0;
      for (let i = 1; i < points.length; i++) {
        const step = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
        expect(step).toBeLessThan(6);
        length += step;
      }
      expect(Math.abs(length - circuit.length)).toBeLessThan(2);
      const world = createTorontoWorld(circuit.id);
      expect(circuitBarrierCount(world)).toBeGreaterThan(points.length);
      const edges = circuitEdges(circuit);
      expect(edges.left.length).toBe(edges.right.length);
    }
  });

  it("leaves each racing line clear of walls", () => {
    for (const circuit of CITY.circuits) {
      const world = createTorontoWorld(circuit.id);
      const points = linePoints(circuit.line);
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i]!;
        const b = points[i + 1]!;
        const yaw = Math.atan2(b.x - a.x, b.z - a.z);
        const hits = collideObbWalls(world, carObb(a.x, a.z, yaw));
        expect(hits, `${circuit.id} blocked at ${i}`).toEqual([]);
      }
    }
  });

  it("keeps free roam spawn on Front Street West and off the lake", () => {
    const world = createTorontoWorld(null);
    const road = nearestRoad(world, world.spawn.x, world.spawn.z, 12);
    expect(road?.road.name).toBe("Front Street West");
    expect(circuitBarrierCount(world)).toBe(0);
    const sim = new Simulation({ carId: "harbor-gt", world: "toronto" });
    sim.setInput({ throttle: 0.7, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 6; i++) sim.step(SIM_DT);
    const telemetry = sim.telemetry();
    expect(telemetry.finite).toBe(true);
    expect(telemetry.position.y).toBeGreaterThan(0.1);
    expect(telemetry.speedKmh).toBeGreaterThan(20);
  });
});

describe("circuit driving and collision abuse", () => {
  for (const circuit of CITY.circuits) {
    it(`lets an automated driver complete ${circuit.id}`, () => {
      const sim = new Simulation({ carId: "harbor-gt", world: "toronto", circuitId: circuit.id });
      const result = driveCircuit(sim, circuit.id, 170);
      expect(result.finite).toBe(true);
      expect(result.minY).toBeGreaterThan(0.05);
      expect(result.maxAbsY).toBeLessThan(3);
      expect(result.checkpointsHit).toBeGreaterThanOrEqual(circuit.checkpoints.length - 1);
      expect(result.distance).toBeGreaterThan(circuit.length * 0.85);
      expect(result.time).toBeGreaterThan(25);
      expect(result.completed).toBe(true);
    }, 180000);
  }

  it("stops a fast car at circuit barriers, buildings, the shoreline, and the map edge", () => {
    const circuit = CITY.circuits[1]!;
    const sim = new Simulation({ carId: "lakeshore-rs", world: "toronto", circuitId: circuit.id });
    const start = circuit.checkpoints[2]!;
    sim.teleport(start.x, start.z, start.heading + Math.PI / 2);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 4; i++) sim.step(SIM_DT);
    expect(sim.telemetry().finite).toBe(true);
    expect(sim.vehicle.position.y).toBeGreaterThan(0.05);
    const line = linePoints(circuit.line);
    let nearest = Infinity;
    for (const point of line) {
      nearest = Math.min(nearest, Math.hypot(point.x - sim.vehicle.position.x, point.z - sim.vehicle.position.z));
    }
    expect(nearest).toBeLessThan(14);

    const shore = CITY.water.shoreline;
    const sx = shore[80]!;
    const sz = shore[81]!;
    sim.setCourse(null);
    sim.teleport(sx, sz + 18, Math.PI);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 5; i++) sim.step(SIM_DT);
    expect(sim.telemetry().finite).toBe(true);
    expect(sim.vehicle.position.z).toBeGreaterThan(sz - 8);
    expect(sim.vehicle.position.y).toBeGreaterThan(0.05);

    sim.teleport(-1900, 200, -Math.PI / 2);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 6; i++) sim.step(SIM_DT);
    expect(sim.vehicle.position.x).toBeGreaterThan(-2060);
    expect(sim.vehicle.position.y).toBeGreaterThan(-1);

    const tower = landmarkById("cn-tower");
    sim.teleport(tower.x + 28, tower.z, -Math.PI / 2);
    sim.setInput({ throttle: 1, brake: 0, steer: 0 });
    for (let i = 0; i < 120 * 4; i++) sim.step(SIM_DT);
    expect(Math.hypot(sim.vehicle.position.x - tower.x, sim.vehicle.position.z - tower.z)).toBeGreaterThan(6);
    expect(sim.telemetry().finite).toBe(true);
  });
});

describe("city render budget", () => {
  it("builds the downtown scene within a measured draw-call and triangle budget", () => {
    const world = createTorontoWorld(null);
    const group = buildCityGroup(world);
    const stats = measureCityRender(group);
    expect(stats.meshes).toBeGreaterThan(8);
    expect(stats.drawCalls).toBeLessThan(450);
    expect(stats.triangles).toBeLessThan(900000);
    expect(group.getObjectByName("cn-tower-shaft")).toBeTruthy();
    expect(group.getObjectByName("lake-ontario")).toBeTruthy();
    expect(group.getObjectByName("streetcar-tracks")).toBeTruthy();
    expect(group.getObjectByName("street-signs")).toBeTruthy();
    const circuitWorld = createTorontoWorld("financial-loop");
    const circuitGroup = buildCityGroup(circuitWorld);
    expect(circuitGroup.getObjectByName("circuit-barriers")).toBeTruthy();
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  });
});
