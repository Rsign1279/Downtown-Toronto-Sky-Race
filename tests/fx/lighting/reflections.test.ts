import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import {
  fresnelSchlick,
  geometricReflectionPixel,
  projectPixel,
  reflectionMarkerError,
} from "../../../src/fx/lighting/reflections";

describe("planar reflections", () => {
  it("projects a marker onto the geometrically mirrored pixel", () => {
    expect(reflectionMarkerError()).toBeLessThan(1e-6);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
    camera.position.set(0, 8, 24);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const marker = new THREE.Vector3(2, 6, -4);
    const reflected = geometricReflectionPixel(marker, 0, camera, 1280, 720);
    const direct = projectPixel(new THREE.Vector3(2, -6, -4), camera, 1280, 720);
    expect(reflected.x).toBeCloseTo(direct.x, 5);
    expect(reflected.y).toBeCloseTo(direct.y, 5);
  });

  it("makes Fresnel stronger at grazing angles", () => {
    expect(fresnelSchlick(0.05)).toBeGreaterThan(fresnelSchlick(0.95));
  });

  it("uses a cheaper reflection target on lower quality", () => {
    expect(lightingBudget("low").reflectionScale).toBeLessThan(lightingBudget("high").reflectionScale);
  });
});
