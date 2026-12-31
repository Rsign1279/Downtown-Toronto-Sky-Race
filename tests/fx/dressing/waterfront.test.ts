import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { DRESSING } from "../../../src/fx/dressing/data";
import { distToSegment, pointInRing } from "../../../src/fx/dressing/geom";
import { boatGeometry, sailboatGeometry } from "../../../src/fx/dressing/boats";
import { buildWaterfront, planBoats, updateBoats } from "../../../src/fx/dressing/waterfront";
import type { Placement, Quality } from "../../../src/fx/dressing/types";

const QUALITIES: Quality[] = ["low", "medium", "high"];
const MARINA_PAD_M = 25;
const SHORE_PAD_M = 10;
const PIER_SHORE_M = 20;
const WATER_HIGH_Y = 1;
const WATER_HIGH_SHARE = 0.1;
const ROAD_PAD_M = 0.45;

function distToPolyline(x: number, z: number, pts: number[], closed = false): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 2; i += 2) {
    best = Math.min(best, distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!));
  }
  if (closed && pts.length >= 4) {
    best = Math.min(
      best,
      distToSegment(x, z, pts[pts.length - 2]!, pts[pts.length - 1]!, pts[0]!, pts[1]!),
    );
  }
  return best;
}

function distToMarina(x: number, z: number): number {
  let best = Infinity;
  for (const marina of DRESSING.marinas) {
    if (pointInRing(x, z, marina.pts)) return 0;
    best = Math.min(best, distToPolyline(x, z, marina.pts, true));
  }
  return best;
}

function isMarinaBoat(boat: Placement): boolean {
  if (distToMarina(boat.x, boat.z) <= MARINA_PAD_M) return true;
  return CITY.water.slips.some((slip) => pointInRing(boat.x, boat.z, slip));
}

function shorelineZsAtX(x: number): number[] {
  const shore = CITY.water.shoreline;
  const zs: number[] = [];
  for (let i = 0; i < shore.length - 2; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    if (x < minX - 1e-6 || x > maxX + 1e-6) continue;
    const t = Math.abs(bx - ax) < 1e-8 ? 0 : (x - ax) / (bx - ax);
    if (t < 0 || t > 1) continue;
    zs.push(az + (bz - az) * t);
  }
  return zs;
}

function nearestShorePoint(x: number, z: number): { dist: number; z: number } {
  const shore = CITY.water.shoreline;
  let best = Infinity;
  let bestZ = 0;
  for (let i = 0; i < shore.length - 2; i += 2) {
    const ax = shore[i]!;
    const az = shore[i + 1]!;
    const bx = shore[i + 2]!;
    const bz = shore[i + 3]!;
    const dist = distToSegment(x, z, ax, az, bx, bz);
    if (dist < best) {
      best = dist;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      bestZ = az + dz * t;
    }
  }
  return { dist: best, z: bestZ };
}

function southOfDowntownShoreline(x: number, z: number): { ok: boolean; detail: string } {
  const zs = shorelineZsAtX(x);
  if (zs.length > 0) {
    const north = Math.max(...zs);
    const ok = z <= north + SHORE_PAD_M;
    return { ok, detail: `z=${z.toFixed(2)} northShore=${north.toFixed(2)} pad=${SHORE_PAD_M}` };
  }
  const nearest = nearestShorePoint(x, z);
  const ok = z <= nearest.z + SHORE_PAD_M;
  return {
    ok,
    detail: `z=${z.toFixed(2)} nearestShoreZ=${nearest.z.toFixed(2)} dist=${nearest.dist.toFixed(2)} pad=${SHORE_PAD_M}`,
  };
}

function nearestCityRoad(x: number, z: number): { dist: number; half: number; name: string } {
  let best = Infinity;
  let half = 0;
  let name = "";
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const dist = distToSegment(x, z, road.pts[i]!, road.pts[i + 1]!, road.pts[i + 2]!, road.pts[i + 3]!);
      if (dist < best) {
        best = dist;
        half = road.width * 0.5;
        name = road.name;
      }
    }
  }
  return { dist: best, half, name };
}

