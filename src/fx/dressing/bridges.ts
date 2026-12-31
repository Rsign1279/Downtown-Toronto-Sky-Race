import * as THREE from "three";
import { CITY } from "../../world/cityData";
import { DRESSING } from "./data";
import { distToSegment, inVisualBounds } from "./geom";
import { MeshAccum, meshFrom, surfaceMaterial } from "./mesh";

interface CrossingHit {
  x: number;
  z: number;
  yawRoad: number;
  width: number;
  name: string;
}

interface BridgeSpan {
  x: number;
  z: number;
  yaw: number;
  length: number;
  width: number;
}

function segments(pts: number[]): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (let i = 0; i < pts.length - 2; i += 2) {
    out.push([pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!]);
  }
  return out;
}

function intersect(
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

function addOrientedBox(
  accum: MeshAccum,
  cx: number,
  cy: number,
  cz: number,
  yaw: number,
  width: number,
  height: number,
  depth: number,
  color: THREE.Color,
): void {
  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const nx = Math.cos(yaw);
  const nz = -Math.sin(yaw);
  const corner = (sx: number, sy: number, sz: number): [number, number, number] => [
    cx + nx * hx * sx + fx * hz * sz,
    cy + hy * sy,
    cz + nz * hx * sx + fz * hz * sz,
  ];
  const p = [
    corner(-1, -1, -1),
    corner(1, -1, -1),
    corner(1, -1, 1),
    corner(-1, -1, 1),
    corner(-1, 1, -1),
    corner(1, 1, -1),
    corner(1, 1, 1),
    corner(-1, 1, 1),
  ];
  const face = (a: number, b: number, c: number, d: number): void => {
    const pa = p[a]!;
    const pb = p[b]!;
    const pc = p[c]!;
    const pd = p[d]!;
    accum.quad(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2], pd[0], pd[1], pd[2], color);
  };
  face(4, 5, 6, 7);
  face(0, 3, 2, 1);
  face(0, 1, 5, 4);
  face(3, 7, 6, 2);
  face(0, 4, 7, 3);
  face(1, 2, 6, 5);
}

function collectCrossings(): CrossingHit[] {
  const rails = DRESSING.rail.filter(
    (rail) => rail.kind === "rail" && rail.usage === "main" && rail.service !== "yard" && rail.service !== "crossover",
  );
  const hits: CrossingHit[] = [];
  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    if (road.pts.length < 4) continue;
    for (const [ax, az, bx, bz] of segments(road.pts)) {
      for (const rail of rails) {
        for (const [cx, cz, dx, dz] of segments(rail.pts)) {
          const hit = intersect(ax, az, bx, bz, cx, cz, dx, dz);
          if (!hit) continue;
          if (!inVisualBounds(hit.x, hit.z, 40)) continue;
          hits.push({ x: hit.x, z: hit.z, yawRoad: hit.yawRoad, width: road.width, name: road.name });
        }
      }
    }
  }
  return hits;
}

function clusterByDistance(hits: CrossingHit[], radius: number): CrossingHit[][] {
  const used = new Array<boolean>(hits.length).fill(false);
  const clusters: CrossingHit[][] = [];
  for (let i = 0; i < hits.length; i++) {
    if (used[i]) continue;
    const cluster: CrossingHit[] = [hits[i]!];
    used[i] = true;
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < hits.length; j++) {
        if (used[j]) continue;
        const candidate = hits[j]!;
        if (cluster.some((item) => Math.hypot(item.x - candidate.x, item.z - candidate.z) < radius)) {
          cluster.push(candidate);
          used[j] = true;
          grew = true;
        }
      }
    }
    clusters.push(cluster);
  }
  return clusters;
}

