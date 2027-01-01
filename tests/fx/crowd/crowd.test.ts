import { Matrix4, PerspectiveCamera, Scene, type InstancedMesh, type Material } from "three";
import { expect, it, vi } from "vitest";
import { createModule } from "../../../src/fx/crowd";
import { planCrowd } from "../../../src/fx/crowd/place";
import { inChaseCorridor } from "../../../src/fx/dressing/exclusion";
import { distToSegment, pointInRing } from "../../../src/fx/dressing/geom";
import { planDressing } from "../../../src/fx/dressing/place";
import { CITY } from "../../../src/world/cityData";
import { circuitEdges } from "../../../src/world/cityWorld";

for (const circuit of CITY.circuits) {
  it(`keeps every figure outside drivable and chase corridors on ${circuit.id}`, () => {
    const { left, right } = circuitEdges(circuit);
    const people = planCrowd(planDressing("high", circuit.id).spectators);
    for (const role of ["spectator", "sidewalk", "waterfront"]) {
      expect(people.some(p => p.role === role)).toBe(true);
    }
    const unsafe = people.filter(({ x, z }) => {
      if (pointInRing(x, z, left) !== pointInRing(x, z, right) || inChaseCorridor(x, z)) return true;
      return CITY.roads.some(({ pts, width }) => {
        for (let i = 0; i < pts.length - 2; i += 2) {
          if (distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!) <= width / 2 + 0.95) return true;
        }
        return false;
      });
    });
    expect(unsafe).toEqual([]);
  });
}

it("batches free roam pedestrians, persists visibility and releases the scene", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: values.get.bind(values), setItem: values.set.bind(values) });
  const scene = new Scene();
  try {
    const first = createModule(scene, []);
    expect(first.stats().pedestrians).toBeGreaterThan(0);
    expect(first.stats().spectators).toBe(0);
    expect(first.stats().drawCalls).toBeLessThanOrEqual(6);
    first.setEnabled(false);
    expect(values.get("toronto-fx-crowd")).toBe("false");
    first.dispose();
    const second = createModule(scene, []);
    expect(second.stats().drawCalls).toBe(0);
    second.setEnabled(true);
    expect(second.stats().triangles).toBeGreaterThan(0);
    second.dispose();
    expect(scene.children).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("draws each figure once at its own distance and puts the baseline back", () => {
  const scene = new Scene();
  const anchors = planDressing("high", "financial-loop").spectators;
  const crowd = createModule(scene, anchors);
  const people = planCrowd(anchors);
  const meshes = scene.getObjectByName("fx-crowd")!.children as InstancedMesh[];
  const snapshot = () => meshes.map(m => [m.visible, m.count, (m.material as Material).uuid, m.instanceMatrix.array.slice(0, 160).join(),
    (m.geometry.getAttribute("motion").array as Float32Array).slice(0, 20).join()]).slice(0, 3);
  const baseline = snapshot();
  const stats = crowd.stats();
  const camera = new PerspectiveCamera();
  const matrix = new Matrix4();
  const totals = { near: 0, mid: 0, impostor: 0 };
  for (const back of [5, 60, 200]) {
    camera.position.set(people[0]!.x + back, 3, people[0]!.z);
    crowd.update(0, camera, { range: 500, scale: 1 });
    const seen = new Set<string>();
    for (const mesh of meshes.filter(m => m.visible)) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        seen.add(`${matrix.elements[12]!.toFixed(2)},${matrix.elements[14]!.toFixed(2)}`);
      }
    }
    const expected = people.filter(p => Math.hypot(p.x - camera.position.x, 3, p.z - camera.position.z) < 500);
    const { near, mid, impostor } = crowd.stats().lod;
    expect(seen.size).toBe(expected.length);
    expect(near + mid + impostor).toBe(expected.length);
    totals.near += near;
    totals.mid += mid;
    totals.impostor += impostor;
    expect(crowd.stats().triangles).toBeLessThan(stats.triangles / 2);
  }
  expect(Math.min(totals.near, totals.mid, totals.impostor)).toBeGreaterThan(0);
  crowd.update(0, camera, null);
  expect(snapshot()).toEqual(baseline);
  expect(crowd.stats()).toEqual(stats);
  crowd.dispose();
  expect(scene.children).toHaveLength(0);
});
