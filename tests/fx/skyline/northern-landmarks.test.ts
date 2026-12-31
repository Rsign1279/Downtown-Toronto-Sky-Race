import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { projectLatLon } from "../../../src/world/cityData";
import { viewpointClearance, viewpointLookBlocked } from "../../../src/fx/skyline/clearance";
import { HERO_SPECS, heroWorld } from "../../../src/fx/skyline/data";
import { geometryHasNaN } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { applyViewpoint, viewpointById } from "../../../src/fx/skyline/viewpoints";

const QUEENS_PARK_PUBLISHED = { lat: 43.662632, lon: -79.391693 };
const ROM_PUBLISHED = { lat: 43.667718, lon: -79.394724 };
const MAX_PLACEMENT_ERROR_M = 40;
const LEGISLATURE_TOP_M = 56;
const ROM_CRYSTAL_TOP_M = 36;
const HEIGHT_NEAR_M = 8;
const LEGISLATURE_MIN_WIDTH_M = 70;
const VIEW_PAD_M = 10;
const LOOK_PROBE_M = 48;

interface LandmarkExtent {
  count: number;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centroidX: number;
  centroidZ: number;
}

function specById(id: string) {
  const spec = HERO_SPECS.find((item) => item.id === id);
  expect(spec, `missing hero spec ${id}`).toBeTruthy();
  return spec!;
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

function requireNamed(group: THREE.Object3D, name: string): THREE.Object3D {
  const found = group.getObjectByName(name);
  expect(found, `missing named part ${name}`).toBeTruthy();
  return found!;
}

function worldBox(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
}

function meshOrigin(object: THREE.Object3D): THREE.Vector3 {
  const point = new THREE.Vector3();
  object.updateWorldMatrix(true, false);
  object.getWorldPosition(point);
  return point;
}

function collectNear(
  root: THREE.Object3D,
  cx: number,
  cz: number,
  radius: number,
  minY = -Infinity,
  maxY = Infinity,
): LandmarkExtent {
  root.updateMatrixWorld(true);
  const vertex = new THREE.Vector3();
  let count = 0;
  let y0 = Infinity;
  let y1 = -Infinity;
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let sumX = 0;
  let sumZ = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const position = mesh.geometry.getAttribute("position");
    if (!position) return;
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      if (Math.hypot(vertex.x - cx, vertex.z - cz) > radius) continue;
      if (vertex.y < minY || vertex.y > maxY) continue;
      count += 1;
      y0 = Math.min(y0, vertex.y);
      y1 = Math.max(y1, vertex.y);
      x0 = Math.min(x0, vertex.x);
      x1 = Math.max(x1, vertex.x);
      z0 = Math.min(z0, vertex.z);
      z1 = Math.max(z1, vertex.z);
      sumX += vertex.x;
      sumZ += vertex.z;
    }
  });
  return {
    count,
    minY: y0,
    maxY: y1,
    minX: x0,
    maxX: x1,
    minZ: z0,
    maxZ: z1,
    centroidX: count > 0 ? sumX / count : Number.NaN,
    centroidZ: count > 0 ? sumZ / count : Number.NaN,
  };
}

function crystalParts(root: THREE.Object3D): THREE.Object3D[] {
  const parts: THREE.Object3D[] = [];
  root.traverse((object) => {
    if (object.name === "hero-rom-crystal" || object.name.startsWith("hero-rom-shard-")) {
      parts.push(object);
    }
  });
  return parts;
}

function crystalAssemblyBox(root: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  for (const part of crystalParts(root)) box.union(worldBox(part));
  return box;
}

function lawnMeshes(root: THREE.Object3D, cx: number, cz: number): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const named = /lawn|grass|queens-park-lawn/i.test(mesh.name);
    const tagged = mesh.userData.surface === "grass";
    const circle = mesh.geometry?.type === "CircleGeometry";
    if (!named && !tagged && !circle) return;
    const origin = meshOrigin(mesh);
    if (Math.hypot(origin.x - cx, origin.z - cz) > 220) return;
    found.push(mesh);
  });
  return found;
}