function splitCarriageways(cluster: CrossingHit[]): CrossingHit[][] {
  if (cluster.length === 0) return [];
  const yaw = cluster[0]!.yawRoad;
  const nx = Math.cos(yaw);
  const nz = -Math.sin(yaw);
  const ranked = cluster
    .map((hit) => ({ hit, lat: hit.x * nx + hit.z * nz }))
    .sort((a, b) => a.lat - b.lat);
  const groups: CrossingHit[][] = [];
  let current: CrossingHit[] = [ranked[0]!.hit];
  let lastLat = ranked[0]!.lat;
  for (let i = 1; i < ranked.length; i++) {
    const item = ranked[i]!;
    if (item.lat - lastLat > 7.5) {
      groups.push(current);
      current = [item.hit];
    } else {
      current.push(item.hit);
    }
    lastLat = item.lat;
  }
  groups.push(current);
  return groups;
}

function spanFromHits(cluster: CrossingHit[]): BridgeSpan | null {
  if (cluster.length === 0) return null;
  const yaw = cluster[0]!.yawRoad;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  let width = 0;
  let x = 0;
  let z = 0;
  for (const item of cluster) {
    const along = item.x * fx + item.z * fz;
    minAlong = Math.min(minAlong, along);
    maxAlong = Math.max(maxAlong, along);
    width = Math.max(width, item.width);
    x += item.x;
    z += item.z;
  }
  return {
    x: x / cluster.length,
    z: z / cluster.length,
    yaw,
    length: Math.max(16, maxAlong - minAlong + 11),
    width: Math.max(9.2, width + 2.6),
  };
}

function clusterSpans(hits: CrossingHit[]): BridgeSpan[] {
  const byStreet = new Map<string, CrossingHit[]>();
  for (const hit of hits) {
    const list = byStreet.get(hit.name);
    if (list) list.push(hit);
    else byStreet.set(hit.name, [hit]);
  }

  const spans: BridgeSpan[] = [];
  for (const streetHits of byStreet.values()) {
    for (const cluster of clusterByDistance(streetHits, 110)) {
      for (const carriageway of splitCarriageways(cluster)) {
        const span = spanFromHits(carriageway);
        if (span) spans.push(span);
      }
    }
  }
  return spans;
}

function roadClearance(x: number, z: number): number {
  let best = Infinity;
  for (const road of CITY.roads) {
    if (road.pts.length < 4) continue;
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const dist = distToSegment(x, z, road.pts[i]!, road.pts[i + 1]!, road.pts[i + 2]!, road.pts[i + 3]!);
      best = Math.min(best, dist - road.width * 0.5);
    }
  }
  return best;
}

function footingOnRoad(cx: number, cz: number, yaw: number, width: number, depth: number): boolean {
  const hx = width * 0.5;
  const hz = depth * 0.5;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const nx = Math.cos(yaw);
  const nz = -Math.sin(yaw);
  const samples: Array<[number, number]> = [[0, 0]];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      samples.push([sx * hx, sz * hz]);
    }
  }
  for (const [lx, lz] of samples) {
    const x = cx + nx * lx + fx * lz;
    const z = cz + nz * lx + fz * lz;
    if (roadClearance(x, z) < 0.35) return true;
  }
  return false;
}

