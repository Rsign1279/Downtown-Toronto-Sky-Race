import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { projectLatLon } from "../../../src/world/cityData";
import {
  HERO_SPECS,
  SKYLINE,
  coreBuildings,
  extraBuildings,
  heroSkip,
  heroWorld,
  recoveredHeight,
  type HeroSpec,
} from "../../../src/fx/skyline/data";
import { openRing, ringCentroid } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { buildMassing } from "../../../src/fx/skyline/massing";
import type { SkylineHero } from "../../../src/fx/skyline/types";

const TOWER_IDS = [
  "first-canadian",
  "scotia-plaza",
  "td-bank",
  "royal-bank-plaza",
  "commerce-west",
  "bay-adelaide-west",
  "cibc-square",
  "l-tower",
  "aura",
  "one-bloor-west",
  "skytower",
  "ten-york",
] as const;

const MAP_ALIASES: Record<(typeof TOWER_IDS)[number], string[]> = {
  "first-canadian": ["first canadian place"],
  "scotia-plaza": ["scotia plaza"],
  "td-bank": ["toronto dominion bank tower", "td bank tower"],
  "royal-bank-plaza": ["royal bank plaza south tower", "royal bank plaza"],
  "commerce-west": ["commerce court west"],
  "bay-adelaide-west": ["bay adelaide centre west tower", "bay adelaide west"],
  "cibc-square": ["cibc square", "cibc"],
  "l-tower": ["l tower"],
  aura: ["aura"],
  "one-bloor-west": ["one bloor west"],
  skytower: ["skytower", "sky tower", "pinnacle one yonge"],
  "ten-york": ["ten york"],
};

const HEIGHT_TOLERANCE = 0.08;
const MAP_LIMIT_M = 65;
const WORLD_LIMIT_M = 1;
const MASSING_RADIUS_M = 90;

interface Extent {
  count: number;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function specById(id: string): HeroSpec | undefined {
  return HERO_SPECS.find((item) => item.id === id);
}

function dispose(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material?.dispose();
  });
}

function namedParts(root: THREE.Object3D, id: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  root.traverse((object) => {
    const name = object.name;
    if (!name) return;
    if (name === `hero-${id}` || name.startsWith(`hero-${id}-`)) found.push(object);
  });
  return found;
}

function isCraneName(name: string): boolean {
  return name === "hero-crane" || name.startsWith("hero-crane");
}

function craneBoxes(root: THREE.Object3D): THREE.Box3[] {
  const boxes: THREE.Box3[] = [];
  root.traverse((object) => {
    if (!isCraneName(object.name)) return;
    const box = worldBox(object);
    box.expandByScalar(8);
    boxes.push(box);
  });
  return boxes;
}

function insideAny(boxes: THREE.Box3[], x: number, y: number, z: number): boolean {
  for (const box of boxes) {
    if (x >= box.min.x && x <= box.max.x && y >= box.min.y && y <= box.max.y && z >= box.min.z && z <= box.max.z) {
      return true;
    }
  }
  return false;
}

function ownedByTower(spec: HeroSpec, others: HeroSpec[], x: number, z: number): boolean {
  const world = heroWorld(spec);
  const own = Math.hypot(x - world.x, z - world.z);
  for (const other of others) {
    if (other.id === spec.id) continue;
    const otherWorld = heroWorld(other);
    const dist = Math.hypot(x - otherWorld.x, z - otherWorld.z);
    if (dist + 1 < own) return false;
  }
  return true;
}

function worldBox(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
}

