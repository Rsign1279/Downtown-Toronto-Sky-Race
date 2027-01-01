import * as THREE from "three";
import { CITY, landmarkById, type CityBuilding, type CityCircuit, type CityRoad } from "../world/cityData";
import { CITY_BOUNDS, circuitEdges } from "../world/cityWorld";
import type { World } from "../sim/world";
import { ROAD_ALBEDO } from "../fx/materials/roadWear";
import { cityRoadSpace, laneCount, pieceAt, pieceEdge, type RoadPiece } from "./roadSpace";

export interface CityRenderStats {
  drawCalls: number;
  triangles: number;
  meshes: number;
}

const CHUNK = 340;

class MeshAccum {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  /** Road space per vertex: along, across, half width, distance to an intersection. Empty for other meshes. */
  road: number[] = [];
  /** Street direction, then position across and along a painted mark. */
  roadDir: number[] = [];

  get empty(): boolean {
    return this.indices.length === 0;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, color: THREE.Color): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.colors.push(color.r, color.g, color.b);
  }

  quad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    color: THREE.Color,
    uScale = 1,
    vScale = 1,
  ): void {
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = this.positions.length / 3;
    const width = Math.hypot(bx - ax, by - ay, bz - az);
    const height = Math.hypot(dx - ax, dy - ay, dz - az);
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, 0, 0, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, width * uScale, 0, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, width * uScale, height * vScale, color);
    this.vertex(dx, dy, dz, nx / len, ny / len, nz / len, 0, height * vScale, color);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: THREE.Color,
  ): void {
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = this.positions.length / 3;
    this.vertex(ax, ay, az, nx / len, ny / len, nz / len, ax * 0.05, az * 0.05, color);
    this.vertex(bx, by, bz, nx / len, ny / len, nz / len, bx * 0.05, bz * 0.05, color);
    this.vertex(cx, cy, cz, nx / len, ny / len, nz / len, cx * 0.05, cz * 0.05, color);
    this.indices.push(base, base + 1, base + 2);
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    if (this.road.length > 0) {
      geometry.setAttribute("aRoad", new THREE.Float32BufferAttribute(this.road, 4));
      geometry.setAttribute("aRoadDir", new THREE.Float32BufferAttribute(this.roadDir, 4));
    }
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function canUseCanvas(): boolean {
  return typeof document !== "undefined";
}

function windowTexture(kind: "glass" | "brick" | "concrete"): THREE.Texture | null {
  if (!canUseCanvas()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  if (kind === "glass") {
    ctx.fillStyle = "#6f8ea3";
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#d5e7f2";
    for (let y = 6; y < 128; y += 16) {
      for (let x = 6; x < 128; x += 14) ctx.fillRect(x, y, 9, 10);
    }
  } else if (kind === "brick") {
    ctx.fillStyle = "#8d4b3a";
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#c98462";
    for (let y = 0; y < 128; y += 10) {
      const shift = (y / 10) % 2 === 0 ? 0 : 8;
      for (let x = -8; x < 128; x += 16) ctx.fillRect(x + shift, y + 1, 14, 8);
    }
    ctx.fillStyle = "#efe2c4";
    for (let y = 8; y < 128; y += 28) {
      for (let x = 10; x < 128; x += 32) ctx.fillRect(x, y, 10, 14);
    }
  } else {
    ctx.fillStyle = "#b7b1a6";
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#8ea0ad";
    for (let y = 8; y < 128; y += 22) {
      for (let x = 8; x < 128; x += 20) ctx.fillRect(x, y, 12, 12);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function facadeKind(building: CityBuilding): "glass" | "brick" | "concrete" | "stone" {
  if (building.height >= 68 || building.kind === "office" || building.kind === "hotel") return "glass";
  if (["apartments", "residential", "house", "detached", "dormitory"].includes(building.kind)) return "brick";
  if (["civic", "government", "train_station", "church", "cathedral", "public"].includes(building.kind)) return "stone";
  return building.id % 3 === 0 ? "brick" : "concrete";
}

function facadeColor(building: CityBuilding, kind: ReturnType<typeof facadeKind>): THREE.Color {
  if (kind === "glass") return new THREE.Color().setHSL(0.55, 0.18, 0.42 + (building.id % 7) * 0.02);
  if (kind === "brick") return new THREE.Color().setHSL(0.04, 0.42, 0.38 + (building.id % 5) * 0.025);
  if (kind === "stone") return new THREE.Color(0xcfc6b6);
  return new THREE.Color().setHSL(0.1, 0.08, 0.55 + (building.id % 6) * 0.02);
}

function openRing(pts: number[]): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const last = pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1] ? pts.length - 2 : pts.length;
  for (let i = 0; i < last; i += 2) ring.push([pts[i]!, pts[i + 1]!]);
  return ring;
}

function ringArea(ring: Array<[number, number]>): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function addBuilding(accum: MeshAccum, building: CityBuilding, height: number): void {
  const ring = openRing(building.pts);
  if (ring.length < 3) return;
  if (ringArea(ring) < 0) ring.reverse();
  const kind = building.id === 300884214 || building.id === 14744491 || building.id === 198500761 ? "brick" : facadeKind(building);
  const color = building.id === 14744491 || building.id === 198500761
    ? new THREE.Color(0xd5cbb8)
    : building.id === 300884214
      ? new THREE.Color(0x8d4032)
      : facadeColor(building, kind);
  const roof = color.clone().offsetHSL(0, -0.05, -0.08);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    accum.quad(a[0], 0, a[1], b[0], 0, b[1], b[0], height, b[1], a[0], height, a[1], color, 0.08, 0.08);
  }
  const shape = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const face of faces) {
    const a = ring[face[0]!]!;
    const b = ring[face[1]!]!;
    const c = ring[face[2]!]!;
    accum.tri(a[0], height, a[1], b[0], height, b[1], c[0], height, c[1], roof);
  }
}

function addRibbon(
  accum: MeshAccum,
  pts: number[],
  width: number,
  y: number,
  color: THREE.Color,
  extra = 0,
): void {
  const half = width * 0.5 + extra;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const nx = (-dz / len) * half;
    const nz = (dx / len) * half;
    accum.quad(ax + nx, y, az + nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz, ax - nx, y, az - nz, color, 0.04, 0.04);
  }
}

