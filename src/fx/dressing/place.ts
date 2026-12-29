import { CITY } from "../../world/cityData";
import { circuitEdges } from "../../world/cityWorld";
import { DRESSING } from "./data";
import { onCircuitLine, onRacingSurface, sidewalkPoint } from "./exclusion";
import { inVisualBounds, pointInRing, polylineLength, ringBounds, samplePolyline } from "./geom";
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

function density(quality: Quality): { step: number; treeStep: number; parkStep: number } {
  if (quality === "low") return { step: 48, treeStep: 40, parkStep: 28 };
  if (quality === "medium") return { step: 36, treeStep: 30, parkStep: 20 };
  return { step: 30, treeStep: 22, parkStep: 14 };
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

export function planDressing(quality: Quality, circuitId: string | null, seed = DRESSING_SEED): DressingPlan {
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

  for (const road of CITY.roads) {
    if (road.kind === "motorway" || road.kind === "motorway_link") continue;
    const length = polylineLength(road.pts);
    for (let d = 8; d < length; d += budget.step) {
      const sample = samplePolyline(road.pts, d);
      if (!sample) continue;
      const side = rng.next() > 0.5 ? 1 : -1;
      const walk = sidewalkPoint(sample.x, sample.z, sample.yaw, side, road.width * 0.5);
      place(streetlights, walk.x, 0, walk.z, sample.yaw, rng);
      if (rng.next() > 0.72) place(hydrants, walk.x + 0.6, 0, walk.z, sample.yaw, rng, 1);
      if (rng.next() > 0.8) place(bins, walk.x - 0.4, 0, walk.z + 0.3, sample.yaw, rng);
      if (rng.next() > 0.86) place(benches, walk.x, 0, walk.z, sample.yaw + Math.PI / 2, rng);
      if (road.tram && rng.next() > 0.9) place(shelters, walk.x, 0, walk.z, sample.yaw, rng);
    }
    for (let d = 10; d < length; d += budget.treeStep) {
      const sample = samplePolyline(road.pts, d);
      if (!sample) continue;
      for (const side of [-1, 1]) {
        if (rng.next() < 0.28) continue;
        const walk = sidewalkPoint(sample.x, sample.z, sample.yaw, side, road.width * 0.5 + 0.7);
        place(trees, walk.x, 0, walk.z, rng.range(0, Math.PI * 2), rng, rng.range(0.85, 1.25));
      }
    }
  }

  const seen = new Set<string>();
  for (const sign of CITY.signs) {
    const id = `${Math.round(sign.x / 16)},${Math.round(sign.z / 16)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    place(signals, sign.x, 0, sign.z, 0, rng);
  }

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
    scatterPoly(trees, park.pts, budget.parkStep, rng, 0.9, 1.35);
    if (park.kind === "park" || park.kind === "playground") {
      scatterPoly(benches, park.pts, budget.parkStep * 2.4, rng, 1, 1);
    }
  }
  for (const wood of DRESSING.woods) {
    scatterPoly(trees, wood.pts, Math.max(5, budget.parkStep * 0.7), rng, 1.05, 1.55);
  }

  if (circuitId) {
    const circuit = CITY.circuits.find((item) => item.id === circuitId);
    if (circuit) {
      const edges = circuitEdges(circuit);
      dressBarrier(edges.left, barriers, cones, fences, spectators, rng, circuitId);
      dressBarrier(edges.right, barriers, cones, fences, spectators, rng, circuitId);
    }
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
): void {
  const length = polylineLength(edge);
  for (let d = 4; d < length; d += 7.5) {
    const sample = samplePolyline(edge, d);
    if (!sample) continue;
    place(barriers, sample.x, 0, sample.z, sample.yaw, rng);
    if (rng.next() > 0.7) place(cones, sample.x, 0, sample.z, sample.yaw, rng);
  }
  for (let d = 6; d < length; d += 11) {
    const sample = samplePolyline(edge, d);
    if (!sample) continue;
    const outward = sidewalkPoint(sample.x, sample.z, sample.yaw, 1, 1.4);
    if (onCircuitLine(outward.x, outward.z, circuitId, 4.4)) continue;
    place(fences, outward.x, 0, outward.z, sample.yaw, rng);
    if (rng.next() > 0.45) {
      const crowd = sidewalkPoint(sample.x, sample.z, sample.yaw, 1, 2.6);
      if (!onRacingSurface(crowd.x, crowd.z, 0.8) && !onCircuitLine(crowd.x, crowd.z, circuitId, 5.2)) {
        place(spectators, crowd.x, 0, crowd.z, sample.yaw + Math.PI, rng);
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