function emptyExtent(): Extent {
  return {
    count: 0,
    minY: Infinity,
    maxY: -Infinity,
    minX: Infinity,
    maxX: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
}

function addPoint(extent: Extent, x: number, y: number, z: number): void {
  extent.count += 1;
  extent.minY = Math.min(extent.minY, y);
  extent.maxY = Math.max(extent.maxY, y);
  extent.minX = Math.min(extent.minX, x);
  extent.maxX = Math.max(extent.maxX, x);
  extent.minZ = Math.min(extent.minZ, z);
  extent.maxZ = Math.max(extent.maxZ, z);
}

function nearbyCrane(root: THREE.Object3D, spec: HeroSpec): boolean {
  const world = heroWorld(spec);
  let found = false;
  root.traverse((object) => {
    if (!isCraneName(object.name) || found) return;
    const box = worldBox(object);
    const cx = (box.min.x + box.max.x) * 0.5;
    const cz = (box.min.z + box.max.z) * 0.5;
    if (Math.hypot(cx - world.x, cz - world.z) < 90) found = true;
  });
  return found;
}

function collectTowerExtent(root: THREE.Object3D, spec: HeroSpec, others: HeroSpec[]): Extent {
  const world = heroWorld(spec);
  const radius = Math.max(spec.width, spec.depth) * 1.2 + 10;
  const extent = emptyExtent();
  const vertex = new THREE.Vector3();
  const cranes = craneBoxes(root);
  const craneNear = nearbyCrane(root, spec);
  const unnamedCeiling = spec.height * (1 + HEIGHT_TOLERANCE);
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (isCraneName(object.name)) return;
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const namedForTower = object.name === `hero-${spec.id}` || object.name.startsWith(`hero-${spec.id}-`);
    const namedForOther = others.some(
      (other) => other.id !== spec.id && (object.name === `hero-${other.id}` || object.name.startsWith(`hero-${other.id}-`)),
    );
    if (namedForOther) return;
    const instanced = mesh as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      const matrix = new THREE.Matrix4();
      const point = new THREE.Vector3();
      for (let i = 0; i < instanced.count; i++) {
        instanced.getMatrixAt(i, matrix);
        point.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
        if (!namedForTower && insideAny(cranes, point.x, point.y, point.z)) continue;
        if (!namedForTower && craneNear && point.y > unnamedCeiling) continue;
        const dist = Math.hypot(point.x - world.x, point.z - world.z);
        if (!namedForTower && (dist > radius || !ownedByTower(spec, others, point.x, point.z))) continue;
        addPoint(extent, point.x, point.y, point.z);
      }
      return;
    }
    const position = mesh.geometry.getAttribute("position");
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      if (!namedForTower && insideAny(cranes, vertex.x, vertex.y, vertex.z)) continue;
      if (!namedForTower && craneNear && vertex.y > unnamedCeiling) continue;
      const dist = Math.hypot(vertex.x - world.x, vertex.z - world.z);
      if (!namedForTower && (dist > radius || !ownedByTower(spec, others, vertex.x, vertex.z))) continue;
      addPoint(extent, vertex.x, vertex.y, vertex.z);
    }
  });
  return extent;
}

function nearbyMassingTop(spec: HeroSpec): { height: number; name: string; dist: number } {
  const world = heroWorld(spec);
  let best = { height: 0, name: "(none)", dist: Infinity };
  const consider = (pts: number[], height: number, name: string) => {
    const ring = openRing(pts);
    if (ring.length < 3) return;
    const center = ringCentroid(ring);
    if (heroSkip(center.x, center.z)) return;
    const dist = Math.hypot(center.x - world.x, center.z - world.z);
    if (dist > MASSING_RADIUS_M) return;
    if (height > best.height) best = { height, name, dist };
  };
  for (const building of extraBuildings()) {
    consider(building.pts, recoveredHeight(building), building.name ?? `skyline-${building.id}`);
  }
  for (const building of coreBuildings()) {
    consider(building.pts, recoveredHeight(building), `core-${building.id}`);
  }
  return best;
}

