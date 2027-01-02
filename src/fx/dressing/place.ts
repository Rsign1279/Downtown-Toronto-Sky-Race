import { lampPlan } from "../streetlamps/placement";
import { CITY } from "../../world/cityData";
import { circuitEdges } from "../../world/cityWorld";
import { DRESSING } from "./data";
import { inChaseCorridor, insideBuildingFootprint, onCircuitLine, onRacingSurface, overlapsRoad, sidewalkPoint } from "./exclusion";
import { treeScaleLimits } from "./trees";
import {
  distToSegment,
  inVisualBounds,
  pointInRing,
  polylineLength,
  ringBounds,
  ringCentroid,
  samplePolyline,
} from "./geom";
import { DressingRng, hashPlacements } from "./rng";
import { DRESSING_SEED, type Placement, type Quality } from "./types";

export interface DressingPlan {
  streetlights: Placement[];
  signals: Placement[];
  hydrants: Placement[];
  benches: Placement[];
  bins: Placement[];
  shelters: Placement[];
  trees: Placement[];
  barriers: Placement[];
  cones: Placement[];
  fences: Placement[];
  spectators: Placement[];
  hash: string;
}

function density(quality: Quality): {
  step: number;
  treeStep: number;
  parkStep: number;
  barrierStep: number;
  fenceStep: number;
  coneStep: number;
} {
  if (quality === "low") return { step: 48, treeStep: 40, parkStep: 28, barrierStep: 3.2, fenceStep: 3.3, coneStep: 16 };
  if (quality === "medium") return { step: 36, treeStep: 30, parkStep: 20, barrierStep: 2.4, fenceStep: 2.6, coneStep: 11 };
  return { step: 30, treeStep: 22, parkStep: 14, barrierStep: 2.0, fenceStep: 2.2, coneStep: 7 };
}

function place(
  list: Placement[],
  x: number,
  y: number,
  z: number,
  yaw: number,
  rng: DressingRng,
  scale = 1,
): void {
  if (!inVisualBounds(x, z, 20)) return;
  if (onRacingSurface(x, z)) return;
  list.push({
    x,
    y,
    z,
    yaw: yaw + rng.signed() * 0.08,
    scale: scale * rng.range(0.92, 1.08),
    variant: rng.int(0, 4),
    tint: rng.next(),
  });
}

function placeProp(
  list: Placement[],
  x: number,
  y: number,
  z: number,
  yaw: number,
  rng: DressingRng,
  scale = 1,
  jitter = 0.035,
): void {
  if (!inVisualBounds(x, z, 20)) return;
  if (onRacingSurface(x, z)) return;
  list.push({
    x,
    y,
    z,
    yaw: yaw + rng.signed() * jitter,
    scale: scale * rng.range(0.94, 1.06),
    variant: rng.int(0, 4),
    tint: rng.next(),
  });
}

function sidewalkOffset(
  x: number,
  z: number,
  yaw: number,
  side: number,
  dist: number,
): { x: number; z: number } {
  return {
    x: x + Math.cos(yaw) * side * dist,
    z: z - Math.sin(yaw) * side * dist,
  };
}

function alongRoad(x: number, z: number, yaw: number, dist: number): { x: number; z: number } {
  return {
    x: x + Math.sin(yaw) * dist,
    z: z + Math.cos(yaw) * dist,
  };
}

function intersectionCorner(x: number, z: number): { x: number; z: number; yaw: number } | null {
  const pose = nearestRoadPose(x, z);
  const tries: Array<{ yaw: number; side: number; along: number }> = [
    { yaw: pose.yaw, side: 1, along: 5.2 },
    { yaw: pose.yaw, side: -1, along: 5.2 },
    { yaw: pose.yaw, side: 1, along: -5.2 },
    { yaw: pose.yaw, side: -1, along: -5.2 },
    { yaw: pose.yaw + Math.PI / 2, side: 1, along: 5.2 },
    { yaw: pose.yaw + Math.PI / 2, side: -1, along: 5.2 },
  ];
  for (const attempt of tries) {
    const base = alongRoad(x, z, attempt.yaw, attempt.along);
    const walk = offRoadSidewalk(base.x, base.z, attempt.yaw, attempt.side, pose.half + 0.95);
    if (!walk) continue;
    if (onRacingSurface(walk.x, walk.z, 0.25)) continue;
    return { x: walk.x, z: walk.z, yaw: Math.atan2(x - walk.x, z - walk.z) };
  }
  return null;
}

