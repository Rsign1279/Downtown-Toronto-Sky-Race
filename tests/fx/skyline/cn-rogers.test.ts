import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { projectLatLon } from "../../../src/world/cityData";
import { HERO_SPECS, heroWorld } from "../../../src/fx/skyline/data";
import { geometryHasNaN } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { applyViewpoint, viewpointById } from "../../../src/fx/skyline/viewpoints";

const CN_PUBLISHED = { lat: 43.642566, lon: -79.387057 };
const ROGERS_PUBLISHED = { lat: 43.6414, lon: -79.3894 };
const MAX_PLACEMENT_ERROR_M = 40;
const MIN_SEPARATION_M = 150;
const MAX_SEPARATION_M = 280;
const CN_TOP_M = 553.3;
const ROGERS_DOME_M = 86;
const HEIGHT_NEAR_M = 8;
const POD_MIN_M = 330;
const POD_MAX_M = 360;

const NAMED_PARTS = [
  "hero-cn-tower-leg-0",
  "hero-cn-tower-leg-1",
  "hero-cn-tower-leg-2",
  "hero-cn-tower-recess",
  "hero-cn-tower-shaft",
  "hero-cn-tower-pod",
  "hero-cn-tower-pod-glass",
  "hero-rogers-dome",
  "hero-rogers-seam-0",
  "hero-rogers-seam-1",
] as const;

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

function collectNear(root: THREE.Object3D, cx: number, cz: number, radius: number): LandmarkExtent {
  root.updateMatrixWorld(true);
  const vertex = new THREE.Vector3();
  let count = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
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
      count += 1;
      minY = Math.min(minY, vertex.y);
      maxY = Math.max(maxY, vertex.y);
      minX = Math.min(minX, vertex.x);
      maxX = Math.max(maxX, vertex.x);
      minZ = Math.min(minZ, vertex.z);
      maxZ = Math.max(maxZ, vertex.z);
      sumX += vertex.x;
      sumZ += vertex.z;
    }
  });
  return {
    count,
    minY,
    maxY,
    minX,
    maxX,
    minZ,
    maxZ,
    centroidX: count > 0 ? sumX / count : Number.NaN,
    centroidZ: count > 0 ? sumZ / count : Number.NaN,
  };
}

function meshOrigin(object: THREE.Object3D): THREE.Vector3 {
  const point = new THREE.Vector3();
  object.updateWorldMatrix(true, false);
  object.getWorldPosition(point);
  return point;
}

function projectLandmark(camera: THREE.PerspectiveCamera, x: number, y: number, z: number): THREE.Vector3 {
  camera.updateMatrixWorld();
  return new THREE.Vector3(x, y, z).project(camera);
}