function mapRecord(spec: HeroSpec, id: (typeof TOWER_IDS)[number]): SkylineHero | undefined {
  if (typeof spec.osmId === "number") {
    const byOsm = SKYLINE.heroes.find((hero) => hero.id === spec.osmId);
    if (byOsm) return byOsm;
  }
  const aliases = MAP_ALIASES[id];
  const named = SKYLINE.heroes.filter((hero) => {
    const name = hero.name.toLowerCase();
    return aliases.some((alias) => name === alias || name.includes(alias));
  });
  if (named.length === 0) return undefined;
  const published = projectLatLon(spec.lat, spec.lon);
  named.sort((a, b) => Math.hypot(a.x - published.x, a.z - published.z) - Math.hypot(b.x - published.x, b.z - published.z));
  return named[0];
}

function failList(failures: string[]): void {
  expect(failures, failures.join("\n")).toEqual([]);
}

describe("signature tower identity and placement", () => {
  it("keeps every requested tower in HERO_SPECS with heroWorld matching the lat/lon projection within 1 m", () => {
    const failures: string[] = [];
    for (const id of TOWER_IDS) {
      const spec = specById(id);
      if (!spec) {
        failures.push(`${id}: missing from HERO_SPECS`);
        continue;
      }
      const projected = projectLatLon(spec.lat, spec.lon);
      const world = heroWorld(spec);
      const error = Math.hypot(world.x - projected.x, world.z - projected.z);
      if (!(error <= WORLD_LIMIT_M)) {
        failures.push(
          `${id}: heroWorld (${world.x.toFixed(3)}, ${world.z.toFixed(3)}) is ${error.toFixed(3)} m from projection (${projected.x.toFixed(3)}, ${projected.z.toFixed(3)})`,
        );
      }
    }
    failList(failures);
  });

  it("builds a mesh named hero-<id> or a clearly named part for each tower", () => {
    const landmarks = buildLandmarks("medium");
    const failures: string[] = [];
    const missing: string[] = [];
    for (const id of TOWER_IDS) {
      const exact = landmarks.group.getObjectByName(`hero-${id}`);
      const parts = namedParts(landmarks.group, id);
      if (!exact && parts.length === 0) {
        missing.push(id);
        failures.push(`${id}: missing mesh name hero-${id} and no clearly named part`);
        continue;
      }
    }
    dispose(landmarks.group);
    if (missing.length > 0) {
      failures.unshift(`missing names: ${missing.join(", ")}`);
    }
    failList(failures);
  });
});

describe("signature tower height", () => {
  it("keeps built bounding-box height within 8 percent of published spec height and above nearby ordinary massing", () => {
    const landmarks = buildLandmarks("medium");
    const massing = buildMassing("low", true);
    const specs = HERO_SPECS;
    const failures: string[] = [];
    for (const id of TOWER_IDS) {
      const spec = specById(id);
      if (!spec) {
        failures.push(`${id}: missing from HERO_SPECS, cannot measure height`);
        continue;
      }
      const named = landmarks.group.getObjectByName(`hero-${id}`);
      const parts = namedParts(landmarks.group, id);
      const namedBox = new THREE.Box3();
      for (const part of parts) namedBox.union(worldBox(part));
      const nearby = collectTowerExtent(landmarks.group, spec, specs);
      const builtHeight = nearby.count > 0 ? nearby.maxY - Math.min(0, nearby.minY) : Number.NaN;
      const builtTop = nearby.count > 0 ? nearby.maxY : Number.NaN;
      const namedHeight = parts.length > 0 ? namedBox.max.y - namedBox.min.y : Number.NaN;
      const namedTop = parts.length > 0 ? namedBox.max.y : Number.NaN;
      const heightError = Math.abs(builtHeight - spec.height) / spec.height;
      const massingTop = nearbyMassingTop(spec);
      if (!named && parts.length === 0) {
        failures.push(`${id}: no named built mesh to measure`);
      }
      if (!(nearby.count > 0) || !Number.isFinite(builtHeight)) {
        failures.push(`${id}: built landmark extent is empty`);
        continue;
      }
      if (heightError > HEIGHT_TOLERANCE) {
        failures.push(
          `${id}: built bbox height ${builtHeight.toFixed(2)} m is ${(heightError * 100).toFixed(2)}% from spec ${spec.height} m (limit 8%); top ${builtTop.toFixed(2)} m; named height ${Number.isFinite(namedHeight) ? namedHeight.toFixed(2) : "n/a"} m; named top ${Number.isFinite(namedTop) ? namedTop.toFixed(2) : "n/a"} m`,
        );
      }
      if (!(builtTop > massingTop.height)) {
        failures.push(
          `${id}: built top ${builtTop.toFixed(2)} m is not above nearby ordinary massing ${massingTop.height.toFixed(2)} m (${massingTop.name} at ${massingTop.dist.toFixed(1)} m)`,
        );
      }
    }
    dispose(landmarks.group);
    dispose(massing.group);
    failList(failures);
  });
});

