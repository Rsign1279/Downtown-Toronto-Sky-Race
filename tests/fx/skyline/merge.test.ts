import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { countTriangles, mergeMeshesByMaterial } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";

function box(x: number, color: number, surface = "concrete"): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  mesh.position.x = x;
  mesh.userData.surface = surface;
  mesh.receiveShadow = true;
  return mesh;
}

describe("landmark merging", () => {
  it("joins parts whose materials look the same and keeps the rest apart", () => {
    const group = new THREE.Group();
    group.add(box(0, 0xaa8866), box(10, 0xaa8866), box(20, 0x224466), box(30, 0xaa8866, "glass"));
    mergeMeshesByMaterial(group);
    expect(group.children).toHaveLength(3);
    const merged = group.getObjectByName("skyline-landmark-merged") as THREE.Mesh;
    expect(merged.userData.surface).toBe("concrete");
    expect(merged.receiveShadow).toBe(true);
    expect(countTriangles(group).triangles).toBe(48);
    const bounds = new THREE.Box3().setFromObject(merged);
    expect([bounds.min.x, bounds.max.x]).toEqual([-1, 11]);
  });

  it("leaves materials with custom shaders alone", () => {
    const group = new THREE.Group();
    const parts = [box(0, 0xffffff), box(5, 0xffffff)];
    for (const part of parts) (part.material as THREE.Material).onBeforeCompile = () => undefined;
    group.add(...parts);
    mergeMeshesByMaterial(group);
    expect(group.children).toHaveLength(2);
  });

  it("draws fewer landmark parts than the builders create", () => {
    const { group } = buildLandmarks("high");
    const unnamed = group.children.filter((child) => !child.name.startsWith("hero-"));
    expect(unnamed.length).toBeLessThan(180);
  });
});
