import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { getMaterial, materialAlbedoLuma, PBR_RANGES } from "../../../src/fx/materials/library";
import { getSurfaceMaps, mapStats, tileMeters } from "../../../src/fx/materials/textures";

const SURFACES = [
  "asphalt",
  "concrete",
  "brick",
  "stone",
  "metal",
  "rubber",
  "paint",
  "grass",
  "snow",
  "carpaint",
  "carbon",
  "glass",
  "trim",
] as const;

describe("PBR library", () => {
  it("keeps albedo, metalness, and roughness inside calibrated ranges", () => {
    for (const surface of SURFACES) {
      const material = getMaterial(surface, { quality: "high", skipMaps: true });
      const range = PBR_RANGES[surface]!;
      const luma = materialAlbedoLuma(material);
      expect(luma, `${surface} albedo`).toBeGreaterThanOrEqual(range.albedoMin);
      expect(luma, `${surface} albedo`).toBeLessThanOrEqual(range.albedoMax);
      expect(material.metalness, `${surface} metalness`).toBeGreaterThanOrEqual(range.metalnessMin);
      expect(material.metalness, `${surface} metalness`).toBeLessThanOrEqual(range.metalnessMax);
      expect(material.roughness, `${surface} roughness`).toBeGreaterThanOrEqual(range.roughnessMin);
      expect(material.roughness, `${surface} roughness`).toBeLessThanOrEqual(range.roughnessMax);
    }
  });

  it("uses MeshPhysicalMaterial clearcoat for car paint", () => {
    const paint = getMaterial("carpaint", { color: 0xe0b000, quality: "high", skipMaps: true });
    expect(paint).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect((paint as THREE.MeshPhysicalMaterial).clearcoat).toBeGreaterThan(0.3);
  });

  it("records world scale for core surfaces", () => {
    expect(tileMeters("asphalt")).toBe(2);
    expect(tileMeters("brick")).toBe(1);
    expect(tileMeters("metal")).toBeLessThan(1);
  });

  it("returns empty maps in node and still builds materials", () => {
    const maps = getSurfaceMaps("asphalt", 8, "high");
    expect(maps.map).toBeNull();
    const material = getMaterial("asphalt", { quality: "medium" });
    expect(material.userData.fxUniforms).toBeTruthy();
  });

  it("keeps asphalt darker than concrete and reports a texture budget", () => {
    const asphalt = getMaterial("asphalt", { quality: "high", skipMaps: true });
    const concrete = getMaterial("concrete", { quality: "high", skipMaps: true });
    expect(materialAlbedoLuma(asphalt)).toBeLessThan(materialAlbedoLuma(concrete) - 0.2);
    const stats = mapStats();
    expect(stats.bytes).toBeGreaterThanOrEqual(0);
    expect(stats.maxSize).toBeLessThanOrEqual(256);
  });

  it("builds a material ball chart of distinct surfaces", () => {
    const chart = SURFACES.map((surface) => {
      const material = getMaterial(surface, { quality: "high", skipMaps: true });
      return {
        surface,
        luma: materialAlbedoLuma(material),
        metalness: material.metalness,
        roughness: material.roughness,
      };
    });
    expect(chart).toHaveLength(SURFACES.length);
    const asphalt = chart.find((item) => item.surface === "asphalt")!;
    const snow = chart.find((item) => item.surface === "snow")!;
    const metal = chart.find((item) => item.surface === "metal")!;
    expect(snow.luma).toBeGreaterThan(asphalt.luma + 0.4);
    expect(metal.metalness).toBeGreaterThan(asphalt.metalness + 0.5);
  });
});