function nearestRoadPose(x: number, z: number): { yaw: number; half: number; dist: number } {
  let best = Infinity;
  let yaw = 0;
  let half = 4;
  for (const road of CITY.roads) {
    for (let i = 0; i < road.pts.length - 2; i += 2) {
      const ax = road.pts[i]!;
      const az = road.pts[i + 1]!;
      const bx = road.pts[i + 2]!;
      const bz = road.pts[i + 3]!;
      const dist = distToSegment(x, z, ax, az, bx, bz);
      if (dist < best) {
        best = dist;
        yaw = Math.atan2(bx - ax, bz - az);
        half = road.width * 0.5;
      }
    }
  }
  return { yaw, half, dist: best };
}

function offRoadSidewalk(x: number, z: number, yaw: number, side: number, start: number): { x: number; z: number } | null {
  for (let extra = 0; extra <= 3.2; extra += 0.35) {
    const walk = sidewalkPoint(x, z, yaw, side, start + extra);
    if (!onRacingSurface(walk.x, walk.z, 0.2) && inVisualBounds(walk.x, walk.z, 20)) return walk;
  }
  return null;
}

function awayFromLine(line: number[], x: number, z: number, dist: number): { x: number; z: number } {
  let best = Infinity;
  let nx = 0;
  let nz = 1;
  for (let i = 0; i < line.length - 2; i += 2) {
    const ax = line[i]!;
    const az = line[i + 1]!;
    const bx = line[i + 2]!;
    const bz = line[i + 3]!;
    const d = distToSegment(x, z, ax, az, bx, bz);
    if (d < best) {
      best = d;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const px = ax + dx * 0.5;
      const pz = az + dz * 0.5;
      const vx = x - px;
      const vz = z - pz;
      const vlen = Math.hypot(vx, vz);
      if (vlen > 1e-4) {
        nx = vx / vlen;
        nz = vz / vlen;
      } else {
        nx = -dz / len;
        nz = dx / len;
      }
    }
  }
  return { x: x + nx * dist, z: z + nz * dist };
}