function projectLandmark(camera: THREE.PerspectiveCamera, x: number, y: number, z: number): THREE.Vector3 {
  camera.updateMatrixWorld();
  return new THREE.Vector3(x, y, z).project(camera);
}

function inCameraFrame(ndc: THREE.Vector3): boolean {
  return Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z >= -1 && ndc.z <= 1;
}

describe("Queen's Park and ROM placement", () => {
  it("places the legislature and ROM within 40 m of the published coordinates", () => {
    const landmarks = buildLandmarks("medium");
    const queensPublished = projectLatLon(QUEENS_PARK_PUBLISHED.lat, QUEENS_PARK_PUBLISHED.lon);
    const romPublished = projectLatLon(ROM_PUBLISHED.lat, ROM_PUBLISHED.lon);
    const queensSpec = specById("queens-park");
    const romSpec = specById("rom");
    const queensWorld = heroWorld(queensSpec);
    const romWorld = heroWorld(romSpec);
    const legislature = meshOrigin(requireNamed(landmarks.group, "hero-queens-park"));
    const rom = meshOrigin(requireNamed(landmarks.group, "hero-rom"));
    const crystal = meshOrigin(requireNamed(landmarks.group, "hero-rom-crystal"));
    const queensNear = collectNear(landmarks.group, queensPublished.x, queensPublished.z, 160, 2, 80);
    const romNear = collectNear(landmarks.group, romPublished.x, romPublished.z, 90);

    const queensSpecError = Math.hypot(queensWorld.x - queensPublished.x, queensWorld.z - queensPublished.z);
    const romSpecError = Math.hypot(romWorld.x - romPublished.x, romWorld.z - romPublished.z);
    const legislatureError = Math.hypot(legislature.x - queensPublished.x, legislature.z - queensPublished.z);
    const romMeshError = Math.hypot(rom.x - romPublished.x, rom.z - romPublished.z);
    const crystalError = Math.hypot(crystal.x - romPublished.x, crystal.z - romPublished.z);
    const queensCentroidError = Math.hypot(queensNear.centroidX - queensPublished.x, queensNear.centroidZ - queensPublished.z);
    const romCentroidError = Math.hypot(romNear.centroidX - romPublished.x, romNear.centroidZ - romPublished.z);

    expect(queensSpec.lat, `legislature spec lat ${queensSpec.lat}`).toBeCloseTo(QUEENS_PARK_PUBLISHED.lat, 5);
    expect(queensSpec.lon, `legislature spec lon ${queensSpec.lon}`).toBeCloseTo(QUEENS_PARK_PUBLISHED.lon, 5);
    expect(romSpec.lat, `ROM spec lat ${romSpec.lat}`).toBeCloseTo(ROM_PUBLISHED.lat, 5);
    expect(romSpec.lon, `ROM spec lon ${romSpec.lon}`).toBeCloseTo(ROM_PUBLISHED.lon, 5);
    expect(queensSpecError, `legislature spec is ${queensSpecError.toFixed(2)} m from published`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(romSpecError, `ROM spec is ${romSpecError.toFixed(2)} m from published`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(
      legislatureError,
      `hero-queens-park is ${legislatureError.toFixed(2)} m from published (${legislature.x.toFixed(2)}, ${legislature.z.toFixed(2)}) vs (${queensPublished.x.toFixed(2)}, ${queensPublished.z.toFixed(2)})`,
    ).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(
      romMeshError,
      `hero-rom is ${romMeshError.toFixed(2)} m from published (${rom.x.toFixed(2)}, ${rom.z.toFixed(2)}) vs (${romPublished.x.toFixed(2)}, ${romPublished.z.toFixed(2)})`,
    ).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(
      crystalError,
      `hero-rom-crystal is ${crystalError.toFixed(2)} m from published (${crystal.x.toFixed(2)}, ${crystal.z.toFixed(2)}) vs (${romPublished.x.toFixed(2)}, ${romPublished.z.toFixed(2)})`,
    ).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(
      queensCentroidError,
      `legislature nearby centroid is ${queensCentroidError.toFixed(2)} m from published`,
    ).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(
      romCentroidError,
      `ROM nearby centroid is ${romCentroidError.toFixed(2)} m from published`,
    ).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    dispose(landmarks.group);
  });
});

describe("Queen's Park and ROM built meshes", () => {
  it("builds hero-queens-park, hero-rom, and hero-rom-crystal", () => {
    const landmarks = buildLandmarks("low");
    expect(geometryHasNaN(landmarks.group), "landmark geometry contains NaN").toBe(false);
    for (const name of ["hero-queens-park", "hero-rom", "hero-rom-crystal"] as const) {
      const part = requireNamed(landmarks.group, name);
      const mesh = part as THREE.Mesh;
      expect(mesh.isMesh || part.children.length > 0, `${name} is not a mesh`).toBe(true);
      const box = worldBox(part);
      expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), `${name} has a non-finite bound`).toBe(true);
      expect(box.max.y, `${name} max y ${box.max.y}`).toBeGreaterThan(box.min.y);
    }
    dispose(landmarks.group);
  });

  it("builds the legislature top near 56 m and the ROM crystal top near 36 m", () => {
    const landmarks = buildLandmarks("high");
    const queensPublished = projectLatLon(QUEENS_PARK_PUBLISHED.lat, QUEENS_PARK_PUBLISHED.lon);
    const romPublished = projectLatLon(ROM_PUBLISHED.lat, ROM_PUBLISHED.lon);
    const legislature = collectNear(landmarks.group, queensPublished.x, queensPublished.z, 160, 2, 80);
    const namedCrystal = worldBox(requireNamed(landmarks.group, "hero-rom-crystal"));
    const assembly = crystalAssemblyBox(landmarks.group);
    const nearby = collectNear(landmarks.group, romPublished.x, romPublished.z, 90);
    const legislatureError = Math.abs(legislature.maxY - LEGISLATURE_TOP_M);
    const namedCrystalError = Math.abs(namedCrystal.max.y - ROM_CRYSTAL_TOP_M);
    const assemblyError = Math.abs(assembly.max.y - ROM_CRYSTAL_TOP_M);
    const nearbyError = Math.abs(nearby.maxY - ROM_CRYSTAL_TOP_M);

    expect(legislature.count, `legislature nearby vertex count ${legislature.count}`).toBeGreaterThan(80);
    expect(
      legislatureError,
      `legislature top ${legislature.maxY.toFixed(3)} m, expected near ${LEGISLATURE_TOP_M}`,
    ).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(
      namedCrystalError,
      `hero-rom-crystal top ${namedCrystal.max.y.toFixed(3)} m, expected near ${ROM_CRYSTAL_TOP_M}`,
    ).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(
      assemblyError,
      `ROM crystal assembly top ${assembly.max.y.toFixed(3)} m, expected near ${ROM_CRYSTAL_TOP_M}`,
    ).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(
      nearbyError,
      `ROM nearby top ${nearby.maxY.toFixed(3)} m, expected near ${ROM_CRYSTAL_TOP_M}`,
    ).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(landmarks.heights["queens-park"], `reported legislature height ${landmarks.heights["queens-park"]}`).toBeGreaterThan(0);
    expect(landmarks.heights.rom, `reported ROM height ${landmarks.heights.rom}`).toBeGreaterThan(0);
    dispose(landmarks.group);
  });
});