function addCurb(accum: MeshAccum, pts: number[], width: number, color: THREE.Color): void {
  const half = width * 0.5;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i]!;
    const az = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const bz = pts[i + 3]!;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = (-dz / len) * half;
    const nz = (dx / len) * half;
    for (const side of [1, -1]) {
      const ox = nx * side;
      const oz = nz * side;
      accum.quad(ax + ox, 0.02, az + oz, bx + ox, 0.02, bz + oz, bx + ox, 0.14, bz + oz, ax + ox, 0.14, az + oz, color);
    }
  }
}

/** A strip of one road piece, carrying road space so wear follows the street. */
function addRoadStrip(
  accum: MeshAccum, piece: RoadPiece, half: number, f0: number, f1: number,
  side0: number, side1: number, y: number, color: THREE.Color, edge0: number, edge1: number, mark = 0,
): void {
  const base = accum.positions.length / 3;
  const along = (f: number) => piece.along0 + (piece.along1 - piece.along0) * f;
  const length = Math.abs(piece.along1 - piece.along0) * (f1 - f0);
  for (const [f, side, edge, u, v] of [
    [f0, side1, edge0, 0, 1], [f1, side1, edge1, 1, 1], [f1, side0, edge1, 1, -1], [f0, side0, edge0, 0, -1],
  ] as const) {
    const [x, z] = pieceAt(piece, f, side);
    accum.vertex(x, y, z, 0, 1, 0, along(f) * 0.04, side * half * 0.04, color);
    accum.road.push(along(f), side * half * piece.sign, half, edge);
    accum.roadDir.push(piece.ux * piece.sign, piece.uz * piece.sign, v * mark, mark * u * length);
  }
  accum.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function addAsphalt(accum: MeshAccum, pieces: RoadPiece[], width: number, color: THREE.Color): void {
  for (const piece of pieces) {
    for (let i = 1; i < piece.stations.length; i++) {
      const a = piece.stations[i - 1]!;
      const b = piece.stations[i]!;
      addRoadStrip(accum, piece, width * 0.5, a.f, b.f, -1, 1, 0.035, color, a.edge, b.edge);
    }
  }
}

const MARK_HALF = 0.07;
const DASH = 3;
const DASH_PERIOD = 9;

/** Yellow centre lines on two way streets and broken white lines between lanes. Paint stops at intersections. */
function addLaneMarks(accum: MeshAccum, pieces: RoadPiece[], road: CityRoad, white: THREE.Color, yellow: THREE.Color): void {
  const half = road.width * 0.5;
  const lanes = laneCount(road.width);
  const centre = Math.round(lanes / 2);
  for (const piece of pieces) {
    const span = Math.abs(piece.along1 - piece.along0);
    const line = (offset: number, from: number, to: number, color: THREE.Color) => {
      const edge0 = pieceEdge(piece, from);
      const edge1 = pieceEdge(piece, to);
      const side = (offset * piece.sign) / half;
      const w = MARK_HALF / half;
      addRoadStrip(accum, piece, half, from, to, side - w, side + w, 0.05, color, edge0, edge1, 1);
    };
    for (let i = 1; i < piece.stations.length; i++) {
      const a = piece.stations[i - 1]!;
      const b = piece.stations[i]!;
      if (a.edge + b.edge <= 0) continue;
      for (let lane = 1; lane < lanes; lane++) {
        const offset = -half + (lane * road.width) / lanes;
        const median = !road.oneway && lane === centre;
        if (median && lanes > 3) {
          line(offset - 0.13, a.f, b.f, yellow);
          line(offset + 0.13, a.f, b.f, yellow);
          continue;
        }
        // Dash phase follows the street, so it carries on across pieces.
        const s0 = piece.along0 + piece.sign * span * a.f;
        const s1 = piece.along0 + piece.sign * span * b.f;
        const low = Math.min(s0, s1);
        const high = Math.max(s0, s1);
        for (let n = Math.floor(low / DASH_PERIOD); n * DASH_PERIOD < high; n++) {
          const d0 = Math.max(low, n * DASH_PERIOD);
          const d1 = Math.min(high, n * DASH_PERIOD + DASH);
          if (d1 - d0 < 0.15) continue;
          const f0 = ((d0 - piece.along0) * piece.sign) / span;
          const f1 = ((d1 - piece.along0) * piece.sign) / span;
          line(offset, Math.min(f0, f1), Math.max(f0, f1), median ? yellow : white);
        }
      }
    }
  }
}

function addRails(accum: MeshAccum, pts: number[], color: THREE.Color): void {
  for (const offset of [-0.72, 0.72]) {
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i]!;
      const az = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const bz = pts[i + 3]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const nx = (-dz / len) * offset;
      const nz = (dx / len) * offset;
      const tx = (-dz / len) * 0.045;
      const tz = (dx / len) * 0.045;
      accum.quad(
        ax + nx + tx, 0.055, az + nz + tz,
        bx + nx + tx, 0.055, bz + nz + tz,
        bx + nx - tx, 0.055, bz + nz - tz,
        ax + nx - tx, 0.055, az + nz - tz,
        color,
      );
    }
  }
}

