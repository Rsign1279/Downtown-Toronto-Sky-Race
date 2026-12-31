import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { applyMaterials, restoreScene } from "../../../src/fx/materials/apply";
import {
  bevelBarrierSegment,
  bevelBox,
  bevelCurbSegment,
  bevelSegments,
  canBevelDimensions,
  clampBevelRadius,
  geometryHealth,
  rebuildNearbyRibbon,
  shouldBevelMesh,
  triangleCountOf,
} from "../../../src/fx/materials/bevel";

function curbQuadGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const addQuad = (ax: number, az: number, bx: number, bz: number, y0: number, y1: number) => {
    const base = positions.length / 3;
    const nx = 0;
    const ny = 0;
    const nz = 1;
    positions.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
    for (let i = 0; i < 4; i++) {
      normals.push(nx, ny, nz);
      colors.push(0.6, 0.58, 0.53);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  addQuad(0, 4, 6, 4, 0.02, 0.14);
  addQuad(0, -4, 6, -4, 0.02, 0.14);
  addQuad(80, 4, 86, 4, 0.02, 0.14);
  addQuad(80, -4, 86, -4, 0.02, 0.14);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

function barrierQuadGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const addQuad = (ax: number, az: number, bx: number, bz: number) => {
    const base = positions.length / 3;
    positions.push(ax, 0, az, bx, 0, bz, bx, 1.15, bz, ax, 1.15, az);
    for (let i = 0; i < 4; i++) {
      normals.push(0, 0, 1);
      colors.push(0.83, 0.32, 0.23);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  addQuad(0, 5, 8, 5);
  addQuad(0, -5, 8, -5);
  addQuad(90, 5, 98, 5);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

describe("beveled geometry", () => {
  it("keeps the outer size so collision volumes stay the same", () => {
    const geometry = bevelBox(2, 1, 4, 0.08, 2);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(2, 2);
    expect(box.max.y - box.min.y).toBeCloseTo(1, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(4, 2);
    expect(Math.abs(box.max.x - box.min.x - 2)).toBeLessThan(0.01);
    expect(Math.abs(box.max.y - box.min.y - 1)).toBeLessThan(0.01);
    expect(Math.abs(box.max.z - box.min.z - 4)).toBeLessThan(0.01);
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

  it("clamps thin boxes so the bevel cannot invert", () => {
    expect(canBevelDimensions(0.18, 0.02, 6)).toBe(false);
    expect(canBevelDimensions(1, 0.05, 1)).toBe(false);
    expect(canBevelDimensions(1, 0.06, 1)).toBe(true);
    const radius = clampBevelRadius(1, 0.06, 1, 0.08);
    expect(radius).toBeLessThanOrEqual(0.06 * 0.42 + 1e-9);
    expect(radius).toBeGreaterThanOrEqual(0.008);
    const geometry = bevelBox(1, 0.06, 1, 0.08, 3);
    const recorded = geometry.userData.bevel as { radius: number; triangles: number };
    expect(recorded.radius).toBeLessThanOrEqual(0.0252 + 1e-9);
    const health = geometryHealth(geometry);
    expect(health.degenerate).toBe(0);
    expect(health.inverted).toBe(0);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.y - geometry.boundingBox!.min.y).toBeCloseTo(0.06, 3);
  });

  it("skips buildings, lane marks, city hall slabs, and union station", () => {
    const camera = new THREE.Vector3(0, 2, 0);
    const lane = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 6), new THREE.MeshStandardMaterial());
    expect(shouldBevelMesh(lane, camera, "high")).toBe(false);

    const hall = new THREE.Mesh(new THREE.BoxGeometry(7.5, 72, 3.2), new THREE.MeshStandardMaterial());
    expect(shouldBevelMesh(hall, camera, "high")).toBe(false);

    const union = new THREE.Mesh(new THREE.BoxGeometry(118, 22, 32), new THREE.MeshStandardMaterial());
    union.name = "union-station";
    expect(shouldBevelMesh(union, camera, "high")).toBe(false);

    const building = new THREE.Mesh(new THREE.BoxGeometry(4, 8, 4), new THREE.MeshStandardMaterial());
    building.name = "buildings-0,0,glass";
    building.userData.kind = "building";
    expect(shouldBevelMesh(building, camera, "high")).toBe(false);

    const car = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.37, 3.5), new THREE.MeshStandardMaterial());
    car.userData.fxCar = true;
    expect(shouldBevelMesh(car, camera, "high")).toBe(true);

    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.4), new THREE.MeshStandardMaterial());
    prop.name = "planter-prop";
    expect(shouldBevelMesh(prop, camera, "high")).toBe(true);

    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 1.15, 0.42), new THREE.MeshStandardMaterial(), 1);
    heads.setMatrixAt(0, new THREE.Matrix4());
    expect(shouldBevelMesh(heads, camera, "high")).toBe(true);

    expect(shouldBevelMesh(car, camera, "low")).toBe(false);
  });

  it("rebuilds nearby curb and barrier solids with healthy geometry", () => {
    const camera = new THREE.Vector3(3, 1.2, 0);
    const curb = rebuildNearbyRibbon(curbQuadGeometry(), camera, "high", "curb");
    expect(curb).not.toBeNull();
    expect(curb!.rebuilt).toBeGreaterThan(0);
    const curbHealth = geometryHealth(bevelCurbSegment(4, 0.12, 2));
    expect(curbHealth.degenerate).toBe(0);
    expect(curbHealth.inverted).toBe(0);
    const rebuiltHealth = geometryHealth(curb!.geometry);
    expect(rebuiltHealth.degenerate).toBe(0);
    expect(rebuiltHealth.inverted).toBe(0);

    const barrier = rebuildNearbyRibbon(barrierQuadGeometry(), camera, "high", "barrier");
    expect(barrier).not.toBeNull();
    expect(barrier!.rebuilt).toBeGreaterThan(0);
    const barrierHealth = geometryHealth(bevelBarrierSegment(4, 1.15, 2));
    expect(barrierHealth.degenerate).toBe(0);
    expect(barrierHealth.inverted).toBe(0);

    const car = geometryHealth(bevelBox(1.7, 0.37, 3.5, 0.03, 3));
    expect(car.degenerate).toBe(0);
    expect(car.inverted).toBe(0);
  });

  it("keeps a 3 segment car box under 400 triangles", () => {
    const geometry = bevelBox(1.7, 0.37, 3.5, 0.03, 3);
    const triangles = triangleCountOf(geometry);
    expect(triangles).toBeLessThan(400);
    expect((geometry.userData.bevel as { triangles: number }).triangles).toBe(triangles);
  });

  it("keeps nearby curb rebuilds under the high quality triangle budget", () => {
    const camera = new THREE.Vector3(3, 1.2, 0);
    const rebuilt = rebuildNearbyRibbon(curbQuadGeometry(), camera, "high", "curb");
    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.addedTriangles).toBeLessThan(12000);
    const farOnly = rebuildNearbyRibbon(curbQuadGeometry(), new THREE.Vector3(0, 1, 200), "high", "curb");
    expect(farOnly).toBeNull();
    const long = curbQuadGeometry();
    const position = long.getAttribute("position");
    position.setX(1, 70);
    position.setX(2, 70);
    const endNear = rebuildNearbyRibbon(long, new THREE.Vector3(1, 1.2, 4), "high", "curb");
    expect(endNear).not.toBeNull();
    expect(endNear!.rebuilt).toBeGreaterThan(0);
  });

  it("restores original geometry when bevels toggle off", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.4, 0);
    const source = new THREE.BoxGeometry(1.6, 0.4, 3.2);
    const car = new THREE.Mesh(source, new THREE.MeshStandardMaterial({ metalness: 0.62, roughness: 0.28 }));
    car.userData.fxCar = true;
    scene.add(car);
    const curbSource = curbQuadGeometry();
    const curbs = new THREE.Mesh(curbSource, new THREE.MeshStandardMaterial({ vertexColors: true }));
    curbs.name = "curbs";
    scene.add(curbs);

    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: true });
    expect(car.geometry).not.toBe(source);
    expect(car.geometry.userData.bevel).toBeTruthy();
    expect(curbs.geometry).not.toBe(curbSource);
    const userData = { ...car.userData };

    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: false });
    expect(car.geometry).toBe(source);
    expect(curbs.geometry).toBe(curbSource);
    expect(car.userData.fxCar).toBe(userData.fxCar);

    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: true, bevels: true });
    restoreScene(scene);
    expect(car.geometry).toBe(source);
    expect(curbs.geometry).toBe(curbSource);
  });
});