describe("Queen's Park and ROM viewpoints", () => {
  it("keeps queens-park and rom-crystal in open space with the landmark inside the camera frame", () => {
    const landmarks = buildLandmarks("medium");
    const queensPublished = projectLatLon(QUEENS_PARK_PUBLISHED.lat, QUEENS_PARK_PUBLISHED.lon);
    const romPublished = projectLatLon(ROM_PUBLISHED.lat, ROM_PUBLISHED.lon);
    const legislature = meshOrigin(requireNamed(landmarks.group, "hero-queens-park"));
    const crystal = meshOrigin(requireNamed(landmarks.group, "hero-rom-crystal"));
    const crystalTop = crystalAssemblyBox(landmarks.group).max.y;

    for (const id of ["queens-park", "rom-crystal"] as const) {
      const viewpoint = viewpointById(id);
      const blocked = viewpointClearance(viewpoint, VIEW_PAD_M);
      const look = viewpointLookBlocked(viewpoint, LOOK_PROBE_M);
      expect(blocked, `${id} camera is not in open space: ${JSON.stringify(blocked)}`).toBeNull();
      expect(look, `${id} look probe is blocked: ${JSON.stringify(look)}`).toBeNull();

      const camera = new THREE.PerspectiveCamera(viewpoint.fov, 16 / 9, 0.1, 12000);
      applyViewpoint(camera, viewpoint);
      const target = id === "queens-park" ? legislature : crystal;
      const published = id === "queens-park" ? queensPublished : romPublished;
      const sampleY = id === "queens-park" ? 28 : Math.min(22, Math.max(8, crystalTop * 0.6));
      const meshNdc = projectLandmark(camera, target.x, sampleY, target.z);
      const publishedNdc = projectLandmark(camera, published.x, sampleY, published.z);
      expect(
        inCameraFrame(meshNdc),
        `${id} mesh NDC (${meshNdc.x.toFixed(4)}, ${meshNdc.y.toFixed(4)}, ${meshNdc.z.toFixed(4)}) is outside the camera frame`,
      ).toBe(true);
      expect(
        inCameraFrame(publishedNdc),
        `${id} published NDC (${publishedNdc.x.toFixed(4)}, ${publishedNdc.y.toFixed(4)}, ${publishedNdc.z.toFixed(4)}) is outside the camera frame`,
      ).toBe(true);
    }
    dispose(landmarks.group);
  });
});