function meshFrom(accum: MeshAccum, material: THREE.Material, name: string): THREE.Mesh | null {
  if (accum.empty) return null;
  const mesh = new THREE.Mesh(accum.geometry(), material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = name.startsWith("buildings-") || name === "circuit-barriers" || name === "gardiner-deck" || name === "gardiner-columns";
  return mesh;
}

export function addWater(group: THREE.Group): void {
  const shore = openRing(CITY.water.shoreline);
  if (shore.length < 2) return;
  const shape = new THREE.Shape();
  shape.moveTo(shore[0]![0], -shore[0]![1]);
  for (let i = 1; i < shore.length; i++) shape.lineTo(shore[i]![0], -shore[i]![1]);
  const east = shore[shore.length - 1]!;
  const west = shore[0]!;
  const quad = (x0: number, y0: number, x1: number, y1: number) => {
    const part = new THREE.Shape();
    part.moveTo(x0, y0);
    part.lineTo(x1, y0);
    part.lineTo(x1, y1);
    part.lineTo(x0, y1);
    part.closePath();
    return part;
  };
  // The surveyed shoreline closes just offshore. Open water beyond it is a grid that runs past the far plane, so the
  // lake meets the sky. Moderate cells matter: a few huge triangles cost depth precision and fight with the mirror.
  const reach = 26000;
  const offshore = Math.max(...shore.map(([, z]) => -z)) + 60;
  const cells = 10;
  const columns = Array.from({ length: cells + 1 }, (_, i) => -5540 + (11000 * i) / cells);
  const rows = Array.from({ length: 6 }, (_, i) => offshore + ((5780 - offshore) * i) / 5);
  shape.lineTo(5460, -east[1]);
  for (let i = cells; i >= 0; i--) shape.lineTo(columns[i]!, offshore);
  shape.lineTo(-5540, -west[1]);
  shape.closePath();
  const shapes = [shape];
  const xs = [-reach, ...columns, reach];
  const ys = [...rows, reach];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) shapes.push(quad(xs[i]!, ys[j]!, xs[i + 1]!, ys[j + 1]!));
  }
  shapes.push(quad(-reach, -west[1], -5540, offshore), quad(5460, -east[1], reach, offshore));
  for (const slip of CITY.water.slips) {
    const ring = openRing(slip);
    if (ring.length < 3) continue;
    const slipShape = new THREE.Shape();
    slipShape.moveTo(ring[0]![0], -ring[0]![1]);
    for (let i = 1; i < ring.length; i++) slipShape.lineTo(ring[i]![0], -ring[i]![1]);
    slipShape.closePath();
    shapes.push(slipShape);
  }
  const geometry = new THREE.ShapeGeometry(shapes);
  geometry.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(
    geometry,
    // Plain ground runs on a few centimetres below the harbour. From the air only a bias keeps it from showing through.
    new THREE.MeshStandardMaterial({ color: 0x0d5eaa, roughness: 0.28, metalness: 0.18, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -12 }),
  );
  water.position.y = 0.01;
  water.name = "lake-ontario";
  water.userData.surface = "water";
  water.userData.kind = "water";
  group.add(water);
}