function onInlandRoad(x: number, z: number): { hit: boolean; detail: string } {
  const road = nearestCityRoad(x, z);
  const hit = road.dist <= road.half + ROAD_PAD_M;
  return {
    hit,
    detail: `${road.name || "none"} dist=${road.dist.toFixed(2)} half=${road.half.toFixed(2)}`,
  };
}

function collectMeshes(group: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) meshes.push(mesh);
  });
  return meshes;
}

function meshLabel(mesh: THREE.Mesh): string {
  return mesh.name || "(unnamed mesh)";
}

function isQuayOrPierMesh(mesh: THREE.Mesh): boolean {
  const name = mesh.name.toLowerCase();
  return name.includes("quay") || name.includes("pier") || name.includes("breakwater");
}

function isWaterMesh(mesh: THREE.Mesh): boolean {
  const name = mesh.name.toLowerCase();
  return mesh.userData.surface === "water" || mesh.userData.kind === "water" || name.includes("water") || name.includes("marina");
}

function vertexYs(mesh: THREE.Mesh): number[] {
  const position = mesh.geometry.getAttribute("position");
  const ys: number[] = [];
  if (!position) return ys;
  for (let i = 0; i < position.count; i++) ys.push(position.getY(i));
  return ys;
}

function geometryMaxY(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute("position");
  let maxY = -Infinity;
  for (let i = 0; i < position.count; i++) maxY = Math.max(maxY, position.getY(i));
  return maxY;
}

function boatMeshesFromBuild(built: ReturnType<typeof buildWaterfront>): THREE.InstancedMesh[] {
  const found: THREE.InstancedMesh[] = [];
  const seen = new Set<THREE.InstancedMesh>();
  for (const candidate of [built.mesh, built.sailMesh]) {
    if (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      found.push(candidate);
    }
  }
  for (const mesh of collectMeshes(built.group)) {
    const instanced = mesh as THREE.InstancedMesh;
    if (!instanced.isInstancedMesh) continue;
    if (seen.has(instanced)) continue;
    const name = instanced.name.toLowerCase();
    if (name.includes("boat") || name.includes("sail")) {
      seen.add(instanced);
      found.push(instanced);
    }
  }
  return found;
}

function instanceYs(mesh: THREE.InstancedMesh): number[] {
  const matrix = new THREE.Matrix4();
  const ys: number[] = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    ys.push(matrix.elements[13]!);
  }
  return ys;
}

function assertFiniteMatrix(mesh: THREE.InstancedMesh, label: string): void {
  const array = mesh.instanceMatrix.array;
  for (let i = 0; i < array.length; i++) {
    expect(Number.isFinite(array[i]), `${label} matrix[${i}]=${array[i]}`).toBe(true);
  }
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    for (let e = 0; e < 16; e++) {
      expect(Number.isFinite(matrix.elements[e]), `${label}[${i}].e${e}=${matrix.elements[e]}`).toBe(true);
    }
  }
}

function driveBoats(built: ReturnType<typeof buildWaterfront>, time: number): void {
  updateBoats(built.boats, built.mesh ?? built.sailMesh, time);
  if (built.sailMesh && built.sailMesh !== built.mesh) {
    updateBoats(built.boats, built.sailMesh, time);
  }
}

