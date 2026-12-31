import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ensureFoliage, sceneHasFoliage } from "../../../src/fx/materials/foliage";
import { enableSss, sssApplies, sssGate, thicknessFor, transmission } from "../../../src/fx/materials/sss";
import { getMaterial } from "../../../src/fx/materials/library";
import { uniformsOf } from "../../../src/fx/materials/shader";

describe("subsurface scattering", () => {
  it("applies only to translucent surfaces", () => {
    expect(sssApplies("foliage")).toBe(true);
    expect(sssApplies("snow")).toBe(true);
    expect(sssApplies("skin")).toBe(true);
    expect(sssApplies("fabric")).toBe(true);
    expect(sssApplies("plastic")).toBe(true);
    expect(sssApplies("asphalt")).toBe(false);
    expect(sssApplies("metal")).toBe(false);
    expect(sssApplies("carpaint")).toBe(false);
    expect(sssApplies("glass")).toBe(false);
  });

  it("scales backlit transmission with thickness and drops it when occluded", () => {
    const thin = transmission(thicknessFor("foliage"), 1, false);
    const thick = transmission(thicknessFor("snow"), 1, false);
    expect(thin).toBeGreaterThan(thick);
    expect(transmission(0.1, 1, true)).toBe(0);
    expect(transmission(0.1, 0, false)).toBe(0);
    expect(transmission(0.08, 0.4, false)).toBeLessThan(transmission(0.08, 1, false));
  });

  it("cuts subsurface glow at night and keeps thin foliage above snow", () => {
    expect(sssGate(0.28, "night")).toBe(0);
    expect(sssGate(0.22, "night")).toBe(0);
    expect(sssGate(1.35, "day")).toBeGreaterThan(0.8);
    expect(sssGate(0.72, "dusk")).toBeGreaterThan(0);
    expect(sssGate(0.72, "dusk")).toBeLessThan(sssGate(1.35, "day"));
    expect(transmission(thicknessFor("foliage"), 1, false)).toBeGreaterThan(transmission(thicknessFor("plastic"), 1, false));
  });

  it("does not invent foliage when the scene already has some, and skips node canvas work", () => {
    const scene = new THREE.Scene();
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
    leaf.userData.surface = "foliage";
    scene.add(leaf);
    expect(sceneHasFoliage(scene)).toBe(true);
    expect(ensureFoliage(scene, "high")).toBe(0);
  });

  it("sets shader uniforms only on eligible materials", () => {
    const leaf = getMaterial("foliage", { skipMaps: true });
    const road = getMaterial("asphalt", { skipMaps: true });
    enableSss(leaf, "foliage", true);
    enableSss(road, "asphalt", true);
    expect(uniformsOf(leaf)?.uSss.value).toBe(1);
    expect(uniformsOf(leaf)?.uThickness.value).toBeCloseTo(thicknessFor("foliage"));
    expect(uniformsOf(road)?.uSss.value).toBe(0);
  });
});