function addGardiner(group: THREE.Group): void {
  const deck = new MeshAccum();
  const columns = new MeshAccum();
  const deckColor = new THREE.Color(0x8d9094);
  const columnColor = new THREE.Color(0x6d7176);
  const streetSegs = CITY.roads
    .filter((road) => road.kind !== "motorway" && road.kind !== "motorway_link")
    .flatMap((road) => {
      const segs: Array<{ ax: number; az: number; bx: number; bz: number; half: number }> = [];
      for (let i = 0; i < road.pts.length - 2; i += 2) {
        segs.push({ ax: road.pts[i]!, az: road.pts[i + 1]!, bx: road.pts[i + 2]!, bz: road.pts[i + 3]!, half: road.width * 0.5 + 1.5 });
      }
      return segs;
    });
  const nearRoad = (x: number, z: number): boolean => {
    for (const seg of streetSegs) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len2 = dx * dx + dz * dz;
      const t = len2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((x - seg.ax) * dx + (z - seg.az) * dz) / len2));
      if (Math.hypot(x - (seg.ax + dx * t), z - (seg.az + dz * t)) < seg.half) return true;
    }
    return false;
  };

  for (const pts of CITY.gardiner) {
    addRibbon(deck, pts, 16, 8.2, deckColor);
    let traveled = 0;
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i]!;
      const az = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const bz = pts[i + 3]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const steps = Math.max(1, Math.floor(len / 26));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = ax + dx * t;
        const z = az + dz * t;
        if (traveled > 0 && s === 0) continue;
        for (const side of [-5.2, 5.2]) {
          const nx = (-dz / len) * side;
          const nz = (dx / len) * side;
          const cx = x + nx;
          const cz = z + nz;
          if (nearRoad(cx, cz)) continue;
          columns.quad(cx - 0.7, 0, cz - 0.7, cx + 0.7, 0, cz - 0.7, cx + 0.7, 8.1, cz - 0.7, cx - 0.7, 8.1, cz - 0.7, columnColor);
          columns.quad(cx + 0.7, 0, cz - 0.7, cx + 0.7, 0, cz + 0.7, cx + 0.7, 8.1, cz + 0.7, cx + 0.7, 8.1, cz - 0.7, columnColor);
          columns.quad(cx + 0.7, 0, cz + 0.7, cx - 0.7, 0, cz + 0.7, cx - 0.7, 8.1, cz + 0.7, cx + 0.7, 8.1, cz + 0.7, columnColor);
          columns.quad(cx - 0.7, 0, cz + 0.7, cx - 0.7, 0, cz - 0.7, cx - 0.7, 8.1, cz - 0.7, cx - 0.7, 8.1, cz + 0.7, columnColor);
        }
      }
      traveled += len;
    }
  }
  const deckMesh = meshFrom(deck, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82 }), "gardiner-deck");
  const columnMesh = meshFrom(columns, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.78 }), "gardiner-columns");
  if (deckMesh) group.add(deckMesh);
  if (columnMesh) group.add(columnMesh);
}

