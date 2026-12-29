import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CITY, projectLatLon } from "../../../src/world/cityData";
import { HERO_SPECS, SKYLINE, VIEWPOINTS, heroWorld } from "../../../src/fx/skyline/data";
import { countTriangles, geometryHasNaN } from "../../../src/fx/skyline/geom";
import { buildLandmarks } from "../../../src/fx/skyline/landmarks";
import { buildMassing } from "../../../src/fx/skyline/massing";
import { applyViewpoint, viewpointById } from "../../../src/fx/skyline/viewpoints";

const REFERENCES: Record<string, { lat: number; lon: number; height: number }> = {
  "cn-tower": { lat: 43.642566, lon: -79.387057, height: 553.3 },
  "rogers-centre": { lat: 43.6414, lon: -79.3894, height: 86 },
  "first-canadian": { lat: 43.648766, lon: -79.381692, height: 298.1 },
  "scotia-plaza": { lat: 43.64905, lon: -79.3793, height: 274.9 },
  aura: { lat: 43.659346, lon: -79.382817, height: 272 },
  "one-bloor-west": { lat: 43.669873, lon: -79.386998, height: 306 },
  "queens-park": { lat: 43.662632, lon: -79.391693, height: 56 },
  rom: { lat: 43.667718, lon: -79.394724, height: 36 },
};

describe("skyline data", () => {
  it("keeps the city.json projection and leaves roads and circuits untouched", () => {
    expect(SKYLINE.source.origin).toEqual(CITY.source.origin);
    expect(SKYLINE.source.projection).toBe(CITY.source.projection);
    expect(CITY.roads.length).toBeGreaterThan(1000);
    expect(CITY.circuits).toHaveLength(3);
    expect(SKYLINE.buildings.length).toBeGreaterThan(8000);
    const yongeBloor = SKYLINE.buildings.filter((building) => {
      const x = building.pts[0]!;
      const z = building.pts[1]!;
      return Math.hypot(x + 410, z - 2850) < 500;
    });
    expect(yongeBloor.length).toBeGreaterThan(80);
    const far = SKYLINE.buildings.filter((building) => building.lod === "far");
    expect(far.length).toBeGreaterThan(1500);
    const extent = SKYLINE.buildings.reduce((max, building) => Math.max(max, Math.abs(building.pts[0]!), Math.abs(building.pts[1]!)), 0);
    expect(extent).toBeGreaterThan(5000);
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
  it("builds landmarks at the catalog heights without NaN vertices", () => {
    const landmarks = buildLandmarks("medium");
    expect(landmarks.group.getObjectByName("hero-cn-tower-shaft")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rogers-dome")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-queens-park")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-rom-crystal")).toBeTruthy();
    expect(landmarks.group.getObjectByName("hero-crane")).toBeTruthy();
    expect(landmarks.heights["cn-tower"]).toBeGreaterThan(550);
    expect(landmarks.heights["rogers-centre"]).toBeGreaterThan(80);
    expect(geometryHasNaN(landmarks.group)).toBe(false);
    const box = new THREE.Box3().setFromObject(landmarks.group);
    expect(box.max.y).toBeGreaterThan(540);
    landmarks.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
    });
  });

  it("builds extended massing inside a laptop-scale triangle budget", () => {
    const started = performance.now();
    const massing = buildMassing("medium", true);
    const elapsed = performance.now() - started;
    const stats = countTriangles(massing.group);
    expect(massing.stats.buildings).toBeGreaterThan(4000);
    expect(stats.triangles).toBeLessThan(1800000);
    expect(stats.meshes).toBeLessThan(140);
    expect(stats.triangles).toBeGreaterThan(80000);
    expect(elapsed).toBeLessThan(8000);
    expect(geometryHasNaN(massing.group)).toBe(false);
    massing.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
    });
  });

  it("saves matched reference viewpoints and can pose a camera on each one", () => {
    expect(VIEWPOINTS.length).toBeGreaterThanOrEqual(15);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
    for (const viewpoint of VIEWPOINTS) {
      applyViewpoint(camera, viewpointById(viewpoint.id));
      expect(camera.position.y).toBeGreaterThan(4);
      expect(Number.isFinite(camera.position.x + camera.position.z)).toBe(true);
    }
    const harbour = viewpointById("harbour-panorama");
    expect(harbour.position[2]).toBeLessThan(-900);
    const silhouette = viewpointById("full-silhouette");
    expect(silhouette.timeOfDay).toBe("dusk");
  });
});
