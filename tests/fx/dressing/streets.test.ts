import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY, type CityRoad } from "../../../src/world/cityData";
import { buildStreets, redLaneStreetNames } from "../../../src/fx/dressing/streets";
import { buildStreetcars, updateStreetcars } from "../../../src/fx/dressing/streetcars";
import { buildTraffic, updateTraffic } from "../../../src/fx/dressing/traffic";
import type { Quality } from "../../../src/fx/dressing/types";

const QUALITIES: Quality[] = ["low", "medium", "high"];
const CIRCUITS = ["financial-loop", "waterfront-loop", "old-town-loop"] as const;
const REQUIRED_STREET_MESHES = [
  "red-transit-lanes",
  "bike-lanes",
  "crosswalks",
  "streetcar-wires",
  "dressing-tram-rails",
] as const;
const MARKING_MESHES = ["red-transit-lanes", "bike-lanes", "crosswalks"] as const;
const KING_RED_STREETS = ["King Street East", "King Street West"] as const;

function meshNames(group: THREE.Object3D): string[] {
  const names: string[] = [];
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) names.push(mesh.name || "(unnamed mesh)");
  });
  return names;
}

function findMesh(group: THREE.Object3D, name: string): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.name === name) found = mesh;
  });
  return found;
}

function vertexYs(mesh: THREE.Mesh): number[] {
  const position = mesh.geometry.getAttribute("position");
  const ys: number[] = [];
  for (let i = 0; i < position.count; i++) ys.push(position.getY(i));
  return ys;
}

function yRange(ys: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const y of ys) {
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return { min, max };
}

function samePolyline(a: number[], b: number[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function roadsMatchingPts(pts: number[]): CityRoad[] {
  return CITY.roads.filter((road) => samePolyline(road.pts, pts));
}

function circuitStreets(circuitId: string): string[] {
  const circuit = CITY.circuits.find((item) => item.id === circuitId);
  expect(circuit, `CITY.circuits is missing ${circuitId}`).toBeTruthy();
  return circuit!.streets;
}

function closedTramStreets(circuitId: string): string[] {
  const closed = new Set(circuitStreets(circuitId));
  return [...new Set(CITY.roads.filter((road) => road.tram && closed.has(road.name)).map((road) => road.name))].sort();
}

function agentStreetNames(pts: number[], label: string): string[] {
  const matches = roadsMatchingPts(pts);
  expect(matches.length, `${label} polyline did not match any CITY.roads entry`).toBeGreaterThan(0);
  return [...new Set(matches.map((road) => road.name))];
}

function instancePosition(mesh: THREE.InstancedMesh, index: number): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix);
}

function expectFiniteVec(v: THREE.Vector3, label: string): void {
  expect(Number.isFinite(v.x), `${label} x=${v.x}`).toBe(true);
  expect(Number.isFinite(v.y), `${label} y=${v.y}`).toBe(true);
  expect(Number.isFinite(v.z), `${label} z=${v.z}`).toBe(true);
}

