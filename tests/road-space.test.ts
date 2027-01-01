import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildCityGroup } from "../src/render/cityScene";
import { buildRoadSpace, cityRoadSpace, junctionEdge, pieceAt, pieceEdge, type RoadPiece } from "../src/render/roadSpace";
import { CITY, type CityRoad } from "../src/world/cityData";
import { createTorontoWorld } from "../src/world/cityWorld";

const road = (pts: number[], width = 12.6): CityRoad => ({ id: 1, name: "Test", kind: "primary", width, oneway: false, tram: false, pts });

function inside(piece: RoadPiece, x: number, z: number, margin: number): number | null {
  const ring = [piece.left0, piece.left1, piece.right1, piece.right0];
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = ring[i]!;
    const [bx, bz] = ring[(i + 1) % 4]!;
    const len = Math.hypot(bx - ax, bz - az);
    const side = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / len;
    if (Math.abs(side) < margin) return null;
    if (sign === 0) sign = Math.sign(side);
    else if (Math.sign(side) !== sign) return null;
  }
  const mid = (piece.left0[0] + piece.right0[0]) / 2;
  const midZ = (piece.left0[1] + piece.right0[1]) / 2;
  const length = Math.abs(piece.along1 - piece.along0);
  return ((x - mid) * piece.ux + (z - midZ) * piece.uz) / length;
}

describe("road space", () => {
  it("marks the whole overlap of two crossing streets as intersection, on both", () => {
    const [a, b] = buildRoadSpace([road([-100, 0, 100, 0]), road([0, -80, 0, 80], 7)]) as [RoadPiece[], RoadPiece[]];
    for (const along of [-3.4, 0, 3.4]) expect(pieceEdge(a[0]!, (along + 100) / 200)).toBeLessThan(0);
    for (const along of [-6.2, 0, 6.2]) expect(pieceEdge(b[0]!, (along + 80) / 160)).toBeLessThan(0);
    expect(pieceEdge(a[0]!, 0.3)).toBe(16);
    expect(pieceEdge(a[0]!, (100 - 3.5 - 0.8 - 5) / 200)).toBeCloseTo(5, 1);
  });

  it("carries distance and side through a street that the map splits and reverses", () => {
    const space = buildRoadSpace([road([0, 0, 50, 0]), road([120, 2, 50, 0])]);
    const first = space[0]![0]!;
    const second = space[1]![0]!;
    expect(second.sign).toBe(-first.sign);
    expect(second.along1).toBeCloseTo(first.along1, 5);
    expect(Math.abs(second.along0 - first.along1)).toBeCloseTo(Math.hypot(70, 2), 5);
    // The shared ends meet corner to corner, left of one on right of the other.
    expect(Math.hypot(first.left1[0] - second.right1[0], first.left1[1] - second.right1[1])).toBeLessThan(0.01);
  });

  it("mitres gentle bends so ribbons neither gap nor overlap", () => {
    const [pieces] = buildRoadSpace([road([0, 0, 60, 0, 118, 12])]);
    expect(pieces![0]!.left1[0]).toBeCloseTo(pieces![1]!.left0[0], 6);
    expect(pieces![0]!.right1[1]).toBeCloseTo(pieces![1]!.right0[1], 6);
  });

  it("is exact between its own vertices", () => {
    const [a] = buildRoadSpace([road([-100, 0, 100, 0]), road([0, -80, 0, 80], 7), road([30, -80, 30, 80], 7)]) as [RoadPiece[]];
    const zero = (piece: RoadPiece) => {
      const cuts: [number, number][] = [];
      piece.stations.forEach((station, i) => {
        const next = piece.stations[i + 1];
        if (station.edge === 0 && next && next.edge < 0) cuts.push([station.f * 200, 0]);
        if (station.edge < 0 && next?.edge === 0) cuts[cuts.length - 1]![1] = next.f * 200;
      });
      return cuts;
    };
    const cuts = zero(a[0]!);
    expect(cuts.length).toBe(2);
    for (let s = 0; s <= 200; s += 0.37) expect(pieceEdge(a[0]!, s / 200)).toBeCloseTo(junctionEdge(s, cuts), 4);
  });

  it("never lets two city streets draw different patterns on the same ground", () => {
    const space = cityRoadSpace();
    const grid = new Map<string, Array<[number, RoadPiece]>>();
    space.forEach((pieces, id) => pieces.forEach((piece) => {
      const xs = [piece.left0[0], piece.left1[0], piece.right0[0], piece.right1[0]];
      const zs = [piece.left0[1], piece.left1[1], piece.right0[1], piece.right1[1]];
      for (let x = Math.floor(Math.min(...xs) / 30); x <= Math.max(...xs) / 30; x++) {
        for (let z = Math.floor(Math.min(...zs) / 30); z <= Math.max(...zs) / 30; z++) {
          const key = `${x},${z}`;
          grid.set(key, [...(grid.get(key) ?? []), [id, piece]]);
        }
      }
    }));
    const ends = (id: number) => {
      const pts = CITY.roads[id]!.pts;
      return [pts.slice(0, 2), pts.slice(-2)];
    };
    const touch = (a: number, b: number) =>
      ends(a).some((p) => ends(b).some((q) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) < 0.2));
    let overlaps = 0;
    let wrong = 0;
    space.forEach((pieces, id) => pieces.forEach((piece) => {
      const length = Math.abs(piece.along1 - piece.along0);
      for (let s = 0.5; s < length; s += 3) {
        for (const side of [-0.95, 0, 0.95]) {
          const [x, z] = pieceAt(piece, s / length, side);
          for (const [other, rival] of grid.get(`${Math.floor(x / 30)},${Math.floor(z / 30)}`) ?? []) {
            // Ways that carry the same street on share a mitred end and the same coordinates.
            if (other === id || (touch(id, other) && Math.abs(piece.ux * rival.ux + piece.uz * rival.uz) > 0.8)) continue;
            const f = inside(rival, x, z, 0.1);
            if (f === null) continue;
            overlaps += 1;
            if (pieceEdge(piece, s / length) > 0 || pieceEdge(rival, Math.min(1, Math.max(0, f))) > 0) wrong += 1;
          }
        }
      }
    }));
    expect(overlaps).toBeGreaterThan(1000);
    expect(wrong).toBe(0);
  });

  it("gives the road and lane paint street coordinates and keeps paint out of intersections", () => {
    const group = buildCityGroup(createTorontoWorld(null));
    for (const name of ["roads", "lane-marks"]) {
      const geometry = (group.getObjectByName(name) as THREE.Mesh).geometry;
      const space = geometry.getAttribute("aRoad");
      const dir = geometry.getAttribute("aRoadDir");
      expect(space.count).toBe(geometry.getAttribute("position").count);
      for (let i = 0; i < space.count; i++) {
        if (Math.abs(space.getY(i)) > space.getZ(i) + 0.01) throw new Error("outside the street");
        if (Math.abs(Math.hypot(dir.getX(i), dir.getY(i)) - 1) > 1e-4) throw new Error("direction is not a unit vector");
        if (name === "lane-marks" && space.getW(i) < -0.01) throw new Error("paint inside an intersection");
      }
      const normals = geometry.getAttribute("normal");
      const index = geometry.getIndex()!;
      const position = geometry.getAttribute("position");
      let flipped = 0;
      for (let t = 0; t < index.count; t += 3) {
        const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
        const up = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))
          - (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
        if (up < -1e-3) flipped += 1;
      }
      expect(normals.getY(0)).toBe(1);
      expect(flipped).toBe(0);
    }
  });
});