describe("CN Tower and Rogers Centre placement", () => {
  it("places both landmarks within 40 m of the published coordinates", () => {
    const landmarks = buildLandmarks("medium");
    const cnPublished = projectLatLon(CN_PUBLISHED.lat, CN_PUBLISHED.lon);
    const rogersPublished = projectLatLon(ROGERS_PUBLISHED.lat, ROGERS_PUBLISHED.lon);
    const cnSpec = specById("cn-tower");
    const rogersSpec = specById("rogers-centre");
    const cnWorld = heroWorld(cnSpec);
    const rogersWorld = heroWorld(rogersSpec);
    const shaft = meshOrigin(requireNamed(landmarks.group, "hero-cn-tower-shaft"));
    const dome = meshOrigin(requireNamed(landmarks.group, "hero-rogers-dome"));
    const cnMeshError = Math.hypot(shaft.x - cnPublished.x, shaft.z - cnPublished.z);
    const rogersMeshError = Math.hypot(dome.x - rogersPublished.x, dome.z - rogersPublished.z);
    const cnSpecError = Math.hypot(cnWorld.x - cnPublished.x, cnWorld.z - cnPublished.z);
    const rogersSpecError = Math.hypot(rogersWorld.x - rogersPublished.x, rogersWorld.z - rogersPublished.z);

    expect(cnSpec.lat, `CN Tower spec lat ${cnSpec.lat}`).toBeCloseTo(CN_PUBLISHED.lat, 5);
    expect(cnSpec.lon, `CN Tower spec lon ${cnSpec.lon}`).toBeCloseTo(CN_PUBLISHED.lon, 5);
    expect(rogersSpec.lat, `Rogers spec lat ${rogersSpec.lat}`).toBeCloseTo(ROGERS_PUBLISHED.lat, 4);
    expect(rogersSpec.lon, `Rogers spec lon ${rogersSpec.lon}`).toBeCloseTo(ROGERS_PUBLISHED.lon, 4);
    expect(cnSpecError, `CN Tower spec is ${cnSpecError.toFixed(2)} m from published`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(rogersSpecError, `Rogers spec is ${rogersSpecError.toFixed(2)} m from published`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(cnMeshError, `CN Tower mesh is ${cnMeshError.toFixed(2)} m from published (${shaft.x.toFixed(2)}, ${shaft.z.toFixed(2)}) vs (${cnPublished.x.toFixed(2)}, ${cnPublished.z.toFixed(2)})`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    expect(rogersMeshError, `Rogers mesh is ${rogersMeshError.toFixed(2)} m from published (${dome.x.toFixed(2)}, ${dome.z.toFixed(2)}) vs (${rogersPublished.x.toFixed(2)}, ${rogersPublished.z.toFixed(2)})`).toBeLessThanOrEqual(MAX_PLACEMENT_ERROR_M);
    dispose(landmarks.group);
  });

  it("keeps Rogers Centre west of the CN Tower with 150 to 280 m separation", () => {
    const landmarks = buildLandmarks("medium");
    const shaft = meshOrigin(requireNamed(landmarks.group, "hero-cn-tower-shaft"));
    const dome = meshOrigin(requireNamed(landmarks.group, "hero-rogers-dome"));
    const separation = Math.hypot(shaft.x - dome.x, shaft.z - dome.z);
    expect(dome.x, `Rogers x ${dome.x.toFixed(2)} is not west of CN Tower x ${shaft.x.toFixed(2)}`).toBeLessThan(shaft.x);
    expect(separation, `separation ${separation.toFixed(2)} m`).toBeGreaterThanOrEqual(MIN_SEPARATION_M);
    expect(separation, `separation ${separation.toFixed(2)} m`).toBeLessThanOrEqual(MAX_SEPARATION_M);
    dispose(landmarks.group);
  });
});

describe("CN Tower and Rogers Centre proportions", () => {
  it("builds CN Tower near 553.3 m and Rogers dome near 86 m", () => {
    const landmarks = buildLandmarks("high");
    expect(geometryHasNaN(landmarks.group), "landmark geometry contains NaN").toBe(false);
    const cnPublished = projectLatLon(CN_PUBLISHED.lat, CN_PUBLISHED.lon);
    const rogersPublished = projectLatLon(ROGERS_PUBLISHED.lat, ROGERS_PUBLISHED.lon);
    const cn = collectNear(landmarks.group, cnPublished.x, cnPublished.z, 95);
    const rogers = collectNear(landmarks.group, rogersPublished.x, rogersPublished.z, 120);
    const dome = worldBox(requireNamed(landmarks.group, "hero-rogers-dome"));
    const cnTopError = Math.abs(cn.maxY - CN_TOP_M);
    const rogersDomeError = Math.abs(dome.max.y - ROGERS_DOME_M);
    const rogersRoofError = Math.abs(rogers.maxY - ROGERS_DOME_M);

    expect(cn.count, `CN Tower nearby vertex count ${cn.count}`).toBeGreaterThan(200);
    expect(rogers.count, `Rogers nearby vertex count ${rogers.count}`).toBeGreaterThan(200);
    expect(cnTopError, `CN Tower top ${cn.maxY.toFixed(3)} m, expected near ${CN_TOP_M}`).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(rogersDomeError, `Rogers dome part top ${dome.max.y.toFixed(3)} m, expected near ${ROGERS_DOME_M}`).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(rogersRoofError, `Rogers roof top ${rogers.maxY.toFixed(3)} m, expected near ${ROGERS_DOME_M}`).toBeLessThanOrEqual(HEIGHT_NEAR_M);
    expect(cn.maxY, `CN Tower top ${cn.maxY.toFixed(2)} m is not much taller than Rogers ${rogers.maxY.toFixed(2)} m`).toBeGreaterThan(rogers.maxY * 4);
    expect(cn.maxY, `CN Tower top ${cn.maxY.toFixed(2)} m`).toBeGreaterThan(500);
    expect(rogers.maxY, `Rogers top ${rogers.maxY.toFixed(2)} m`).toBeLessThan(120);
    dispose(landmarks.group);
  });

  it("keeps the main pod around 330 to 360 m and the mast slender", () => {
    const landmarks = buildLandmarks("medium");
    const pod = worldBox(requireNamed(landmarks.group, "hero-cn-tower-pod"));
    const glass = worldBox(requireNamed(landmarks.group, "hero-cn-tower-pod-glass"));
    const podCenter = (pod.min.y + pod.max.y) * 0.5;
    const glassCenter = (glass.min.y + glass.max.y) * 0.5;
    expect(podCenter, `pod center ${podCenter.toFixed(2)} m`).toBeGreaterThanOrEqual(POD_MIN_M);
    expect(podCenter, `pod center ${podCenter.toFixed(2)} m`).toBeLessThanOrEqual(POD_MAX_M);
    expect(glassCenter, `pod glass center ${glassCenter.toFixed(2)} m`).toBeGreaterThanOrEqual(POD_MIN_M);
    expect(glassCenter, `pod glass center ${glassCenter.toFixed(2)} m`).toBeLessThanOrEqual(POD_MAX_M);
    expect(pod.min.y, `pod base ${pod.min.y.toFixed(2)} m`).toBeGreaterThanOrEqual(POD_MIN_M - 8);
    expect(pod.max.y, `pod top ${pod.max.y.toFixed(2)} m`).toBeLessThanOrEqual(POD_MAX_M + 8);

    const mastObject = landmarks.group.getObjectByName("hero-cn-tower-mast");
    const cnPublished = projectLatLon(CN_PUBLISHED.lat, CN_PUBLISHED.lon);
    let mastHeight = 0;
    let mastWidth = 0;
    if (mastObject) {
      const mast = worldBox(mastObject);
      mastHeight = mast.max.y - mast.min.y;
      mastWidth = Math.max(mast.max.x - mast.min.x, mast.max.z - mast.min.z);
    } else {
      const upper = collectNear(landmarks.group, cnPublished.x, cnPublished.z, 12);
      mastHeight = Math.max(0, upper.maxY - 450);
      mastWidth = Math.max(upper.maxX - upper.minX, upper.maxZ - upper.minZ);
    }
    const slenderness = mastWidth > 0 ? mastHeight / mastWidth : 0;
    expect(mastHeight, `mast height ${mastHeight.toFixed(2)} m`).toBeGreaterThan(40);
    expect(mastWidth, `mast width ${mastWidth.toFixed(2)} m`).toBeLessThan(12);
    expect(slenderness, `mast slenderness ${slenderness.toFixed(2)} (height ${mastHeight.toFixed(2)} / width ${mastWidth.toFixed(2)})`).toBeGreaterThanOrEqual(8);
    dispose(landmarks.group);
  });

  it("builds a Rogers dome that is wider than it is tall", () => {
    const landmarks = buildLandmarks("medium");
    const roofParts: THREE.Object3D[] = [];
    landmarks.group.traverse((object) => {
      if (
        object.name === "hero-rogers-dome" ||
        object.name.startsWith("hero-rogers-panel-") ||
        object.name.startsWith("hero-rogers-seam-") ||
        object.name === "hero-rogers-crown" ||
        object.name === "hero-rogers-bowl" ||
        object.name === "hero-rogers-rim"
      ) {
        roofParts.push(object);
      }
    });
    expect(roofParts.length, `Rogers roof part count ${roofParts.length}`).toBeGreaterThan(0);
    const box = new THREE.Box3();
    for (const part of roofParts) box.union(worldBox(part));
    const width = box.max.x - box.min.x;
    const depth = box.max.z - box.min.z;
    const height = box.max.y - box.min.y;
    const span = Math.max(width, depth);
    expect(span, `Rogers dome span ${span.toFixed(2)} m vs height ${height.toFixed(2)} m`).toBeGreaterThan(height);
    expect(width, `Rogers dome width ${width.toFixed(2)} m`).toBeGreaterThan(80);
    expect(depth, `Rogers dome depth ${depth.toFixed(2)} m`).toBeGreaterThan(70);
    dispose(landmarks.group);
  });
});

describe("CN Tower and Rogers Centre named parts", () => {
  it("exposes three legs, recess, shaft, pod, pod glass, Rogers dome, and seams 0 and 1", () => {
    const landmarks = buildLandmarks("low");
    for (const name of NAMED_PARTS) {
      const part = requireNamed(landmarks.group, name);
      const mesh = part as THREE.Mesh;
      expect(mesh.isMesh || part.children.length > 0, `${name} is not a mesh`).toBe(true);
      const box = worldBox(part);
      expect(Number.isFinite(box.min.x) && Number.isFinite(box.max.y), `${name} has a non-finite bound`).toBe(true);
      expect(box.max.y, `${name} max y ${box.max.y}`).toBeGreaterThan(box.min.y);
    }
    dispose(landmarks.group);
  });
});

describe("CN Tower and Rogers Centre viewpoint orientation", () => {
  it("projects Rogers Centre left of the CN Tower from the cn-rogers viewpoint", () => {
    const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 12000);
    const viewpoint = viewpointById("cn-rogers");
    applyViewpoint(camera, viewpoint);
    const landmarks = buildLandmarks("medium");
    const shaft = meshOrigin(requireNamed(landmarks.group, "hero-cn-tower-shaft"));
    const dome = meshOrigin(requireNamed(landmarks.group, "hero-rogers-dome"));
    const cnNdc = projectLandmark(camera, shaft.x, 200, shaft.z);
    const rogersNdc = projectLandmark(camera, dome.x, 40, dome.z);
    expect(
      rogersNdc.x,
      `cn-rogers NDC Rogers ${rogersNdc.x.toFixed(4)} vs CN ${cnNdc.x.toFixed(4)}; Rogers should be left`,
    ).toBeLessThan(cnNdc.x);
    dispose(landmarks.group);
  });

  it("projects Rogers Centre right of the CN Tower from a south-looking aerial", () => {
    const landmarks = buildLandmarks("medium");
    const shaft = meshOrigin(requireNamed(landmarks.group, "hero-cn-tower-shaft"));
    const dome = meshOrigin(requireNamed(landmarks.group, "hero-rogers-dome"));
    for (const id of ["high-aerial-wide", "aerial-core-lake"] as const) {
      const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 12000);
      const viewpoint = viewpointById(id);
      expect(viewpoint.target[2], `${id} is not south-looking`).toBeLessThan(viewpoint.position[2]);
      applyViewpoint(camera, viewpoint);
      const cnNdc = projectLandmark(camera, shaft.x, 200, shaft.z);
      const rogersNdc = projectLandmark(camera, dome.x, 40, dome.z);
      expect(
        rogersNdc.x,
        `${id} NDC Rogers ${rogersNdc.x.toFixed(4)} vs CN ${cnNdc.x.toFixed(4)}; Rogers should be right`,
      ).toBeGreaterThan(cnNdc.x);
    }
    dispose(landmarks.group);
  });
});