describe("dressing pass 3 adversarial streets and transit", () => {
  it("paints red lanes only on King Street West and King Street East, which CITY marks as tram streets", () => {
    expect([...redLaneStreetNames()].sort()).toEqual([...KING_RED_STREETS]);
    for (const name of KING_RED_STREETS) {
      const roads = CITY.roads.filter((road) => road.name === name);
      expect(roads.length, `CITY is missing ${name}`).toBeGreaterThan(0);
      expect(
        roads.some((road) => road.tram),
        `CITY has ${name} but none of those roads are tram streets`,
      ).toBe(true);
    }
  });

  it("builds high-quality street meshes with the expected transit and marking names", () => {
    const group = buildStreets("high");
    const names = meshNames(group);
    for (const required of REQUIRED_STREET_MESHES) {
      expect(names, `high streets meshes: ${names.join(", ") || "(none)"}`).toContain(required);
      const mesh = findMesh(group, required);
      expect(mesh, `missing mesh ${required}; actual names: ${names.join(", ")}`).toBeTruthy();
      const position = mesh!.geometry.getAttribute("position");
      expect(position.count, `${required} has no vertices`).toBeGreaterThan(0);
    }
  });

  it("keeps road markings above the pavement and below 0.2, with rails near the road", () => {
    const group = buildStreets("high");
    const names = meshNames(group);

    for (const name of MARKING_MESHES) {
      const mesh = findMesh(group, name);
      expect(mesh, `missing marking mesh ${name}; actual names: ${names.join(", ")}`).toBeTruthy();
      const ys = vertexYs(mesh!);
      const range = yRange(ys);
      const tooLow = ys.filter((y) => !(y > 0.02));
      const tooHigh = ys.filter((y) => !(y < 0.2));
      expect(
        tooLow,
        `${name} has ${tooLow.length} vertices with y <= 0.02 (min=${range.min}, max=${range.max})`,
      ).toEqual([]);
      expect(
        tooHigh,
        `${name} has ${tooHigh.length} vertices with y >= 0.2 (min=${range.min}, max=${range.max})`,
      ).toEqual([]);
    }

    const rails = findMesh(group, "dressing-tram-rails");
    expect(rails, `missing dressing-tram-rails; actual names: ${names.join(", ")}`).toBeTruthy();
    const railYs = vertexYs(rails!);
    const railRange = yRange(railYs);
    expect(
      railYs.filter((y) => !(y > 0.02)),
      `dressing-tram-rails min y=${railRange.min} is not above 0.02`,
    ).toEqual([]);
    expect(
      railYs.filter((y) => !(y < 0.2)),
      `dressing-tram-rails max y=${railRange.max} is floating at or above 0.2`,
    ).toEqual([]);
    expect(railRange.max, `dressing-tram-rails float meters above the road (max y=${railRange.max})`).toBeLessThan(0.2);

    const wires = findMesh(group, "streetcar-wires");
    expect(wires, `missing streetcar-wires; actual names: ${names.join(", ")}`).toBeTruthy();
    const wireYs = vertexYs(wires!);
    const wireRange = yRange(wireYs);
    const wireTooLow = wireYs.filter((y) => !(y > 0.02));
    expect(
      wireTooLow,
      `streetcar-wires has ${wireTooLow.length} vertices with y <= 0.02 (min=${wireRange.min}, max=${wireRange.max}); poles and wires may be higher than markings but still need y > 0.02`,
    ).toEqual([]);
  });

  it("keeps ambient traffic off every street that belongs to the active circuit", () => {
    for (const circuitId of CIRCUITS) {
      const streets = circuitStreets(circuitId);
      expect(streets.length, `${circuitId} has no streets in CITY.circuits`).toBeGreaterThan(0);
      const closed = new Set(streets);
      const traffic = buildTraffic("high", circuitId);
      expect(traffic.agents.length, `${circuitId} spawned no traffic agents`).toBeGreaterThan(0);

      const offenders: string[] = [];
      traffic.agents.forEach((agent, index) => {
        const names = agentStreetNames(agent.pts, `${circuitId} traffic[${index}]`);
        for (const name of names) {
          if (closed.has(name)) offenders.push(`agent ${index} on ${name}`);
        }
      });
      expect(
        offenders,
        `${circuitId} traffic used closed streets ${JSON.stringify(streets)}: ${offenders.join("; ")}`,
      ).toEqual([]);
    }
  });

  it("keeps streetcars off closed circuit tram streets, including financial-loop King Street West", () => {
    const financialStreets = circuitStreets("financial-loop");
    expect(financialStreets).toEqual(["Bay Street", "Front Street West", "York Street", "King Street West"]);

    for (const circuitId of CIRCUITS) {
      const streets = circuitStreets(circuitId);
      const closed = new Set(streets);
      const closedTram = closedTramStreets(circuitId);
      const streetcars = buildStreetcars("high", circuitId);
      expect(streetcars.agents.length, `${circuitId} spawned no streetcars`).toBeGreaterThan(0);

      const offenders: string[] = [];
      streetcars.agents.forEach((agent, index) => {
        const names = agentStreetNames(agent.pts, `${circuitId} streetcar[${index}]`);
        for (const name of names) {
          if (closed.has(name)) offenders.push(`agent ${index} on ${name}`);
        }
      });
      expect(
        offenders,
        `${circuitId} streetcars used closed streets ${JSON.stringify(streets)} (closed tram: ${JSON.stringify(closedTram)}): ${offenders.join("; ")}`,
      ).toEqual([]);

      if (circuitId === "financial-loop") {
        const namedClosed = ["Bay Street", "Front Street West", "York Street", "King Street West"];
        for (const name of namedClosed) {
          expect(streets, `financial-loop CITY.circuits streets`).toContain(name);
        }
        const used = streetcars.agents.flatMap((agent, index) =>
          agentStreetNames(agent.pts, `financial-loop streetcar[${index}]`),
        );
        for (const name of namedClosed) {
          expect(used, `financial-loop streetcar used ${name}`).not.toContain(name);
        }
      }
    }
  });

  it("updates streetcars and traffic without NaN positions", () => {
    for (const circuitId of [null, ...CIRCUITS] as const) {
      const traffic = buildTraffic("high", circuitId);
      const streetcars = buildStreetcars("high", circuitId);
      expect(traffic.mesh, `${circuitId} traffic mesh`).toBeTruthy();
      expect(streetcars.mesh, `${circuitId} streetcar mesh`).toBeTruthy();

      for (let step = 0; step < 180; step++) {
        updateTraffic(traffic.agents, traffic.mesh, 1 / 30);
        updateStreetcars(streetcars.agents, streetcars.mesh, 1 / 30);
      }
      updateTraffic(traffic.agents, traffic.mesh, 0);
      updateStreetcars(streetcars.agents, streetcars.mesh, 0);
      updateTraffic(traffic.agents, traffic.mesh, 2.5);
      updateStreetcars(streetcars.agents, streetcars.mesh, 2.5);

      traffic.agents.forEach((agent, index) => {
        expect(Number.isFinite(agent.distance), `${circuitId} traffic[${index}] distance=${agent.distance}`).toBe(true);
        expect(Number.isFinite(agent.speed), `${circuitId} traffic[${index}] speed=${agent.speed}`).toBe(true);
        expect(Number.isFinite(agent.length), `${circuitId} traffic[${index}] length=${agent.length}`).toBe(true);
        expectFiniteVec(instancePosition(traffic.mesh!, index), `${circuitId} traffic[${index}]`);
      });
      streetcars.agents.forEach((agent, index) => {
        expect(Number.isFinite(agent.distance), `${circuitId} streetcar[${index}] distance=${agent.distance}`).toBe(true);
        expect(Number.isFinite(agent.speed), `${circuitId} streetcar[${index}] speed=${agent.speed}`).toBe(true);
        expect(Number.isFinite(agent.length), `${circuitId} streetcar[${index}] length=${agent.length}`).toBe(true);
        expectFiniteVec(instancePosition(streetcars.mesh!, index), `${circuitId} streetcar[${index}]`);
      });
    }
  });

  it("builds streets for low, medium, and high without throwing", () => {
    for (const quality of QUALITIES) {
      expect(() => {
        const group = buildStreets(quality);
        expect(group, `${quality} buildStreets returned nothing`).toBeTruthy();
        expect(group.children.length, `${quality} streets group is empty`).toBeGreaterThan(0);
      }, `buildStreets(${quality}) threw`).not.toThrow();
    }
  });
});