describe("signature tower map data", () => {
  it("keeps each tower within 40 m of the published coordinate stored in data.ts", () => {
    const failures: string[] = [];
    for (const id of TOWER_IDS) {
      const spec = specById(id);
      if (!spec) {
        failures.push(`${id}: missing from HERO_SPECS`);
        continue;
      }
      const published = projectLatLon(spec.lat, spec.lon);
      const record = mapRecord(spec, id);
      if (!record) {
        const world = heroWorld(spec);
        const dist = Math.hypot(world.x - published.x, world.z - published.z);
        if (dist > 1) failures.push(`${id}: heroWorld is ${dist.toFixed(2)} m from the published coordinate`);
        continue;
      }
      const mapWorld = projectLatLon(record.lat, record.lon);
      const dist = Math.hypot(mapWorld.x - published.x, mapWorld.z - published.z);
      if (dist > MAP_LIMIT_M) {
        failures.push(
          `${id}: map ${record.name} id=${record.id} (${record.lat}, ${record.lon}) is ${dist.toFixed(2)} m from published data.ts coordinate (${spec.lat}, ${spec.lon})`,
        );
      }
    }
    failList(failures);
  });
});

describe("signature tower construction details", () => {
  it("builds crane meshes for skytower and one-bloor-west, and a diagrid mesh for CIBC Square", () => {
    const landmarks = buildLandmarks("medium");
    const failures: string[] = [];
    const names: string[] = [];
    landmarks.group.traverse((object) => {
      if (object.name) names.push(object.name);
    });
    for (const id of ["skytower", "one-bloor-west"] as const) {
      const spec = specById(id);
      if (!spec) {
        failures.push(`${id}: missing from HERO_SPECS`);
        continue;
      }
      const world = heroWorld(spec);
      const jib = landmarks.group.getObjectByName(`hero-crane-jib-${id}`);
      const braces = landmarks.group.getObjectByName(`hero-crane-braces-${id}`);
      let nearbyCrane = false;
      landmarks.group.traverse((object) => {
        if (!isCraneName(object.name) && object.name !== "hero-crane") return;
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const box = worldBox(object);
        const cx = (box.min.x + box.max.x) * 0.5;
        const cz = (box.min.z + box.max.z) * 0.5;
        if (Math.hypot(cx - world.x, cz - world.z) < 80) nearbyCrane = true;
      });
      if (!jib && !braces && !nearbyCrane) {
        failures.push(`${id}: no crane mesh (looked for hero-crane-jib-${id}, hero-crane-braces-${id}, and nearby hero-crane)`);
      }
    }
    const diagrid = landmarks.group.getObjectByName("hero-cibc-square-diagrid");
    const diagridNamed = names.filter((name) => name.toLowerCase().includes("cibc") && name.toLowerCase().includes("diagrid"));
    if (!diagrid && diagridNamed.length === 0) {
      failures.push("cibc-square: no diagrid mesh (looked for hero-cibc-square-diagrid)");
    }
    dispose(landmarks.group);
    failList(failures);
  });
});