export function planDressing(quality: Quality, circuitId: string | null, seed = DRESSING_SEED, dense = true): DressingPlan {
  const rng = new DressingRng(seed);
  const budget = density(quality);
  const streetlights: Placement[] = [];
  const signals: Placement[] = [];
  const hydrants: Placement[] = [];
  const benches: Placement[] = [];
  const bins: Placement[] = [];
  const shelters: Placement[] = [];
  const trees: Placement[] = [];
  const barriers: Placement[] = [];
  const cones: Placement[] = [];
  const fences: Placement[] = [];
  const spectators: Placement[] = [];
  const treeRngSink: Placement[] = [];

  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    const length = polylineLength(road.pts);
    let pole = 0;
    for (let d = 8; d < length; d += budget.step) {
      const sample = samplePolyline(road.pts, d);
      if (!sample) continue;
      rng.next();
      const side = ((pole + (road.id & 1)) % 2 === 0) ? 1 : -1;
      pole += 1;
      const along = rng.signed() * Math.min(3.4, budget.step * 0.08);
      const poleSample = alongRoad(sample.x, sample.z, sample.yaw, along);
      const walk = offRoadSidewalk(poleSample.x, poleSample.z, sample.yaw, side, road.width * 0.5 + 0.85)
        ?? sidewalkPoint(poleSample.x, poleSample.z, sample.yaw, side, road.width * 0.5 + 0.85);
      const lampYaw = side > 0 ? sample.yaw + Math.PI : sample.yaw;
      placeProp(streetlights, walk.x, 0, walk.z, lampYaw, rng, 1, 0.02);
      if (rng.next() > 0.46) {
        const hydrant = sidewalkOffset(walk.x, walk.z, sample.yaw, side, -0.18);
        if (!onRacingSurface(hydrant.x, hydrant.z, 0.35)) {
          placeProp(hydrants, hydrant.x, 0, hydrant.z, sample.yaw, rng, 1, 0.04);
        }
      }
      if (rng.next() > 0.62) {
        const binWalk = alongRoad(walk.x, walk.z, sample.yaw, 0.85);
        const bin = sidewalkOffset(binWalk.x, binWalk.z, sample.yaw, side, 0.28);
        placeProp(bins, bin.x, 0, bin.z, sample.yaw, rng);
      }
      if (rng.next() > 0.7) {
        const benchWalk = alongRoad(walk.x, walk.z, sample.yaw, -0.9);
        const bench = sidewalkOffset(benchWalk.x, benchWalk.z, sample.yaw, side, 0.55);
        const faceRoad = side > 0 ? sample.yaw + Math.PI : sample.yaw;
        placeProp(benches, bench.x, 0, bench.z, faceRoad, rng, 1, 0.03);
      }
      if (road.tram && rng.next() > 0.78) {
        const shelter = sidewalkOffset(walk.x, walk.z, sample.yaw, side, 0.7);
        const faceRoad = side > 0 ? sample.yaw + Math.PI : sample.yaw;
        placeProp(shelters, shelter.x, 0, shelter.z, faceRoad, rng, 1, 0.02);
      }
      const other = -side;
      const farWalk = offRoadSidewalk(poleSample.x, poleSample.z, sample.yaw, other, road.width * 0.5 + 0.85);
      if (farWalk && rng.next() > 0.74) {
        const bin = sidewalkOffset(farWalk.x, farWalk.z, sample.yaw, other, 0.22);
        placeProp(bins, bin.x, 0, bin.z, sample.yaw, rng);
      }
    }
    for (let d = 10; d < length; d += budget.treeStep) {
      const sample = samplePolyline(road.pts, d);
      if (!sample) continue;
      for (const side of [-1, 1]) {
        if (rng.next() < 0.28) continue;
        const walk = sidewalkPoint(sample.x, sample.z, sample.yaw, side, road.width * 0.5 + 0.7);
        place(treeRngSink, walk.x, 0, walk.z, rng.range(0, Math.PI * 2), rng, rng.range(0.85, 1.25));
      }
    }
  }

  const seen = new Set<string>();
  for (const sign of CITY.signs) {
    const id = `${Math.round(sign.x / 12)},${Math.round(sign.z / 12)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const corner = intersectionCorner(sign.x, sign.z);
    if (!corner) continue;
    placeProp(signals, corner.x, 0, corner.z, corner.yaw, rng, 1, 0.02);
    const hydrant = sidewalkOffset(corner.x, corner.z, corner.yaw, 1, 0.55);
    if (!onRacingSurface(hydrant.x, hydrant.z, 0.3)) {
      placeProp(hydrants, hydrant.x, 0, hydrant.z, corner.yaw, rng, 1, 0.04);
    }
  }

  const namedParks = DRESSING.parks.filter((park) => park.name);
  for (const park of DRESSING.parks) {
    const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < park.pts.length; i += 2) {
      bounds.minX = Math.min(bounds.minX, park.pts[i]!);
      bounds.maxX = Math.max(bounds.maxX, park.pts[i]!);
      bounds.minZ = Math.min(bounds.minZ, park.pts[i + 1]!);
      bounds.maxZ = Math.max(bounds.maxZ, park.pts[i + 1]!);
    }
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    if (span < 18 && park.kind === "grass") continue;
    const nested = !park.name && nestedInNamedPark(park.pts, namedParks);
    if (!nested) scatterParkTrees(treeRngSink, park.pts, park.kind, span, budget.parkStep, rng, 0.9, 1.35);
    if (park.kind === "park" || park.kind === "playground") {
      scatterPoly(benches, park.pts, budget.parkStep * 2.4, rng, 1, 1);
    }
  }
  for (const wood of DRESSING.woods) {
    scatterPoly(treeRngSink, wood.pts, Math.max(5, budget.parkStep * 0.7), rng, 1.05, 1.55);
  }

  if (circuitId) {
    const circuit = CITY.circuits.find((item) => item.id === circuitId);
    if (circuit) {
      const edges = circuitEdges(circuit);
      dressBarrier(edges.left, barriers, cones, fences, spectators, rng, circuitId, circuit.line, budget);
      dressBarrier(edges.right, barriers, cones, fences, spectators, rng, circuitId, circuit.line, budget);
    }
  }

  plantTrees(trees, quality, new DressingRng(seed ^ 0x51ed7ee5));

  if (dense) {
    for (const list of [trees, streetlights, signals, benches, shelters, bins, hydrants]) {
      let count = 0;
      for (const item of list) {
        if (!overlapsRoad(item.x, item.z, list === trees ? 0.55 : 0.2)) list[count++] = item;
      }
      list.length = count;
    }
    fillGaps(trees, quality, new DressingRng(seed ^ 0x28129), streetlights);
  }

  const all = [
    ...streetlights,
    ...signals,
    ...hydrants,
    ...benches,
    ...bins,
    ...shelters,
    ...trees,
    ...barriers,
    ...cones,
    ...fences,
    ...spectators,
  ];
  return {
    streetlights,
    signals,
    hydrants,
    benches,
    bins,
    shelters,
    trees,
    barriers,
    cones,
    fences,
    spectators,
    hash: hashPlacements(all),
  };
}

function treeSpacing(quality: Quality): { streetStep: number; parkStep: number; woodStep: number } {
  if (quality === "low") return { streetStep: 32, parkStep: 22, woodStep: 10 };
  if (quality === "medium") return { streetStep: 24, parkStep: 16, woodStep: 8 };
  return { streetStep: 18, parkStep: 13, woodStep: 6.6 };
}

function onPitch(x: number, z: number): boolean {
  for (const field of DRESSING.pitches) {
    if (pointInRing(x, z, field.pts)) return true;
  }
  return false;
}

function placeTree(
  list: Placement[],
  x: number,
  y: number,
  z: number,
  yaw: number,
  rng: DressingRng,
  scale = 1,
): boolean {
  if (!inVisualBounds(x, z, 20)) return false;
  if (onRacingSurface(x, z, 0.55)) return false;
  if (inChaseCorridor(x, z)) return false;
  if (insideBuildingFootprint(x, z, 0.35)) return false;
  if (onPitch(x, z)) return false;
  const variant = rng.int(0, 4);
  const limits = treeScaleLimits(variant % 4);
  const rawScale = scale * rng.range(0.86, 1.16);
  list.push({
    x,
    y,
    z,
    yaw: yaw + rng.signed() * 0.18,
    scale: Math.min(limits.max, Math.max(limits.min, rawScale)),
    variant,
    tint: rng.next(),
  });
  return true;
}

function plantTrees(list: Placement[], quality: Quality, rng: DressingRng): void {
  const spacing = treeSpacing(quality);
  plantStreetTrees(list, spacing.streetStep, rng);
  const namedParks = DRESSING.parks.filter((park) => park.name);
  for (const park of DRESSING.parks) {
    const bounds = ringBounds(park.pts);
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    if (span < 12 && park.kind === "grass") continue;
    const nested = !park.name && nestedInNamedPark(park.pts, namedParks);
    if (nested) continue;
    plantParkTrees(list, park.pts, park.kind, span, spacing.parkStep, rng);
  }
  for (const wood of DRESSING.woods) {
    plantWoodTrees(list, wood.pts, spacing.woodStep, rng);
  }
}

// Keep the original trees in place and fill only gaps wider than a crown.
function fillGaps(trees: Placement[], quality: Quality, rng: DressingRng, streetlights: Placement[] = []): void {
  const candidates: Placement[] = [];
  plantStreetTrees(candidates, treeSpacing(quality).streetStep * 0.8, rng, 3.35);
  for (const park of DRESSING.parks) {
    if (park.kind !== "park") continue;
    const bounds = ringBounds(park.pts);
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    plantParkTrees(candidates, park.pts, park.kind, span, treeSpacing(quality).parkStep, rng);
  }
  const gap = quality === "high" ? 6 : quality === "medium" ? 8 : 11;
  const cells = new Map<number, Placement[]>();
  function insert(tree: Placement): void {
    const key = Math.floor(tree.x / gap) * 4096 + Math.floor(tree.z / gap);
    const bucket = cells.get(key);
    if (bucket) bucket.push(tree);
    else cells.set(key, [tree]);
  }
  trees.forEach(insert);
  streetlights.forEach(insert);
  for (const lamp of lampPlan()) insert({ x: lamp.x, y: 0, z: lamp.z, yaw: 0, scale: 1, variant: 0, tint: 0 });
  candidate: for (const tree of candidates) {
    if (overlapsRoad(tree.x, tree.z, 0.55)) continue;
    const x = Math.floor(tree.x / gap);
    const z = Math.floor(tree.z / gap);
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = z - 1; j <= z + 1; j++) {
        const neighbors = cells.get(i * 4096 + j);
        if (neighbors?.some(p => (tree.x - p.x) ** 2 + (tree.z - p.z) ** 2 < gap * gap)) continue candidate;
      }
    }
    insert(tree);
    trees.push(tree);
  }
}

function plantStreetTrees(list: Placement[], step: number, rng: DressingRng, setback = 0.85): void {
  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    const length = polylineLength(road.pts);
    for (const side of [-1, 1]) {
      let d = 7 + rng.range(0, step * 0.85);
      while (d < length - 4) {
        const sample = samplePolyline(road.pts, d);
        d += step * rng.range(0.68, 1.38);
        if (!sample) continue;
        if (rng.next() < 0.14) continue;
        const walk = sidewalkPoint(sample.x, sample.z, sample.yaw, side, road.width * 0.5 + setback);
        const x = walk.x + rng.signed() * 0.55;
        const z = walk.z + rng.signed() * 0.55;
        placeTree(list, x, 0, z, rng.range(0, Math.PI * 2), rng, rng.range(0.88, 1.32));
      }
    }
  }
}

function plantParkTrees(
  list: Placement[],
  pts: number[],
  kind: string,
  span: number,
  step: number,
  rng: DressingRng,
): void {
  const bounds = ringBounds(pts);
  if (!inVisualBounds((bounds.minX + bounds.maxX) * 0.5, (bounds.minZ + bounds.maxZ) * 0.5, 80)) return;
  const origin = parkOrigin(pts);
  if (!origin) return;
  const area = ringArea(pts);
  const target = lushParkTreeTarget(area, span, step, kind);
  if (target <= 0) return;

  const occupied: Array<{ x: number; z: number }> = [];
  const minGap = Math.max(2.8, step * 0.34);
  const lawnRadius = span >= 42 ? Math.min(span * 0.22, Math.max(11, Math.sqrt(area) * 0.24)) : 0;
  const before = list.length;

  const tryPlace = (x: number, z: number, scaleMin: number, scaleMax: number): boolean => {
    if (!pointInRing(x, z, pts)) return false;
    if (lawnRadius > 0 && Math.hypot(x - origin.x, z - origin.z) < lawnRadius) return false;
    if (tooClose(occupied, x, z, minGap * rng.range(0.82, 1.18))) return false;
    if (!placeTree(list, x, 0, z, rng.range(0, Math.PI * 2), rng, rng.range(scaleMin, scaleMax))) return false;
    occupied.push({ x, z });
    return true;
  };

  const peri = polylineLength(pts);
  const edgeBudget = Math.max(1, Math.round(target * (span >= 48 ? 0.42 : 0.64)));
  let planted = 0;
  if (peri >= 8) {
    for (let d = rng.range(0.4, 5.5); d < peri && planted < edgeBudget; d += rng.range(3.6, 7.8)) {
      if (rng.next() < 0.12) continue;
      const sample = samplePolyline(pts, d);
      if (!sample) continue;
      const inset = rng.range(2.1, Math.min(8.2, step * 0.55));
      const inward = insetToward(sample, origin, inset);
      if (tryPlace(inward.x + rng.signed() * 1.7, inward.z + rng.signed() * 1.7, 0.92, 1.38)) planted += 1;
    }
  }

  const groveCount = parkGroveCount(span, kind) + (span >= 70 ? 1 : 0);
  const remaining = Math.max(0, target - (list.length - before));
  if (groveCount > 0 && remaining > 0) {
    const perGrove = Math.max(3, Math.ceil(remaining / groveCount));
    for (let g = 0; g < groveCount && list.length - before < target; g++) {
      const grove = groveCenter(pts, origin, span, lawnRadius, rng);
      if (!grove) continue;
      const radius = Math.min(18, Math.max(5.2, span * 0.1 + rng.range(0, 4)));
      let grovePlanted = 0;
      let attempts = 0;
      const groveTarget = Math.min(perGrove, target - (list.length - before));
      while (grovePlanted < groveTarget && attempts < groveTarget * 12) {
        attempts += 1;
        const ang = rng.range(0, Math.PI * 2);
        const dist = Math.pow(rng.next(), 0.62) * radius;
        if (tryPlace(grove.x + Math.cos(ang) * dist, grove.z + Math.sin(ang) * dist, 0.9, 1.42)) grovePlanted += 1;
      }
    }
  }

  let fillAttempts = 0;
  const fillCap = target * 10;
  while (list.length - before < target && fillAttempts < fillCap) {
    fillAttempts += 1;
    const edge = samplePolyline(pts, rng.range(0, Math.max(1, peri)));
    if (!edge) break;
    const inset = rng.range(2.0, Math.min(18, Math.max(4.5, span * 0.16)));
    const toward = insetToward(edge, origin, inset);
    tryPlace(toward.x + rng.signed() * 2.4, toward.z + rng.signed() * 2.4, 0.88, 1.36);
  }
}

function lushParkTreeTarget(area: number, span: number, step: number, kind: string): number {
  const cell = step * step;
  let target = Math.round(area / cell);
  if (span >= 48) target = Math.round(target * 0.9);
  if (kind === "playground") target = Math.round(target * 0.55);
  if (kind === "garden") target = Math.round(target * 0.72);
  if (kind === "grass" && span < 22) target = Math.min(target, 2);
  const cap = span >= 220 ? 520 : span >= 120 ? 280 : span >= 60 ? 110 : 40;
  const floor = span >= 40 ? 4 : span >= 22 ? 2 : span >= 12 ? 1 : 0;
  return Math.max(floor, Math.min(cap, Math.max(0, target)));
}

function plantWoodTrees(list: Placement[], pts: number[], step: number, rng: DressingRng): void {
  const bounds = ringBounds(pts);
  if (!inVisualBounds((bounds.minX + bounds.maxX) * 0.5, (bounds.minZ + bounds.maxZ) * 0.5, 80)) return;
  const origin = parkOrigin(pts) ?? ringCentroid(pts);
  const peri = polylineLength(pts);
  const area = ringArea(pts);
  const target = Math.max(3, Math.min(220, Math.round(area / (step * step * 0.72))));
  const occupied: Array<{ x: number; z: number }> = [];
  const minGap = Math.max(2.4, step * 0.42);
  let planted = 0;
  let attempts = 0;
  while (planted < target && attempts < target * 14) {
    attempts += 1;
    let x: number;
    let z: number;
    if (rng.next() < 0.38 && peri > 4) {
      const edge = samplePolyline(pts, rng.range(0, peri));
      if (!edge) continue;
      const inset = rng.range(1.2, Math.min(10, step * 1.4));
      const inward = insetToward(edge, origin, inset);
      x = inward.x + rng.signed() * 1.6;
      z = inward.z + rng.signed() * 1.6;
    } else {
      x = bounds.minX + rng.next() * (bounds.maxX - bounds.minX);
      z = bounds.minZ + rng.next() * (bounds.maxZ - bounds.minZ);
    }
    if (!pointInRing(x, z, pts)) continue;
    if (tooClose(occupied, x, z, minGap * rng.range(0.8, 1.25))) continue;
    if (!placeTree(list, x, 0, z, rng.range(0, Math.PI * 2), rng, rng.range(1.02, 1.58))) continue;
    occupied.push({ x, z });
    planted += 1;
  }
}

function nestedInNamedPark(pts: number[], namedParks: Array<{ pts: number[] }>): boolean {
  const c = ringCentroid(pts);
  for (const park of namedParks) {
    if (pointInRing(c.x, c.z, park.pts)) return true;
  }
  return false;
}

function scatterParkTrees(
  list: Placement[],
  pts: number[],
  kind: string,
  span: number,
  step: number,
  rng: DressingRng,
  scaleMin: number,
  scaleMax: number,
): void {
  const bounds = ringBounds(pts);
  if (!inVisualBounds((bounds.minX + bounds.maxX) * 0.5, (bounds.minZ + bounds.maxZ) * 0.5, 80)) return;
  const origin = parkOrigin(pts);
  if (!origin) return;
  const area = ringArea(pts);
  const target = parkTreeTarget(area, span, step, kind);
  if (target <= 0) return;

  const occupied: Array<{ x: number; z: number }> = [];
  const minGap = Math.max(3.4, step * 0.38);
  const lawnRadius = span >= 48 ? Math.min(span * 0.26, Math.max(14, Math.sqrt(area) * 0.28)) : 0;
  const before = list.length;

  const tryPlace = (x: number, z: number): boolean => {
    if (!pointInRing(x, z, pts)) return false;
    if (lawnRadius > 0 && Math.hypot(x - origin.x, z - origin.z) < lawnRadius) return false;
    if (tooClose(occupied, x, z, minGap)) return false;
    const count = list.length;
    place(list, x, 0, z, rng.range(0, Math.PI * 2), rng, rng.range(scaleMin, scaleMax));
    if (list.length === count) return false;
    occupied.push({ x, z });
    return true;
  };

  const edgeBudget = Math.max(1, Math.round(target * (span >= 48 ? 0.48 : 0.7)));
  placeEdgeTrees(pts, origin, edgeBudget, step, rng, tryPlace);

  const groveCount = parkGroveCount(span, kind);
  const remaining = Math.max(0, target - (list.length - before));
  if (groveCount > 0 && remaining > 0) {
    const perGrove = Math.max(2, Math.ceil(remaining / groveCount));
    for (let g = 0; g < groveCount && list.length - before < target; g++) {
      const grove = groveCenter(pts, origin, span, lawnRadius, rng);
      if (!grove) continue;
      const radius = Math.min(16, Math.max(5.5, span * 0.09 + rng.range(0, 3)));
      let planted = 0;
      let attempts = 0;
      const groveTarget = Math.min(perGrove, target - (list.length - before));
      while (planted < groveTarget && attempts < groveTarget * 10) {
        attempts += 1;
        const ang = rng.range(0, Math.PI * 2);
        const dist = Math.sqrt(rng.next()) * radius;
        const x = grove.x + Math.cos(ang) * dist;
        const z = grove.z + Math.sin(ang) * dist;
        if (tryPlace(x, z)) planted += 1;
      }
    }
  }

  let fillAttempts = 0;
  const fillCap = target * 8;
  while (list.length - before < target && fillAttempts < fillCap) {
    fillAttempts += 1;
    const edge = samplePolyline(pts, rng.range(0, Math.max(1, polylineLength(pts))));
    if (!edge) break;
    const inset = rng.range(2.2, Math.min(16, Math.max(4, span * 0.14)));
    const toward = insetToward(edge, origin, inset);
    const x = toward.x + rng.signed() * 1.8;
    const z = toward.z + rng.signed() * 1.8;
    tryPlace(x, z);
  }
}

function placeEdgeTrees(
  pts: number[],
  origin: { x: number; z: number },
  budget: number,
  step: number,
  rng: DressingRng,
  tryPlace: (x: number, z: number) => boolean,
): void {
  const peri = polylineLength(pts);
  if (peri < 8) return;
  const edgeStep = Math.max(5.5, step * 0.72);
  let planted = 0;
  for (let d = rng.range(0.8, edgeStep); d < peri && planted < budget; d += edgeStep * rng.range(0.72, 1.28)) {
    if (rng.next() < 0.18) continue;
    const sample = samplePolyline(pts, d);
    if (!sample) continue;
    const inset = rng.range(2.4, Math.min(7.5, step * 0.42));
    const inward = insetToward(sample, origin, inset);
    const x = inward.x + rng.signed() * 1.4;
    const z = inward.z + rng.signed() * 1.4;
    if (tryPlace(x, z)) planted += 1;
  }
}

function parkTreeTarget(area: number, span: number, step: number, kind: string): number {
  const cell = step * step;
  let target = Math.round(area / cell);
  if (span >= 48) target = Math.round(target * 0.84);
  if (kind === "playground") target = Math.round(target * 0.58);
  if (kind === "garden") target = Math.round(target * 0.7);
  if (kind === "grass" && span < 26) target = Math.min(target, 1);
  const cap = span >= 220 ? 460 : span >= 120 ? 230 : span >= 60 ? 84 : 32;
  const floor = span >= 40 ? 2 : span >= 22 ? 1 : 0;
  return Math.max(floor, Math.min(cap, Math.max(0, target)));
}

function parkGroveCount(span: number, kind: string): number {
  if (kind === "playground" && span < 40) return 1;
  if (span < 26) return 0;
  if (span < 50) return 1;
  if (span < 90) return 2;
  if (span < 160) return 4;
  if (span < 280) return 6;
  return 8;
}

function groveCenter(
  pts: number[],
  origin: { x: number; z: number },
  span: number,
  lawnRadius: number,
  rng: DressingRng,
): { x: number; z: number } | null {
  const peri = polylineLength(pts);
  for (let i = 0; i < 10; i++) {
    const sample = samplePolyline(pts, rng.range(0, Math.max(1, peri)));
    if (!sample) continue;
    const inset = rng.range(5, Math.min(20, Math.max(8, span * 0.16)));
    const center = insetToward(sample, origin, inset);
    const x = center.x + rng.signed() * 2.2;
    const z = center.z + rng.signed() * 2.2;
    if (!pointInRing(x, z, pts)) continue;
    if (lawnRadius > 0 && Math.hypot(x - origin.x, z - origin.z) < lawnRadius + 4) continue;
    return { x, z };
  }
  return null;
}

function parkOrigin(pts: number[]): { x: number; z: number } | null {
  const c = ringCentroid(pts);
  if (pointInRing(c.x, c.z, pts)) return c;
  const bounds = ringBounds(pts);
  const x = (bounds.minX + bounds.maxX) * 0.5;
  const z = (bounds.minZ + bounds.maxZ) * 0.5;
  if (pointInRing(x, z, pts)) return { x, z };
  return c;
}

function insetToward(
  from: { x: number; z: number },
  toward: { x: number; z: number },
  dist: number,
): { x: number; z: number } {
  const dx = toward.x - from.x;
  const dz = toward.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return { x: from.x, z: from.z };
  const t = Math.min(dist, len * 0.42) / len;
  return { x: from.x + dx * t, z: from.z + dz * t };
}

function tooClose(occupied: Array<{ x: number; z: number }>, x: number, z: number, gap: number): boolean {
  const gap2 = gap * gap;
  for (const item of occupied) {
    const dx = item.x - x;
    const dz = item.z - z;
    if (dx * dx + dz * dz < gap2) return true;
  }
  return false;
}

function ringArea(pts: number[]): number {
  let area = 0;
  const count = pts.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    area += pts[j * 2]! * pts[i * 2 + 1]! - pts[i * 2]! * pts[j * 2 + 1]!;
  }
  return Math.abs(area) * 0.5;
}

function scatterPoly(
  list: Placement[],
  pts: number[],
  step: number,
  rng: DressingRng,
  scaleMin: number,
  scaleMax: number,
): void {
  const bounds = ringBounds(pts);
  if (!inVisualBounds((bounds.minX + bounds.maxX) * 0.5, (bounds.minZ + bounds.maxZ) * 0.5, 80)) return;
  for (let x = bounds.minX; x <= bounds.maxX; x += step) {
    for (let z = bounds.minZ; z <= bounds.maxZ; z += step) {
      const px = x + rng.signed() * step * 0.35;
      const pz = z + rng.signed() * step * 0.35;
      if (!pointInRing(px, pz, pts)) continue;
      place(list, px, 0, pz, rng.range(0, Math.PI * 2), rng, rng.range(scaleMin, scaleMax));
    }
  }
}

function dressBarrier(
  edge: number[],
  barriers: Placement[],
  cones: Placement[],
  fences: Placement[],
  spectators: Placement[],
  rng: DressingRng,
  circuitId: string,
  line: number[],
  budget: { barrierStep: number; fenceStep: number; coneStep: number },
): void {
  const length = polylineLength(edge);
  for (let d = 3; d < length; d += budget.barrierStep) {
    const sample = samplePolyline(edge, d);
    if (!sample) continue;
    let x = sample.x;
    let z = sample.z;
    for (let push = 0.7; push <= 2.8 && onRacingSurface(x, z, 0.2); push += 0.45) {
      const pushed = awayFromLine(line, sample.x, sample.z, push);
      x = pushed.x;
      z = pushed.z;
    }
    placeProp(barriers, x, 0, z, sample.yaw, rng, 1, 0.02);
  }
  for (let d = 4; d < length; d += budget.coneStep) {
    const sample = samplePolyline(edge, d);
    if (!sample) continue;
    let cone = awayFromLine(line, sample.x, sample.z, 0.7);
    for (let push = 0.7; push <= 2.6 && onRacingSurface(cone.x, cone.z, 0.2); push += 0.4) {
      cone = awayFromLine(line, sample.x, sample.z, push);
    }
    placeProp(cones, cone.x, 0, cone.z, sample.yaw, rng, 1, 0.08);
  }
  for (let d = 2.2; d < length; d += budget.fenceStep) {
    const sample = samplePolyline(edge, d);
    if (!sample) continue;
    const outward = awayFromLine(line, sample.x, sample.z, 1.55);
    if (onRacingSurface(outward.x, outward.z, 0.35)) continue;
    if (onCircuitLine(outward.x, outward.z, circuitId, 4.6)) continue;
    placeProp(fences, outward.x, 0, outward.z, sample.yaw, rng, 1, 0.015);
    if (rng.next() > 0.45) {
      const crowd = awayFromLine(line, sample.x, sample.z, 2.85);
      if (!onRacingSurface(crowd.x, crowd.z, 0.8) && !onCircuitLine(crowd.x, crowd.z, circuitId, 5.4)) {
        const faceX = sample.x - crowd.x;
        const faceZ = sample.z - crowd.z;
        placeProp(spectators, crowd.x, 0, crowd.z, Math.atan2(faceX, faceZ), rng, rng.range(0.94, 1.08), 0.12);
      }
    }
  }
}

export function solidPlacements(plan: DressingPlan): Placement[] {
  return [
    ...plan.streetlights,
    ...plan.signals,
    ...plan.hydrants,
    ...plan.benches,
    ...plan.bins,
    ...plan.shelters,
    ...plan.trees,
    ...plan.barriers,
    ...plan.cones,
    ...plan.fences,
    ...plan.spectators,
  ];
}