function addLandmarks(group: THREE.Group): void {
  const cn = landmarkById("cn-tower");
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(3.1, 7.4, 340, 16),
    new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.45, metalness: 0.15 }),
  );
  shaft.position.set(cn.x, 170, cn.z);
  shaft.name = "cn-tower-shaft";
  group.add(shaft);
  const pod = new THREE.Mesh(
    new THREE.CylinderGeometry(15.5, 13.5, 14, 20),
    new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.35 }),
  );
  pod.position.set(cn.x, 346, cn.z);
  group.add(pod);
  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.7, 1.6, 180, 8),
    new THREE.MeshStandardMaterial({ color: 0xcfd5db, metalness: 0.4, roughness: 0.35 }),
  );
  antenna.position.set(cn.x, 443, cn.z);
  group.add(antenna);

  const rogers = landmarkById("rogers-centre");
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(78, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.48),
    new THREE.MeshStandardMaterial({ color: 0xd5dde4, roughness: 0.4, metalness: 0.2 }),
  );
  dome.position.set(rogers.x, 18, rogers.z);
  dome.scale.set(1.15, 0.55, 1);
  dome.name = "rogers-centre-dome";
  group.add(dome);

  const hall = landmarkById("city-hall");
  const podium = new THREE.Mesh(
    new THREE.CylinderGeometry(28, 30, 8, 20),
    new THREE.MeshStandardMaterial({ color: 0xc5c0b4, roughness: 0.7 }),
  );
  podium.position.set(hall.x, 4, hall.z);
  group.add(podium);
  const hallMat = new THREE.MeshStandardMaterial({ color: 0xc5ced4, roughness: 0.48 });
  for (const side of [-1, 1]) {
    const height = side < 0 ? 72 : 60;
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const angle = (side < 0 ? -0.9 : 0.35) + t * 1.7;
      const radius = 18;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(7.5, height, 3.2), hallMat);
      slab.position.set(hall.x + Math.cos(angle) * radius * side, height * 0.5 + 6, hall.z + Math.sin(angle) * radius);
      slab.rotation.y = -angle;
      group.add(slab);
    }
  }

  const square = landmarkById("nathan-phillips-square");
  const plaza = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 90),
    new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.9 }),
  );
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(square.x, 0.03, square.z);
  plaza.name = "nathan-phillips-square";
  group.add(plaza);
  const rink = new THREE.Mesh(
    new THREE.PlaneGeometry(48, 22),
    new THREE.MeshStandardMaterial({ color: 0xd7eef6, roughness: 0.2, metalness: 0.05 }),
  );
  rink.rotation.x = -Math.PI / 2;
  rink.position.set(square.x + 8, 0.05, square.z - 6);
  group.add(rink);
  for (const x of [-28, 0, 28]) {
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(8, 0.7, 6, 16, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0xe7e1d4, roughness: 0.6 }),
    );
    arch.position.set(square.x + x, 0.2, square.z + 28);
    arch.rotation.y = Math.PI / 2;
    group.add(arch);
  }

  const union = landmarkById("union-station");
  const hallMesh = new THREE.Mesh(
    new THREE.BoxGeometry(118, 22, 32),
    new THREE.MeshStandardMaterial({ color: 0xe4dccb, roughness: 0.58 }),
  );
  hallMesh.position.set(union.x, 11, union.z + 18);
  hallMesh.name = "union-station";
  group.add(hallMesh);
  const pediment = new THREE.Mesh(
    new THREE.ConeGeometry(16, 8, 4),
    new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.55 }),
  );
  pediment.position.set(union.x, 26, union.z + 30);
  pediment.rotation.y = Math.PI / 4;
  group.add(pediment);
  for (let i = -7; i <= 7; i++) {
    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.95, 14, 8),
      new THREE.MeshStandardMaterial({ color: 0xf0eadc, roughness: 0.48 }),
    );
    column.position.set(union.x + i * 7.4, 7, union.z + 35);
    group.add(column);
  }

  const gooderham = landmarkById("gooderham");
  const marker = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 1.2, 1.2),
    new THREE.MeshStandardMaterial({ color: 0x8d4032, roughness: 0.7 }),
  );
  marker.position.set(gooderham.x, 34, gooderham.z);
  marker.name = "gooderham";
  group.add(marker);
}