describe("dressing pass 5 adversarial waterfront", () => {
  it("planBoats high returns both motorboats and sailboats", () => {
    const boats = planBoats("high");
    expect(boats.length).toBeGreaterThan(0);
    const variants = [...new Set(boats.map((boat) => boat.variant))].sort((a, b) => a - b);
    expect(variants.length, `variants=${variants.join(",")}`).toBeGreaterThanOrEqual(2);
    const motors = boats.filter((boat) => boat.variant !== 1);
    const sails = boats.filter((boat) => boat.variant === 1);
    expect(motors.length, `motorboats=${motors.length}`).toBeGreaterThan(0);
    expect(sails.length, `sailboats=${sails.length}`).toBeGreaterThan(0);

    const motorMaxY = geometryMaxY(boatGeometry());
    const sailMaxY = geometryMaxY(sailboatGeometry());
    expect(sailMaxY, `sail maxY=${sailMaxY} motor maxY=${motorMaxY}`).toBeGreaterThan(motorMaxY + 1);

    const built = buildWaterfront("high");
    const meshes = boatMeshesFromBuild(built);
    const names = meshes.map((mesh) => meshLabel(mesh));
    const sailMeshes = meshes.filter((mesh) => mesh.name.toLowerCase().includes("sail"));
    const motorMeshes = meshes.filter((mesh) => !mesh.name.toLowerCase().includes("sail"));
    expect(sailMeshes.length, `boat meshes=${names.join(",")}`).toBeGreaterThan(0);
    expect(motorMeshes.length, `boat meshes=${names.join(",")}`).toBeGreaterThan(0);
    expect(sailMeshes.reduce((sum, mesh) => sum + mesh.count, 0)).toBeGreaterThan(0);
    expect(motorMeshes.reduce((sum, mesh) => sum + mesh.count, 0)).toBeGreaterThan(0);
  });

  it("keeps boat y on the water before and after animation", () => {
    const boats = planBoats("high");
    expect(boats.length).toBeGreaterThan(0);
    for (const boat of boats) {
      expect(Number.isFinite(boat.y), `boat y=${boat.y} at ${boat.x},${boat.z}`).toBe(true);
      expect(boat.y, `boat y=${boat.y} at ${boat.x},${boat.z}`).toBeGreaterThanOrEqual(0);
      expect(boat.y, `boat y=${boat.y} at ${boat.x},${boat.z}`).toBeLessThanOrEqual(0.4);
    }

    const built = buildWaterfront("high");
    driveBoats(built, 1.75);
    const meshes = boatMeshesFromBuild(built);
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes) {
      assertFiniteMatrix(mesh, meshLabel(mesh));
      const ys = instanceYs(mesh);
      expect(ys.length).toBeGreaterThan(0);
      for (const y of ys) {
        expect(Number.isFinite(y), `${meshLabel(mesh)} y=${y}`).toBe(true);
        expect(y, `${meshLabel(mesh)} y=${y} left the water`).toBeGreaterThanOrEqual(-0.2);
        expect(y, `${meshLabel(mesh)} y=${y} is in the sky`).toBeLessThanOrEqual(0.6);
      }
    }
  });

  it("keeps marina boats in marinas and open-water boats south of the shoreline", () => {
    expect(CITY.water.shoreline.length).toBeGreaterThanOrEqual(4);
    expect(DRESSING.marinas.length).toBeGreaterThan(0);

    const boats = planBoats("high");
    expect(boats.length).toBeGreaterThan(0);
    const marinaBoats = boats.filter((boat) => isMarinaBoat(boat));
    const openWater = boats.filter((boat) => !isMarinaBoat(boat));
    expect(marinaBoats.length, "expected marina boats near DRESSING.marinas").toBeGreaterThan(0);
    expect(openWater.length, "expected open-water boats away from marinas").toBeGreaterThan(0);

    for (const boat of marinaBoats) {
      if (CITY.water.slips.some((slip) => pointInRing(boat.x, boat.z, slip))) continue;
      const dist = distToMarina(boat.x, boat.z);
      expect(
        dist,
        `marina boat ${boat.x.toFixed(2)},${boat.z.toFixed(2)} dist=${dist.toFixed(2)}`,
      ).toBeLessThanOrEqual(MARINA_PAD_M);
    }

    for (const boat of openWater) {
      const south = southOfDowntownShoreline(boat.x, boat.z);
      expect(
        south.ok,
        `open-water boat ${boat.x.toFixed(2)},${boat.z.toFixed(2)} ${south.detail}`,
      ).toBe(true);
      const road = onInlandRoad(boat.x, boat.z);
      expect(
        road.hit,
        `open-water boat ${boat.x.toFixed(2)},${boat.z.toFixed(2)} on inland road ${road.detail}`,
      ).toBe(false);
    }

    for (const boat of boats) {
      if (isMarinaBoat(boat)) continue;
      const south = southOfDowntownShoreline(boat.x, boat.z);
      expect(
        south.ok,
        `boat ${boat.x.toFixed(2)},${boat.z.toFixed(2)} is neither in a marina nor south of the shoreline: ${south.detail}`,
      ).toBe(true);
    }
  });

  it("grounds quay and pier meshes near the downtown shoreline", () => {
    const built = buildWaterfront("high");
    const meshes = collectMeshes(built.group).filter((mesh) => isQuayOrPierMesh(mesh));
    expect(
      meshes.length,
      `meshes=${collectMeshes(built.group).map((mesh) => meshLabel(mesh)).join(",")}`,
    ).toBeGreaterThan(0);

    let nearShore = 0;
    let sampled = 0;
    for (const mesh of meshes) {
      const position = mesh.geometry.getAttribute("position");
      expect(position, `${meshLabel(mesh)} missing positions`).toBeTruthy();
      expect(position.count, `${meshLabel(mesh)} empty`).toBeGreaterThan(0);
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        const y = position.getY(i);
        const z = position.getZ(i);
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `${meshLabel(mesh)}[${i}]`).toBe(true);
        expect(y, `${meshLabel(mesh)} y=${y}`).toBeGreaterThanOrEqual(-0.05);
        expect(y, `${meshLabel(mesh)} y=${y}`).toBeLessThanOrEqual(1.5);
        sampled += 1;
        if (distToPolyline(x, z, CITY.water.shoreline) <= PIER_SHORE_M) nearShore += 1;
      }
    }
    expect(sampled).toBeGreaterThan(0);
    expect(nearShore, `pier/quay points within ${PIER_SHORE_M} m of shoreline: ${nearShore}/${sampled}`).toBeGreaterThan(0);
  });

  it("keeps water meshes from floating well above the harbour", () => {
    const built = buildWaterfront("high");
    const waterMeshes = collectMeshes(built.group).filter((mesh) => isWaterMesh(mesh));
    for (const mesh of waterMeshes) {
      const ys = vertexYs(mesh);
      expect(ys.length, `${meshLabel(mesh)} empty water mesh`).toBeGreaterThan(0);
      const high = ys.filter((y) => y > WATER_HIGH_Y).length;
      const share = high / ys.length;
      expect(
        share,
        `${meshLabel(mesh)} y>1 share=${share.toFixed(3)} (${high}/${ys.length}) maxY=${Math.max(...ys)}`,
      ).toBeLessThanOrEqual(WATER_HIGH_SHARE);
    }
  });

  it("builds low, medium, and high without throwing and keeps high boats at least as numerous as low", () => {
    const counts: Record<Quality, number> = { low: 0, medium: 0, high: 0 };
    for (const quality of QUALITIES) {
      expect(() => planBoats(quality), `planBoats(${quality})`).not.toThrow();
      let built: ReturnType<typeof buildWaterfront> | undefined;
      expect(() => {
        built = buildWaterfront(quality);
      }, `buildWaterfront(${quality})`).not.toThrow();
      expect(built, `buildWaterfront(${quality}) returned nothing`).toBeTruthy();
      counts[quality] = built!.boats.length;
      expect(counts[quality], `${quality} boats`).toBeGreaterThan(0);
      expect(planBoats(quality).length).toBe(counts[quality]);
    }
    expect(counts.high, `high=${counts.high} low=${counts.low}`).toBeGreaterThanOrEqual(counts.low);
  });

  it("keeps repeated updateBoats free of NaN", () => {
    const built = buildWaterfront("high");
    const meshes = boatMeshesFromBuild(built);
    expect(meshes.length).toBeGreaterThan(0);
    for (let step = 0; step < 240; step++) {
      driveBoats(built, step * 0.05);
      for (const boat of built.boats) {
        expect(Number.isFinite(boat.x) && Number.isFinite(boat.y) && Number.isFinite(boat.z)).toBe(true);
      }
      for (const mesh of meshes) {
        assertFiniteMatrix(mesh, `${meshLabel(mesh)} step ${step}`);
        for (const y of instanceYs(mesh)) {
          expect(Number.isFinite(y), `${meshLabel(mesh)} step ${step} y=${y}`).toBe(true);
        }
      }
    }
  });
});
