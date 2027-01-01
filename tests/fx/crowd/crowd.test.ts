import { Scene } from "three";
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