function signAtlas(): { texture: THREE.CanvasTexture; cells: Map<string, { u: number; v: number; w: number; h: number }> } | null {
  if (!canUseCanvas()) return null;
  const labels = new Set<string>();
  for (const sign of CITY.signs) {
    labels.add(sign.a);
    labels.add(sign.b);
  }
  const names = [...labels];
  const cols = 8;
  const cellW = 256;
  const cellH = 48;
  const rows = Math.ceil(names.length / cols);
  const canvas = document.createElement("canvas");
  canvas.width = cols * cellW;
  canvas.height = Math.max(1, rows) * cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#1f6b3a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#f4f7f2";
  ctx.font = "bold 22px sans-serif";
  ctx.textBaseline = "middle";
  const cells = new Map<string, { u: number; v: number; w: number; h: number }>();
  names.forEach((name, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = col * cellW;
    const y = row * cellH;
    ctx.fillStyle = "#1b5e34";
    ctx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
    ctx.fillStyle = "#f7fbf4";
    ctx.fillText(name.replace(" Street", " St").replace(" Avenue", " Ave").replace(" Boulevard", " Blvd"), x + 10, y + cellH / 2, cellW - 18);
    cells.set(name, {
      u: x / canvas.width,
      v: 1 - (y + cellH) / canvas.height,
      w: cellW / canvas.width,
      h: cellH / canvas.height,
    });
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, cells };
}

function addSigns(group: THREE.Group): void {
  const atlas = signAtlas();
  const boards = new MeshAccum();
  const poles = new MeshAccum();
  const poleColor = new THREE.Color(0x4d5358);
  const boardColor = new THREE.Color(0xffffff);
  for (const sign of CITY.signs) {
    poles.quad(sign.x - 0.06, 0, sign.z - 0.06, sign.x + 0.06, 0, sign.z - 0.06, sign.x + 0.06, 3.1, sign.z - 0.06, sign.x - 0.06, 3.1, sign.z - 0.06, poleColor);
    const cellA = atlas?.cells.get(sign.a);
    const cellB = atlas?.cells.get(sign.b);
      const addBoard = (y: number, cell: { u: number; v: number; w: number; h: number } | undefined, alongX: boolean) => {
      const base = boards.positions.length / 3;
      const hw = 2.1;
      const hh = 0.38;
      const corners: Array<[number, number, number, number, number]> = alongX
        ? [
            [sign.x - hw, y - hh, sign.z, 0, 0],
            [sign.x + hw, y - hh, sign.z, 1, 0],
            [sign.x + hw, y + hh, sign.z, 1, 1],
            [sign.x - hw, y + hh, sign.z, 0, 1],
          ]
        : [
            [sign.x, y - hh, sign.z - hw, 0, 0],
            [sign.x, y - hh, sign.z + hw, 1, 0],
            [sign.x, y + hh, sign.z + hw, 1, 1],
            [sign.x, y + hh, sign.z - hw, 0, 1],
          ];
      for (const [x, yy, z, u, v] of corners) {
        const uu = cell ? cell.u + u * cell.w : u;
        const vv = cell ? cell.v + v * cell.h : v;
        boards.vertex(x, yy, z, alongX ? 0 : 1, 0, alongX ? 1 : 0, uu, vv, boardColor);
      }
      boards.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    addBoard(3.45, cellA, true);
    addBoard(2.55, cellB, false);
  }
  const poleMesh = meshFrom(poles, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6 }), "sign-poles");
  if (poleMesh) group.add(poleMesh);
  const boardMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: atlas?.texture ?? null,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  const boardMesh = meshFrom(boards, boardMat, "street-signs");
  if (boardMesh) group.add(boardMesh);
}