function addBridge(deck: MeshAccum, walls: MeshAccum, span: BridgeSpan): void {
  const deckTop = new THREE.Color(0xb0aaa0);
  const deckSide = new THREE.Color(0x8d8880);
  const girder = new THREE.Color(0x6f6b64);
  const parapet = new THREE.Color(0x9a958c);
  const cap = new THREE.Color(0xc4bfb6);
  const pier = new THREE.Color(0x7a756e);
  const underside = 5.35;
  const deckH = 0.62;
  const deckY = underside + deckH * 0.5;
  addOrientedBox(deck, span.x, deckY, span.z, span.yaw, span.width, deckH, span.length, deckTop);

  const nx = Math.cos(span.yaw);
  const nz = -Math.sin(span.yaw);
  const fx = Math.sin(span.yaw);
  const fz = Math.cos(span.yaw);
  const fasciaY = underside + 0.18;
  addOrientedBox(deck, span.x + nx * (span.width * 0.5 + 0.08), fasciaY, span.z + nz * (span.width * 0.5 + 0.08), span.yaw, 0.22, 0.42, span.length, deckSide);
  addOrientedBox(deck, span.x - nx * (span.width * 0.5 + 0.08), fasciaY, span.z - nz * (span.width * 0.5 + 0.08), span.yaw, 0.22, 0.42, span.length, deckSide);

  const girderY = underside - 0.28;
  for (const side of [-0.28, 0.28]) {
    addOrientedBox(deck, span.x + nx * span.width * side, girderY, span.z + nz * span.width * side, span.yaw, 0.38, 0.52, span.length - 1.2, girder);
  }

  const wallH = 1.18;
  const wallT = 0.34;
  const wallY = underside + deckH + wallH * 0.5;
  const wallOffset = span.width * 0.5 - wallT * 0.5;
  addOrientedBox(walls, span.x + nx * wallOffset, wallY, span.z + nz * wallOffset, span.yaw, wallT, wallH, span.length, parapet);
  addOrientedBox(walls, span.x - nx * wallOffset, wallY, span.z - nz * wallOffset, span.yaw, wallT, wallH, span.length, parapet);
  const capY = underside + deckH + wallH + 0.07;
  addOrientedBox(walls, span.x + nx * wallOffset, capY, span.z + nz * wallOffset, span.yaw, wallT + 0.1, 0.14, span.length, cap);
  addOrientedBox(walls, span.x - nx * wallOffset, capY, span.z - nz * wallOffset, span.yaw, wallT + 0.1, 0.14, span.length, cap);

  const pierH = underside;
  const pierY = pierH * 0.5;
  const along = span.length * 0.5 - 1.15;
  const footingW = 1.7;
  const footingD = 1.9;
  let lateral = span.width * 0.5 + footingW * 0.5 + 0.7;
  const pierEnds = span.length > 48 ? [-1, -0.45, 0, 0.45, 1] : span.length > 28 ? [-1, 0, 1] : [-1, 1];
  for (let attempt = 0; attempt < 8; attempt++) {
    let blocked = false;
    for (const side of [-1, 1]) {
      for (const end of pierEnds) {
        const px = span.x + nx * lateral * side + fx * along * end;
        const pz = span.z + nz * lateral * side + fz * along * end;
        if (footingOnRoad(px, pz, span.yaw, footingW, footingD)) blocked = true;
      }
    }
    if (!blocked) break;
    lateral += 0.55;
  }
  for (const side of [-1, 1]) {
    for (const end of pierEnds) {
      const px = span.x + nx * lateral * side + fx * along * end;
      const pz = span.z + nz * lateral * side + fz * along * end;
      if (footingOnRoad(px, pz, span.yaw, footingW, footingD)) continue;
      addOrientedBox(deck, px, pierY, pz, span.yaw, 1.28, pierH, 1.48, pier);
      addOrientedBox(deck, px, 0.22, pz, span.yaw, footingW, 0.44, footingD, pier);
    }
  }

  const wingY = underside * 0.42;
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const wx = span.x + nx * (lateral + 0.85) * side + fx * (span.length * 0.5 - 0.4) * end;
      const wz = span.z + nz * (lateral + 0.85) * side + fz * (span.length * 0.5 - 0.4) * end;
      if (footingOnRoad(wx, wz, span.yaw, 0.42, 2.4)) continue;
      addOrientedBox(deck, wx, wingY, wz, span.yaw, 0.42, underside * 0.84, 2.4, pier);
    }
  }
}

export function buildRailBridges(): THREE.Group {
  const group = new THREE.Group();
  group.name = "dressing-rail-bridges";
  const deck = new MeshAccum();
  const walls = new MeshAccum();
  for (const span of clusterSpans(collectCrossings())) {
    addBridge(deck, walls, span);
  }
  const deckMesh = meshFrom(deck, surfaceMaterial(0.84), "rail-bridge-decks", "concrete", "prop");
  const wallMesh = meshFrom(walls, surfaceMaterial(0.78), "rail-bridge-walls", "concrete", "prop");
  if (deckMesh) group.add(deckMesh);
  if (wallMesh) group.add(wallMesh);
  return group;
}