describe("Queen's Park and ROM recognizability proxies", () => {
  it("keeps the legislature group wider than 70 m, a multi-shard or non-box crystal, and a lawn", () => {
    const landmarks = buildLandmarks("medium");
    const queensPublished = projectLatLon(QUEENS_PARK_PUBLISHED.lat, QUEENS_PARK_PUBLISHED.lon);
    const building = collectNear(landmarks.group, queensPublished.x, queensPublished.z, 160, 2, 80);
    const width = building.maxX - building.minX;
    const depth = building.maxZ - building.minZ;
    const span = Math.max(width, depth);
    expect(
      span,
      `legislature group span ${span.toFixed(2)} m (width ${width.toFixed(2)}, depth ${depth.toFixed(2)})`,
    ).toBeGreaterThan(LEGISLATURE_MIN_WIDTH_M);

    const parts = crystalParts(landmarks.group);
    const nonBox = parts.filter((part) => {
      const mesh = part as THREE.Mesh;
      return mesh.isMesh && mesh.geometry && mesh.geometry.type !== "BoxGeometry";
    });
    expect(parts.length, `ROM crystal part count ${parts.length}`).toBeGreaterThan(0);
    expect(
      parts.length > 1 || nonBox.length > 0,
      `ROM crystal has ${parts.length} shard(s) and ${nonBox.length} non-box mesh(es); types ${parts.map((part) => `${part.name}:${(part as THREE.Mesh).geometry?.type ?? "none"}`).join(", ")}`,
    ).toBe(true);

    const lawns = lawnMeshes(landmarks.group, queensPublished.x, queensPublished.z);
    const lawnExtent = collectNear(landmarks.group, queensPublished.x, queensPublished.z, 200, -1, 1.2);
    const lawnSpan = Math.max(lawnExtent.maxX - lawnExtent.minX, lawnExtent.maxZ - lawnExtent.minZ);
    expect(
      lawns.length > 0 || (lawnExtent.count > 40 && lawnSpan > 40),
      `lawn missing: named/tagged/circle meshes ${lawns.length}, low vertices ${lawnExtent.count}, low span ${Number.isFinite(lawnSpan) ? lawnSpan.toFixed(2) : "n/a"} m`,
    ).toBe(true);
    dispose(landmarks.group);
  });
});