function addTrafficLights(group: THREE.Group): void {
  const spots: Array<{ x: number; z: number }> = [];
  const buckets = new Map<string, Array<{ x: number; z: number; name: string }>>();
  for (const road of CITY.roads) {
    if (!road.name) continue;
    for (let i = 0; i < road.pts.length; i += 2) {
      const x = road.pts[i]!;
      const z = road.pts[i + 1]!;
      const key = `${Math.floor(x / 18)},${Math.floor(z / 18)}`;
      const list = buckets.get(key);
      const point = { x, z, name: road.name };
      if (list) list.push(point);
      else buckets.set(key, [point]);
    }
  }
  const seen = new Set<string>();
  for (const [key, points] of buckets) {
    const [cx, cz] = key.split(",").map(Number);
    const nearby = [...points];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        const extra = buckets.get(`${cx! + dx},${cz! + dz}`);
        if (extra) nearby.push(...extra);
      }
    }
    for (let i = 0; i < points.length && spots.length < 90; i++) {
      for (let j = 0; j < nearby.length; j++) {
        const a = points[i]!;
        const b = nearby[j]!;
        if (a.name === b.name) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > 14) continue;
        const x = (a.x + b.x) * 0.5;
        const z = (a.z + b.z) * 0.5;
        const id = `${Math.round(x / 12)},${Math.round(z / 12)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        spots.push({ x, z });
        break;
      }
    }
  }
  const poleGeom = new THREE.CylinderGeometry(0.12, 0.14, 4.6, 6);
  const headGeom = new THREE.BoxGeometry(0.42, 1.15, 0.42);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c3136, roughness: 0.5 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.4 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x3dcc6a, emissive: 0x1f8a3e, roughness: 0.3 });
  const poles = new THREE.InstancedMesh(poleGeom, poleMat, spots.length);
  const heads = new THREE.InstancedMesh(headGeom, headMat, spots.length);
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.08, 6, 6), lampMat, spots.length);
  const dummy = new THREE.Object3D();
  spots.forEach((spot, index) => {
    dummy.position.set(spot.x + 5.4, 2.1, spot.z + 5.4);
    dummy.updateMatrix();
    poles.setMatrixAt(index, dummy.matrix);
    dummy.position.set(spot.x + 5.4, 4.3, spot.z + 5.4);
    dummy.updateMatrix();
    heads.setMatrixAt(index, dummy.matrix);
    dummy.position.set(spot.x + 5.4, 4.5, spot.z + 5.56);
    dummy.updateMatrix();
    lamps.setMatrixAt(index, dummy.matrix);
  });
  poles.name = "traffic-poles";
  lamps.name = "traffic-lamps";
  poles.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  lamps.instanceMatrix.needsUpdate = true;
  group.add(poles, heads, lamps);
}

function addStreetLights(group: THREE.Group): void {
  const spots: Array<{ x: number; z: number }> = [];
  const seen = new Set<string>();
  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const ax = road.pts[i]!;
      const az = road.pts[i + 1]!;
      const bx = road.pts[i + 2]!;
      const bz = road.pts[i + 3]!;
      const length = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.round(length / 28));
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        const id = `${Math.round(x / 18)},${Math.round(z / 18)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        spots.push({ x, z });
      }
    }
  }
  if (spots.length === 0) return;
  const poleGeom = new THREE.CylinderGeometry(0.08, 0.1, 5.4, 6);
  const lampGeom = new THREE.SphereGeometry(0.16, 8, 8);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.55 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffd27a, emissiveIntensity: 0.08, roughness: 0.35 });
  const poles = new THREE.InstancedMesh(poleGeom, poleMat, spots.length);
  const lamps = new THREE.InstancedMesh(lampGeom, lampMat, spots.length);
  const dummy = new THREE.Object3D();
  spots.forEach((spot, index) => {
    dummy.position.set(spot.x + 6.2, 2.7, spot.z + 6.2);
    dummy.updateMatrix();
    poles.setMatrixAt(index, dummy.matrix);
    dummy.position.set(spot.x + 6.2, 5.35, spot.z + 6.2);
    dummy.updateMatrix();
    lamps.setMatrixAt(index, dummy.matrix);
  });
  poles.name = "streetlight-poles";
  lamps.name = "street-lamps";
  poles.instanceMatrix.needsUpdate = true;
  lamps.instanceMatrix.needsUpdate = true;
  group.add(poles, lamps);
}

function addBarriers(group: THREE.Group, circuit: CityCircuit): void {
  const edges = circuitEdges(circuit);
  const accum = new MeshAccum();
  const color = new THREE.Color(0xd4523a);
  const add = (pts: number[]) => {
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i]!;
      const az = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const bz = pts[i + 3]!;
      accum.quad(ax, 0, az, bx, 0, bz, bx, 1.15, bz, ax, 1.15, az, color);
    }
  };
  add(edges.left);
  add(edges.right);
  const mesh = meshFrom(accum, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }), "circuit-barriers");
  if (mesh) group.add(mesh);
}

