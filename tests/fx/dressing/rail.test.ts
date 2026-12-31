import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY } from "../../../src/world/cityData";
import { DRESSING } from "../../../src/fx/dressing/data";
import { distToSegment } from "../../../src/fx/dressing/geom";
import { buildRailBridges } from "../../../src/fx/dressing/bridges";
import { buildRail, updateTrains, type TrainAgent } from "../../../src/fx/dressing/rail";
import type { Quality } from "../../../src/fx/dressing/types";

const QUALITIES: Quality[] = ["low", "medium", "high"];
const TRACK_FOLLOW_M = 2.5;
const GROUND_MIN_Y = -0.05;
const RAIL_SLEEPER_MAX_Y = 0.75;
const TRAIN_MAX_Y = 5.2;
const DECK_MIN_Y = 3.5;
const UNDERSIDE_MIN_Y = 3.2;
const CROSSING_SAMPLE_ALONG_M = [-8, -4, 0, 4, 8];

interface Crossing {
  x: number;
  z: number;
  yawRoad: number;
  width: number;
  name: string;
}

function distToPolyline(x: number, z: number, pts: number[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 2; i += 2) {
    best = Math.min(best, distToSegment(x, z, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!));
  }
  return best;
}

function segments(pts: number[]): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (let i = 0; i < pts.length - 2; i += 2) {
    out.push([pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!]);
  }
  return out;
}

function intersectSegments(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): { x: number; z: number; yawRoad: number } | null {
  const rX = bx - ax;
  const rZ = bz - az;
  const sX = dx - cx;
  const sZ = dz - cz;
  const den = rX * sZ - rZ * sX;
  if (Math.abs(den) < 1e-8) return null;
  const t = ((cx - ax) * sZ - (cz - az) * sX) / den;
  const u = ((cx - ax) * rZ - (cz - az) * rX) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: ax + t * rX, z: az + t * rZ, yawRoad: Math.atan2(rX, rZ) };
}

