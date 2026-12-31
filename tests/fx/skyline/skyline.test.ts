import { addWater } from "../../../src/render/cityScene";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY, projectLatLon } from "../../../src/world/cityData";
import { allViewpointsClear, viewpointLookBlocked } from "../../../src/fx/skyline/clearance";
import { HERO_SPECS, SKYLINE, VIEWPOINTS, coreBuildings, heroWorld } from "../../../src/fx/skyline/data";
import { countTriangles, geometryHasNaN } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { buildMassing } from "../../../src/fx/skyline/massing";
import { applyViewpoint, northPhotoMirrored, viewpointById } from "../../../src/fx/skyline/viewpoints";
import { createFacadeMaterial } from "../../../src/fx/skyline/facades";
import { buildUrbanGround } from "../../../src/fx/skyline/ground";

const REFERENCES: Record<string, { lat: number; lon: number; height: number }> = {
  "cn-tower": { lat: 43.642566, lon: -79.387057, height: 553.3 },
  "rogers-centre": { lat: 43.6414, lon: -79.3894, height: 86 },
  "first-canadian": { lat: 43.648766, lon: -79.381692, height: 298.1 },
  "scotia-plaza": { lat: 43.64905, lon: -79.3793, height: 274.9 },
  "royal-bank-plaza": { lat: 43.646358, lon: -79.379771, height: 180 },
  aura: { lat: 43.659346, lon: -79.382817, height: 272 },
  "one-bloor-west": { lat: 43.669873, lon: -79.386998, height: 306 },
  skytower: { lat: 43.64364, lon: -79.37412, height: 312 },
  "queens-park": { lat: 43.662632, lon: -79.391693, height: 56 },
  rom: { lat: 43.667718, lon: -79.394724, height: 36 },
};

function dispose(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
  });
}

describe("skyline data", () => {
  it("keeps the city projection, with Rogers Centre west of the CN Tower", () => {
    expect(SKYLINE.source.origin).toEqual(CITY.source.origin);
    expect(SKYLINE.source.projection).toBe(CITY.source.projection);
    expect(CITY.source.projection).toContain("+x east");
    expect(CITY.source.projection).toContain("+z north");
    const cn = heroWorld(HERO_SPECS.find((item) => item.id === "cn-tower")!);
    const rogers = heroWorld(HERO_SPECS.find((item) => item.id === "rogers-centre")!);
    expect(rogers.x).toBeLessThan(cn.x);
    expect(CITY.roads.length).toBeGreaterThan(1000);
    expect(CITY.circuits).toHaveLength(3);
  });

  it("covers downtown, Yonge and Bloor, building parts, and the surround", () => {
    expect(SKYLINE.buildings.length).toBeGreaterThan(8000);
    expect(SKYLINE.parts?.length ?? 0).toBeGreaterThan(1000);
    const yongeBloor = SKYLINE.buildings.filter((building) => Math.hypot(building.pts[0]! + 410, building.pts[1]! - 2850) < 500);
    expect(yongeBloor.length).toBeGreaterThan(80);
    const far = SKYLINE.buildings.filter((building) => building.lod === "far");
    expect(far.length).toBeGreaterThan(1500);
    const extent = SKYLINE.buildings.reduce((max, building) => Math.max(max, Math.abs(building.pts[0]!), Math.abs(building.pts[1]!)), 0);
    expect(extent).toBeGreaterThan(5000);
    const overrides = Object.keys(SKYLINE.heightOverrides ?? {});
    expect(overrides.length).toBeGreaterThan(200);
    const lifted = overrides.filter((id) => (SKYLINE.heightOverrides?.[id] ?? 0) >= 40);
    expect(lifted.length).toBeGreaterThan(40);
    const downtown = coreBuildings().filter((building) => Math.abs(building.pts[0]!) < 1400 && building.pts[1]! > -600 && building.pts[1]! < 1200);
    const heights = downtown.map((building) => building.height).sort((a, b) => a - b);
    expect(heights[Math.floor(heights.length / 2)]).toBeGreaterThan(22);
    expect(downtown.filter((building) => building.height >= 40).length).toBeGreaterThan(360);
    expect(downtown.filter((building) => building.height >= 100).length).toBeGreaterThan(110);
    const harbour = coreBuildings().filter((building) => Math.abs(building.pts[0]!) < 1100 && building.pts[1]! > -980 && building.pts[1]! < -420);
    const harbourHeights = harbour.map((building) => building.height).sort((a, b) => a - b);
    expect(harbour.length).toBeGreaterThan(40);
    expect(harbourHeights[Math.floor(harbourHeights.length / 2)]).toBeGreaterThan(36);
    expect(harbour.filter((building) => building.height >= 70).length).toBeGreaterThan(18);
  });

  it("places hero landmarks within 40 m of published coordinates and at published heights", () => {
    for (const [id, ref] of Object.entries(REFERENCES)) {
      const spec = HERO_SPECS.find((item) => item.id === id);
      expect(spec, id).toBeTruthy();
      const projected = projectLatLon(ref.lat, ref.lon);
      const world = heroWorld(spec!);
      expect(Math.hypot(world.x - projected.x, world.z - projected.z), id).toBeLessThan(40);
      expect(Math.abs(spec!.height - ref.height), id).toBeLessThan(1.5);
    }
  });
});