export function buildCityGroup(world: World): THREE.Group {
  const group = new THREE.Group();
  group.name = "toronto";

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(CITY_BOUNDS.maxX - CITY_BOUNDS.minX, CITY_BOUNDS.maxZ - CITY_BOUNDS.minZ),
    new THREE.MeshStandardMaterial({ color: 0x6d675c, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((CITY_BOUNDS.minX + CITY_BOUNDS.maxX) / 2, -0.04, (CITY_BOUNDS.minZ + CITY_BOUNDS.maxZ) / 2);
  ground.receiveShadow = true;
  group.add(ground);

  addWater(group);

  const sidewalk = new MeshAccum();
  const asphalt = new MeshAccum();
  const curb = new MeshAccum();
  const marks = new MeshAccum();
  const rails = new MeshAccum();
  const sidewalkColor = new THREE.Color(0xb7b1a6);
  const asphaltColor = new THREE.Color().setRGB(...ROAD_ALBEDO);
  const curbColor = new THREE.Color(0x9a9488);
  const markColor = new THREE.Color(0xe7e2d4);
  const centreColor = new THREE.Color(0xf0bf52);
  const railColor = new THREE.Color(0x8d9398);
  const roadSpace = cityRoadSpace();
  CITY.roads.forEach((road, index) => {
    const pieces = roadSpace[index]!;
    addRibbon(sidewalk, road.pts, road.width, 0.015, sidewalkColor, 2.3);
    addAsphalt(asphalt, pieces, road.width, asphaltColor);
    addCurb(curb, road.pts, road.width, curbColor);
    if (road.kind !== "motorway" && road.kind !== "motorway_link") addLaneMarks(marks, pieces, road, markColor, centreColor);
    if (road.tram) addRails(rails, road.pts, railColor);
  });
  const roadMat = (roughness: number) => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness });
  for (const mesh of [
    meshFrom(sidewalk, roadMat(0.92), "sidewalks"),
    meshFrom(asphalt, roadMat(0.88), "roads"),
    meshFrom(curb, roadMat(0.8), "curbs"),
    meshFrom(marks, roadMat(0.6), "lane-marks"),
    meshFrom(rails, roadMat(0.4), "streetcar-tracks"),
  ]) {
    if (mesh) group.add(mesh);
  }

  const chunks = new Map<string, MeshAccum>();
  const landmarkIds = new Set([32742038, 7969701, 14744491, 198500761, 300884214]);
  for (const building of CITY.buildings) {
    if (building.kind === "bridge" || building.kind === "roof") continue;
    const ring = openRing(building.pts);
    if (ring.length === 0) continue;
    const cx = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
    const cz = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const kind = building.id === 300884214 ? "brick" : facadeKind(building);
    const key = `${Math.floor(cx / CHUNK)},${Math.floor(cz / CHUNK)},${kind}`;
    let accum = chunks.get(key);
    if (!accum) {
      accum = new MeshAccum();
      chunks.set(key, accum);
    }
    const height = landmarkIds.has(building.id)
      ? building.id === 32742038
        ? 14
        : building.id === 198500761
          ? 10
          : Math.max(building.height, building.id === 300884214 ? 32 : building.height)
      : building.height;
    addBuilding(accum, building, height);
  }
  const maps = {
    glass: windowTexture("glass"),
    brick: windowTexture("brick"),
    concrete: windowTexture("concrete"),
    stone: windowTexture("concrete"),
  };
  for (const [key, accum] of chunks) {
    const kind = key.split(",")[2] as keyof typeof maps;
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: maps[kind] ?? maps.concrete,
      emissive: 0xffe2a8,
      emissiveMap: maps[kind] ?? maps.concrete,
      emissiveIntensity: 0.04,
      roughness: kind === "glass" ? 0.38 : 0.74,
      metalness: kind === "glass" ? 0.22 : 0.04,
    });
    material.userData.windows = true;
    const mesh = meshFrom(accum, material, `buildings-${key}`);
    if (mesh) group.add(mesh);
  }

  addGardiner(group);
  addLandmarks(group);
  addSigns(group);
  addTrafficLights(group);
  addStreetLights(group);

  if (world.kind === "toronto" && "circuitId" in world && world.circuitId) {
    const circuit = CITY.circuits.find((item) => item.id === world.circuitId);
    if (circuit) addBarriers(group, circuit);
  }
  return group;
}

export function measureCityRender(root: THREE.Object3D): CityRenderStats {
  let drawCalls = 0;
  let triangles = 0;
  let meshes = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) return;
    meshes += 1;
    drawCalls += 1;
    const geometry = mesh.geometry;
    if (!geometry) return;
    const index = geometry.getIndex();
    const position = geometry.getAttribute("position");
    const count = index ? index.count : position ? position.count : 0;
    const instances = (object as THREE.InstancedMesh).isInstancedMesh ? (object as THREE.InstancedMesh).count : 1;
    triangles += (count / 3) * instances;
  });
  return { drawCalls, triangles: Math.round(triangles), meshes };
}
