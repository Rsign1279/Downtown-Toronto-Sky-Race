import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { bevelBox, bevelSegments, geometryHealth } from "../../../src/fx/materials/bevel";

describe("beveled geometry", () => {
  it("keeps the outer size so collision volumes stay the same", () => {
    const geometry = bevelBox(2, 1, 4, 0.08, 2);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(2, 2);
    expect(box.max.y - box.min.y).toBeCloseTo(1, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(4, 2);
  });

  it("has no degenerate or inverted triangles", () => {
    const geometry = bevelBox(1.2, 0.4, 2.4, 0.05, 3);
    const health = geometryHealth(geometry);
    expect(health.triangles).toBeGreaterThan(12);
    expect(health.degenerate).toBe(0);
    expect(health.inverted).toBe(0);
  });

  it("uses fewer segments at distance and on low quality", () => {
    expect(bevelSegments("high", 4)).toBeGreaterThan(bevelSegments("high", 60));
    expect(bevelSegments("low", 4)).toBe(1);
    const near = bevelBox(1, 1, 1, 0.08, bevelSegments("high", 4));
    const far = new THREE.BoxGeometry(1, 1, 1);
    const nearCount = near.getIndex()?.count ?? near.getAttribute("position").count;
    const farCount = far.getIndex()?.count ?? far.getAttribute("position").count;
    expect(nearCount).toBeGreaterThan(farCount);
  });
});