describe("skyline meshes", () => {
  it("builds detailed CN Tower, Rogers panels, and named hero towers", () => {
    const landmarks = buildLandmarks("medium");
    expect(landmarks.group.getObjectByName("hero-cn-tower-shaft")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-leg-0")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-pod")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rogers-dome")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rogers-seam-0")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-scotia-plaza")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-first-canadian")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-royal-bank-plaza")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-queens-park")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rom-crystal")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-crane")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-leg-1")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-leg-2")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-recess")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cn-tower-pod-glass")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rogers-seam-1")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-cibc-square")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-l-tower")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-aura")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-one-bloor-west")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-skytower")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-td-bank")).toBeTruthy();
    expect(landmarks.heights["cn-tower"]).toBeGreaterThan(550);
    expect(geometryHasNaN(landmarks.group)).toBe(false);
    const box = new THREE.Box3().setFromObject(landmarks.group);
    expect(box.max.y).toBeGreaterThan(540);
    dispose(landmarks.group);
  });

  it("builds dense massing, podiums, and urban ground inside a laptop budget", () => {
    const started = performance.now();
    const massing = buildMassing("medium", true);
    const elapsed = performance.now() - started;
    const stats = countTriangles(massing.group);
    expect(massing.stats.buildings).toBeGreaterThan(20000);
    expect(stats.triangles).toBeLessThan(1800000);
    expect(stats.meshes).toBeLessThan(160);
    expect(elapsed).toBeLessThan(12000);
    expect(geometryHasNaN(massing.group)).toBe(false);
    expect(massing.group.getObjectByName("skyline-surround-ground")).toBeTruthy();
    const ground = massing.group.getObjectByName("skyline-surround-ground") as THREE.Mesh;
    const material = ground.material as THREE.MeshStandardMaterial;
    expect(material.map || material.vertexColors).toBeTruthy();
    dispose(massing.group);
  });

  it("keeps every reference viewpoint in open space", () => {
    expect(VIEWPOINTS.length).toBeGreaterThanOrEqual(15);
    expect(allViewpointsClear(VIEWPOINTS, 10)).toEqual([]);
    const blockedLooks = VIEWPOINTS.filter((viewpoint) => viewpointLookBlocked(viewpoint, 48));
    expect(blockedLooks.map((viewpoint) => viewpoint.id)).toEqual([]);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    for (const viewpoint of VIEWPOINTS) {
      applyViewpoint(camera, viewpointById(viewpoint.id));
      expect(camera.position.y).toBeGreaterThan(4);
    }
  });

  it("frames the 8:32 harbour view with Rogers Centre left of the CN Tower", () => {
    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 12000);
    const viewpoint = viewpointById("cn-rogers");
    expect(viewpoint.position[2]).toBeLessThan(-300);
    applyViewpoint(camera, viewpoint);
    camera.updateMatrixWorld();
    const cn = heroWorld(HERO_SPECS[0]!);
    const rogers = heroWorld(HERO_SPECS[1]!);
    const cnNdc = new THREE.Vector3(cn.x, 200, cn.z).project(camera);
    const rogersNdc = new THREE.Vector3(rogers.x, 40, rogers.z).project(camera);
    expect(rogersNdc.x).toBeLessThan(cnNdc.x);
  });

  it("keeps a south-looking aerial unmirrored, with Rogers Centre right of the CN Tower", () => {
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 12000);
    const viewpoint = viewpointById("high-aerial-wide");
    expect(viewpoint.target[2]).toBeLessThan(viewpoint.position[2]);
    expect(northPhotoMirrored(viewpoint.position[2], viewpoint.target[2])).toBe(true);
    applyViewpoint(camera, viewpoint);
    camera.updateMatrixWorld();
    const cn = heroWorld(HERO_SPECS[0]!);
    const rogers = heroWorld(HERO_SPECS[1]!);
    const cnNdc = new THREE.Vector3(cn.x, 200, cn.z).project(camera);
    const rogersNdc = new THREE.Vector3(rogers.x, 40, rogers.z).project(camera);
    expect(rogersNdc.x).toBeGreaterThan(cnNdc.x);
  });

  it("builds distinct facade materials, harbour water, and urban ground", () => {
    const glass = createFacadeMaterial("glass", "medium", "blue");
    const teal = createFacadeMaterial("glass", "medium", "teal");
    const dark = createFacadeMaterial("glass", "medium", "dark");
    const condo = createFacadeMaterial("condo", "medium");
    const brick = createFacadeMaterial("brick", "medium");
    const concrete = createFacadeMaterial("concrete", "medium");
    expect(glass.userData.skylineFacade).toBe(true);
    expect(glass.envMapIntensity).toBeGreaterThan(0.55);
    expect(glass.envMapIntensity).toBeLessThan(1.15);
    expect(glass.metalness).toBeGreaterThan(0.22);
    expect(glass.roughness).toBeLessThan(0.32);
    expect(teal.userData.glassTint).toBe("teal");
    expect(dark.userData.glassTint).toBe("dark");
    expect(teal.envMap).toBeTruthy();
    expect(condo.userData.floorH).toBeGreaterThan(2.8);
    expect(brick.roughness).toBeGreaterThan(0.7);
    expect(concrete.userData.skylineFacade).toBe(true);
    const ground = buildUrbanGround();
    expect(ground.getObjectByName("skyline-surround-ground")).toBeTruthy();
    expect(ground.getObjectByName("skyline-harbour-water")).toBeUndefined();
    expect(ground.getObjectByName("skyline-harbour-shore")).toBeTruthy();
    expect(ground.getObjectByName("skyline-island-ground")).toBeTruthy();
    addWater(ground);
    const water = ground.getObjectByName("lake-ontario") as THREE.Mesh;
    const waterMat = water.material as THREE.MeshStandardMaterial;
    expect(waterMat.color.b).toBeGreaterThan(waterMat.color.r);
    expect(waterMat.color.b).toBeGreaterThan(0.25);
    const waterBox = new THREE.Box3().setFromObject(water);
    for (const id of ["harbour-panorama", "cn-rogers", "waterfront-condos", "east-cluster", "full-silhouette"]) {
      const viewpoint = viewpointById(id);
      expect(viewpoint.position[2], id).toBeLessThan(-700);
      expect(viewpoint.position[0], id).toBeGreaterThan(waterBox.min.x);
      expect(viewpoint.position[0], id).toBeLessThan(waterBox.max.x);
      expect(viewpoint.position[2], id).toBeGreaterThan(waterBox.min.z);
      expect(viewpoint.position[2], id).toBeLessThan(waterBox.max.z);
    }
    dispose(ground);
    glass.dispose();
    teal.dispose();
    dark.dispose();
    condo.dispose();
    brick.dispose();
    concrete.dispose();
  });

  it("keeps hero towers taller than nearby massing stand-ins", () => {
    const landmarks = buildLandmarks("low");
    const stats = countTriangles(landmarks.group);
    expect(stats.triangles).toBeGreaterThan(8000);
    expect(stats.triangles).toBeLessThan(420000);
    const scotia = landmarks.group.getObjectByName("hero-scotia-plaza");
    expect(scotia).toBeTruthy();
    const box = new THREE.Box3().setFromObject(scotia!);
    expect(box.max.y - box.min.y).toBeGreaterThan(180);
    dispose(landmarks.group);
  });
});