function collectRoadRailCrossings(): Crossing[] {
  const rails = DRESSING.rail.filter(
    (rail) =>
      rail.kind === "rail" &&
      rail.pts.length >= 4 &&
      rail.service !== "yard" &&
      rail.service !== "crossover",
  );
  const hits: Crossing[] = [];
  const seen = new Set<string>();
  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    if (road.pts.length < 4) continue;
    for (const [ax, az, bx, bz] of segments(road.pts)) {
      for (const rail of rails) {
        for (const [cx, cz, dx, dz] of segments(rail.pts)) {
          const hit = intersectSegments(ax, az, bx, bz, cx, cz, dx, dz);
          if (!hit) continue;
          const key = `${road.name}:${hit.x.toFixed(2)},${hit.z.toFixed(2)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          hits.push({ ...hit, width: road.width, name: road.name });
        }
      }
    }
  }
  return hits;
}

function meshList(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) meshes.push(mesh);
  });
  return meshes;
}

function vertexYRange(mesh: THREE.Mesh): { min: number; max: number; count: number; finite: boolean } {
  const pos = mesh.geometry.getAttribute("position");
  let min = Infinity;
  let max = -Infinity;
  let finite = true;
  const instanced = mesh as THREE.InstancedMesh;
  const dummy = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const instanceCount = instanced.isInstancedMesh ? instanced.count : 1;
  for (let instance = 0; instance < instanceCount; instance++) {
    if (instanced.isInstancedMesh) instanced.getMatrixAt(instance, matrix);
    for (let i = 0; i < pos.count; i++) {
      dummy.fromBufferAttribute(pos, i);
      if (instanced.isInstancedMesh) dummy.applyMatrix4(matrix);
      if (!Number.isFinite(dummy.x) || !Number.isFinite(dummy.y) || !Number.isFinite(dummy.z)) finite = false;
      min = Math.min(min, dummy.y);
      max = Math.max(max, dummy.y);
    }
  }
  return { min, max, count: pos.count * instanceCount, finite };
}

function classifyRailMesh(mesh: THREE.Mesh): "ballast" | "sleeper" | "rail" | "train" | "other" {
  if (/ballast/i.test(mesh.name)) return "ballast";
  if (/sleeper/i.test(mesh.name)) return "sleeper";
  if (/train/i.test(mesh.name)) return "train";
  if (/steel|rail/i.test(mesh.name) && !/bridge/i.test(mesh.name)) return "rail";
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) return "train";
  return "other";
}

function carsPerTrain(mesh: THREE.InstancedMesh, trains: TrainAgent[]): number {
  if (trains.length === 0) return 1;
  if (mesh.count % trains.length === 0) return Math.max(1, mesh.count / trains.length);
  if (mesh.instanceMatrix.count % trains.length === 0) {
    return Math.max(1, mesh.instanceMatrix.count / trains.length);
  }
  return 1;
}

function instancePosition(mesh: THREE.InstancedMesh, index: number): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix);
}

function matrixFinite(mesh: THREE.InstancedMesh, index: number): boolean {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return matrix.elements.every((value) => Number.isFinite(value));
}

function enableDoubleSide(meshes: THREE.Mesh[]): Array<{ material: THREE.Material; side: THREE.Side }> {
  const previous: Array<{ material: THREE.Material; side: THREE.Side }> = [];
  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      previous.push({ material, side: material.side });
      material.side = THREE.DoubleSide;
    }
  }
  return previous;
}

function restoreSides(previous: Array<{ material: THREE.Material; side: THREE.Side }>): void {
  for (const entry of previous) entry.material.side = entry.side;
}

function verticalHits(
  raycaster: THREE.Raycaster,
  meshes: THREE.Mesh[],
  x: number,
  z: number,
  originY: number,
  dirY: number,
): THREE.Intersection[] {
  raycaster.set(new THREE.Vector3(x, originY, z), new THREE.Vector3(0, dirY, 0));
  return raycaster.intersectObjects(meshes, false);
}

describe("dressing pass 4 adversarial rail corridor", () => {
  it("buildRail high returns trains with pts and a mesh whose matrices stay finite after updateTrains", () => {
    const built = buildRail("high");
    expect(built.group, "rail group").toBeTruthy();
    expect(built.trains.length, "high train count").toBeGreaterThan(0);
    expect(built.mesh, "high train mesh").toBeTruthy();
    const mesh = built.mesh!;
    expect(mesh.isInstancedMesh).toBe(true);
    for (const [index, train] of built.trains.entries()) {
      expect(Array.isArray(train.pts), `train ${index} pts`).toBe(true);
      expect(train.pts.length, `train ${index} pts length`).toBeGreaterThanOrEqual(4);
      expect(train.pts.length % 2, `train ${index} pts even`).toBe(0);
      expect(train.pts.every((value) => Number.isFinite(value)), `train ${index} pts finite`).toBe(true);
    }

    updateTrains(built.trains, mesh, 0.016);
    expect(mesh.count, "updated train instances").toBeGreaterThan(0);
    const stride = carsPerTrain(mesh, built.trains);
    const checked = Math.min(mesh.count, built.trains.length * stride);
    for (let i = 0; i < checked; i++) {
      expect(matrixFinite(mesh, i), `train matrix ${i} finite`).toBe(true);
      const pos = instancePosition(mesh, i);
      expect(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z), `train pos ${i}`).toBe(true);
    }

    for (const dt of [0, 0.05, 0.25, 1.2]) {
      updateTrains(built.trains, mesh, dt);
      for (let i = 0; i < mesh.count; i++) {
        expect(matrixFinite(mesh, i), `train matrix ${i} after dt=${dt}`).toBe(true);
      }
    }
  });

  it("keeps the first car of each train within 2.5 m of that train polyline", () => {
    const built = buildRail("high");
    expect(built.mesh).toBeTruthy();
    const mesh = built.mesh!;
    const stride = carsPerTrain(mesh, built.trains);
    const failures: string[] = [];

    for (const dt of [0.016, 0.2, 0.75, 2.5]) {
      updateTrains(built.trains, mesh, dt);
      for (let t = 0; t < built.trains.length; t++) {
        const train = built.trains[t]!;
        const index = t * stride;
        expect(index, `first car index for train ${t}`).toBeLessThan(Math.max(mesh.count, 1));
        const pos = instancePosition(mesh, index);
        const dist = distToPolyline(pos.x, pos.z, train.pts);
        if (!(dist <= TRACK_FOLLOW_M)) {
          failures.push(
            `train ${t} dt=${dt} car0 at ${pos.x.toFixed(2)},${pos.z.toFixed(2)} dist=${dist.toFixed(3)}m`,
          );
        }
      }
    }

    expect(failures, failures.join(" | ")).toEqual([]);
  });

  it("grounds ballast, sleepers, and rails, and keeps train bodies within about 5 m", () => {
    const built = buildRail("high");
    const meshes = meshList(built.group);
    expect(meshes.length, "rail group meshes").toBeGreaterThan(0);

    const byKind = {
      ballast: meshes.filter((mesh) => classifyRailMesh(mesh) === "ballast"),
      sleeper: meshes.filter((mesh) => classifyRailMesh(mesh) === "sleeper"),
      rail: meshes.filter((mesh) => classifyRailMesh(mesh) === "rail"),
      train: meshes.filter((mesh) => classifyRailMesh(mesh) === "train"),
      other: meshes.filter((mesh) => classifyRailMesh(mesh) === "other"),
    };

    const trackMeshes = [...byKind.ballast, ...byKind.sleeper, ...byKind.rail];
    expect(byKind.ballast.length, "ballast meshes").toBeGreaterThan(0);
    expect(byKind.sleeper.length, "sleeper meshes").toBeGreaterThan(0);
    expect(byKind.rail.length, "rail meshes").toBeGreaterThan(0);
    expect(trackMeshes.length, "named ballast/sleeper/rail meshes").toBeGreaterThan(0);

    const underground: string[] = [];
    const floatingTrack: string[] = [];
    const highRails: string[] = [];

    for (const mesh of trackMeshes) {
      const range = vertexYRange(mesh);
      expect(range.count, `${mesh.name} vertices`).toBeGreaterThan(0);
      expect(range.finite, `${mesh.name} finite vertices`).toBe(true);
      if (range.min < GROUND_MIN_Y) {
        underground.push(`${mesh.name} minY=${range.min.toFixed(3)}`);
      }
      const kind = classifyRailMesh(mesh);
      if ((kind === "sleeper" || kind === "rail") && range.max >= RAIL_SLEEPER_MAX_Y) {
        highRails.push(`${mesh.name} maxY=${range.max.toFixed(3)}`);
      }
      if (range.max > 2) {
        floatingTrack.push(`${mesh.name} maxY=${range.max.toFixed(3)}`);
      }
    }

    for (const mesh of byKind.other) {
      const range = vertexYRange(mesh);
      expect(range.finite, `${mesh.name} finite vertices`).toBe(true);
      if (range.min < GROUND_MIN_Y) underground.push(`${mesh.name} minY=${range.min.toFixed(3)}`);
      if (range.max > 2) floatingTrack.push(`${mesh.name} maxY=${range.max.toFixed(3)}`);
    }

    built.group.updateMatrixWorld(true);
    if (built.mesh) {
      updateTrains(built.trains, built.mesh, 0.016);
      const local = vertexYRange(built.mesh);
      expect(local.finite, "train geometry finite").toBe(true);
      const dummy = new THREE.Vector3();
      const matrix = new THREE.Matrix4();
      const pos = built.mesh.geometry.getAttribute("position");
      let worldMin = Infinity;
      let worldMax = -Infinity;
      for (let i = 0; i < built.mesh.count; i++) {
        built.mesh.getMatrixAt(i, matrix);
        for (let v = 0; v < pos.count; v++) {
          dummy.fromBufferAttribute(pos, v).applyMatrix4(matrix);
          worldMin = Math.min(worldMin, dummy.y);
          worldMax = Math.max(worldMax, dummy.y);
        }
      }
      expect(worldMin, `train world minY=${worldMin}`).toBeGreaterThanOrEqual(GROUND_MIN_Y);
      expect(worldMax, `train world maxY=${worldMax}`).toBeLessThanOrEqual(TRAIN_MAX_Y);
    }

    expect(underground, `underground rail geometry: ${underground.join(" | ")}`).toEqual([]);
    expect(highRails, `rails/sleepers above 0.4 m: ${highRails.join(" | ")}`).toEqual([]);
    expect(floatingTrack, `floating rail geometry: ${floatingTrack.join(" | ")}`).toEqual([]);
  });

  it("keeps bridge decks from sealing drivable roads at rail crossings", () => {
    const crossings = collectRoadRailCrossings();
    expect(crossings.length, "CITY.roads x DRESSING.rail crossings").toBeGreaterThan(0);

    const group = buildRailBridges();
    expect(group, "buildRailBridges group").toBeTruthy();
    expect(group.isGroup).toBe(true);

    const meshes = meshList(group);
    expect(meshes.length > 0 || group.isGroup, "bridge meshes exist or group returned").toBe(true);
    expect(meshes.length, "bridge meshes").toBeGreaterThan(0);

    const belowGround: string[] = [];
    let deckMin = Infinity;
    let deckMax = -Infinity;
    for (const mesh of meshes) {
      const range = vertexYRange(mesh);
      expect(range.finite, `${mesh.name} finite`).toBe(true);
      expect(range.count, `${mesh.name} vertices`).toBeGreaterThan(0);
      if (range.min < 0) belowGround.push(`${mesh.name} minY=${range.min.toFixed(3)}`);
      if (/deck/i.test(mesh.name) || range.max > 3) {
        deckMin = Math.min(deckMin, range.min);
        deckMax = Math.max(deckMax, range.max);
      }
    }
    expect(belowGround, `bridge vertices below y=0: ${belowGround.join(" | ")}`).toEqual([]);

    const deckMeshes = meshes.filter((mesh) => /deck/i.test(mesh.name));
    if (deckMeshes.length > 0) {
      const elevated = deckMeshes.flatMap((mesh) => {
        const pos = mesh.geometry.getAttribute("position");
        const ys: number[] = [];
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y > 1) ys.push(y);
        }
        return ys;
      });
      expect(elevated.length, "elevated deck vertices").toBeGreaterThan(0);
      const underside = Math.min(...elevated);
      const top = Math.max(...elevated);
      expect(underside, `deck underside ${underside}`).toBeGreaterThan(UNDERSIDE_MIN_Y);
      expect(top, `deck top ${top}`).toBeGreaterThan(DECK_MIN_Y);
    } else if (Number.isFinite(deckMax)) {
      expect(deckMax, `identified deck height ${deckMax}`).toBeGreaterThan(DECK_MIN_Y);
      const elevatedMin = Math.min(
        ...meshes.flatMap((mesh) => {
          const pos = mesh.geometry.getAttribute("position");
          const ys: number[] = [];
          for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            if (y > 1) ys.push(y);
          }
          return ys;
        }),
      );
      expect(elevatedMin, `elevated bridge minY ${elevatedMin}`).toBeGreaterThan(UNDERSIDE_MIN_Y);
    }

    group.updateMatrixWorld(true);
    const previous = enableDoubleSide(meshes);
    const raycaster = new THREE.Raycaster();
    const blocked: string[] = [];
    const lowDeck: string[] = [];
    const uncovered: string[] = [];
    let covered = 0;

    try {
      for (const crossing of crossings) {
        const fx = Math.sin(crossing.yawRoad);
        const fz = Math.cos(crossing.yawRoad);
        const nx = Math.cos(crossing.yawRoad);
        const nz = -Math.sin(crossing.yawRoad);
        const acrossOffsets = [-crossing.width * 0.35, 0, crossing.width * 0.35];
        let crossingCovered = false;
        for (const along of CROSSING_SAMPLE_ALONG_M) {
          for (const across of acrossOffsets) {
            const x = crossing.x + fx * along + nx * across;
            const z = crossing.z + fz * along + nz * across;
            const upHits = verticalHits(raycaster, meshes, x, z, 0.08, 1);
            const downHits = verticalHits(raycaster, meshes, x, z, 20, -1);
            if (upHits.length === 0 && downHits.length === 0) continue;
            crossingCovered = true;

            if (upHits.length > 0) {
              const firstY = upHits[0]!.point.y;
              if (firstY < UNDERSIDE_MIN_Y) {
                blocked.push(
                  `${crossing.name} at ${x.toFixed(1)},${z.toFixed(1)} firstHitY=${firstY.toFixed(3)}`,
                );
              }
            }

            const columnYs = [...upHits, ...downHits].map((hit) => hit.point.y);
            const overhead = columnYs.filter((y) => y > 1);
            if (overhead.length > 0) {
              const underside = Math.min(...overhead);
              const top = Math.max(...columnYs);
              if (underside < UNDERSIDE_MIN_Y) {
                lowDeck.push(
                  `${crossing.name} at ${x.toFixed(1)},${z.toFixed(1)} underside=${underside.toFixed(3)}`,
                );
              }
              if (top < DECK_MIN_Y) {
                lowDeck.push(
                  `${crossing.name} at ${x.toFixed(1)},${z.toFixed(1)} deckTop=${top.toFixed(3)}`,
                );
              }
            }

            const sealing = columnYs.filter((y) => y >= 0.15 && y < UNDERSIDE_MIN_Y);
            if (sealing.length > 0) {
              blocked.push(
                `${crossing.name} at ${x.toFixed(1)},${z.toFixed(1)} sealY=${sealing[0]!.toFixed(3)}`,
              );
            }
          }
        }
        if (crossingCovered) covered += 1;
        else uncovered.push(`${crossing.name} ${crossing.x.toFixed(1)},${crossing.z.toFixed(1)}`);
      }
    } finally {
      restoreSides(previous);
    }

    expect(covered, `crossings with overhead bridge geometry: ${covered}/${crossings.length}`).toBeGreaterThan(0);
    expect(blocked, `visual blockage on drivable road: ${blocked.slice(0, 8).join(" | ")}`).toEqual([]);
    expect(lowDeck, `deck underside or height too low: ${lowDeck.slice(0, 8).join(" | ")}`).toEqual([]);
    expect(
      uncovered.length,
      `crossings with no bridge over the road (${uncovered.length}): ${uncovered.slice(0, 8).join(" | ")}`,
    ).toBe(0);
  });

  it("builds low, medium, and high without throwing, and high has at least as many trains as low", () => {
    const counts: Record<Quality, number> = { low: 0, medium: 0, high: 0 };
    for (const quality of QUALITIES) {
      expect(() => {
        const built = buildRail(quality);
        counts[quality] = built.trains.length;
        expect(built.group, `${quality} group`).toBeTruthy();
        updateTrains(built.trains, built.mesh, 0.016);
      }, `${quality} buildRail`).not.toThrow();
    }
    expect(counts.high, `high trains ${counts.high} vs low ${counts.low}`).toBeGreaterThanOrEqual(counts.low);
    expect(counts.medium, `medium trains ${counts.medium} vs low ${counts.low}`).toBeGreaterThanOrEqual(counts.low);
  });

  it("survives repeated buildRail calls", () => {
    expect(() => {
      for (let i = 0; i < 8; i++) {
        const quality = QUALITIES[i % QUALITIES.length]!;
        const built = buildRail(quality);
        updateTrains(built.trains, built.mesh, 0.016);
        expect(built.group.children.length, `repeat ${i} children`).toBeGreaterThan(0);
      }
    }).not.toThrow();
  });
});
