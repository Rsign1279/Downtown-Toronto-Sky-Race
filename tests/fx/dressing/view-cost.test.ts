import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildRail } from "../../../src/fx/dressing/rail";
import { buildTraffic, updateTraffic } from "../../../src/fx/dressing/traffic";
import { blendTransmission } from "../../../src/render/software";

describe("dressing view cost", () => {
  it("submits every traffic car once, in the right level of detail and colour", () => {
    const { agents, mesh, group } = buildTraffic("high", null);
    const lods = ["lod1", "lod2"].map((lod) => {
      const item = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), agents.length);
      item.name = `ambient-traffic-${lod}`;
      item.userData.lod = lod;
      agents.forEach((_, i) => item.setColorAt(i, new THREE.Color(i / 100, 0, 0)));
      item.userData.agentColors = (item.instanceColor!.array as Float32Array).slice();
      group.add(item);
      return item;
    });
    const at = (item: THREE.InstancedMesh, i: number) => {
      const matrix = new THREE.Matrix4();
      item.getMatrixAt(i, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    };
    const camera = new THREE.PerspectiveCamera();
    for (const target of [0, 5, 9]) {
      updateTraffic(agents, mesh, 0.1, camera);
      camera.position.copy(at(mesh!, target));
      updateTraffic(agents, mesh, 0, camera);
      expect(lods[0]!.count).toBeGreaterThan(0);
      expect(lods[0]!.count + lods[1]!.count).toBe(agents.length);
      const seen = new Set<number>();
      for (const item of lods) {
        for (let slot = 0; slot < item.count; slot += 1) {
          const color = new THREE.Color();
          item.getColorAt(slot, color);
          const agent = Math.round(color.r * 100);
          seen.add(agent);
          expect(at(item, slot).distanceTo(at(mesh!, agent))).toBeLessThan(1e-3);
        }
      }
      expect(seen.size).toBe(agents.length);
    }
  });

  it("splits the tracks so a view can skip most of them", () => {
    const { group } = buildRail("high");
    const sleepers = group.children.filter((item) => item.name === "rail-sleepers") as THREE.Mesh[];
    expect(sleepers.length).toBeGreaterThan(3);
    const total = sleepers.reduce((sum, item) => sum + item.geometry.index!.count, 0);
    expect(Math.max(...sleepers.map((item) => item.geometry.index!.count))).toBeLessThan(total * 0.6);
  });

  it("keeps blended glass see through and leaves other materials alone", () => {
    const glass = new THREE.MeshPhysicalMaterial({ transmission: 1 });
    blendTransmission(glass);
    expect(glass.transmission).toBe(0);
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeCloseTo(0.4);
    blendTransmission(glass);
    expect(glass.opacity).toBeCloseTo(0.4);
    const paint = new THREE.MeshPhysicalMaterial({ clearcoat: 1 });
    blendTransmission(paint);
    expect(paint.transparent).toBe(false);
  });
});
