import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import {
  fresnelSchlick,
  geometricReflectionPixel,
  mirrorPoint,
  projectPixel,
  reflectionMarkerError,
} from "../../../src/fx/lighting/reflections";

function makeCamera(
  position: [number, number, number],
  target: [number, number, number],
  fov = 62,
  aspect = 16 / 9,
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 16000);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

function independentMirrorPixel(
  marker: THREE.Vector3,
  planeY: number,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): { x: number; y: number } {
  const mirrored = new THREE.Vector3(marker.x, 2 * planeY - marker.y, marker.z);
  const projected = mirrored.clone().project(camera);
  return {
    x: (projected.x * 0.5 + 0.5) * width,
    y: (-projected.y * 0.5 + 0.5) * height,
  };
}

describe("planar reflection stress", () => {
  it("places a marker on the independently mirrored pixel", () => {
    expect(reflectionMarkerError()).toBeLessThan(1e-6);

    const cases: Array<{
      planeY: number;
      marker: THREE.Vector3;
      camera: THREE.PerspectiveCamera;
    }> = [
      {
        planeY: 0,
        marker: new THREE.Vector3(2, 6, -4),
        camera: makeCamera([0, 8, 24], [0, 0, 0], 60),
      },
      {
        planeY: 0.04,
        marker: new THREE.Vector3(-525.21, 90, -304.45),
        camera: makeCamera([-420, 14, -1480], [-480, 40, -280]),
      },
      {
        planeY: 0.04,
        marker: new THREE.Vector3(-525.21, 180, -304.45),
        camera: makeCamera([-420, 2.4, -1420], [-500, 1.2, -980]),
      },
      {
        planeY: 1.5,
        marker: new THREE.Vector3(-12, 9.25, 6),
        camera: makeCamera([18, 11, 30], [-4, 2, 0], 50, 1440 / 900),
      },
      {
        planeY: 0.04,
        marker: new THREE.Vector3(8, -3, -10),
        camera: makeCamera([0, 6, 20], [0, 0, -8]),
      },
    ];

    for (const sample of cases) {
      const reflected = geometricReflectionPixel(sample.marker, sample.planeY, sample.camera, 1440, 900);
      const expected = independentMirrorPixel(sample.marker, sample.planeY, sample.camera, 1440, 900);
      const mirrored = mirrorPoint(sample.marker, sample.planeY);
      expect(mirrored.x).toBeCloseTo(sample.marker.x, 10);
      expect(mirrored.z).toBeCloseTo(sample.marker.z, 10);
      expect(mirrored.y).toBeCloseTo(2 * sample.planeY - sample.marker.y, 10);
      expect(reflected.x).toBeCloseTo(expected.x, 6);
      expect(reflected.y).toBeCloseTo(expected.y, 6);
      expect(Number.isFinite(reflected.x + reflected.y)).toBe(true);

      const direct = projectPixel(sample.marker, sample.camera, 1440, 900);
      const planeHit = projectPixel(
        new THREE.Vector3(sample.marker.x, sample.planeY, sample.marker.z),
        sample.camera,
        1440,
        900,
      );
      if (sample.marker.y > sample.planeY + 0.5 && sample.camera.position.y > sample.planeY) {
        expect(direct.y).toBeLessThan(planeHit.y);
        expect(reflected.y).toBeGreaterThan(planeHit.y);
      }
    }

    const onPlane = new THREE.Vector3(4, 0.04, -7);
    const camera = makeCamera([0, 8, 24], [0, 0, 0]);
    const stayed = geometricReflectionPixel(onPlane, 0.04, camera, 1280, 720);
    const projected = projectPixel(onPlane, camera, 1280, 720);
    expect(stayed.x).toBeCloseTo(projected.x, 6);
    expect(stayed.y).toBeCloseTo(projected.y, 6);
  });

  it("makes Fresnel stronger at grazing angles and stays finite", () => {
    expect(fresnelSchlick(1)).toBeCloseTo(0.02, 6);
    expect(fresnelSchlick(0)).toBeCloseTo(1, 6);
    expect(fresnelSchlick(0.05)).toBeGreaterThan(fresnelSchlick(0.95));
    expect(fresnelSchlick(0.2)).toBeGreaterThan(fresnelSchlick(0.6));
    expect(fresnelSchlick(0.6)).toBeGreaterThan(fresnelSchlick(0.9));

    let previous = fresnelSchlick(1);
    for (let cos = 0.95; cos >= 0; cos -= 0.05) {
      const value = fresnelSchlick(cos);
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(value).toBeGreaterThanOrEqual(0.02);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }

    expect(fresnelSchlick(-0.4)).toBeCloseTo(fresnelSchlick(0), 6);
    expect(fresnelSchlick(1.8)).toBeCloseTo(fresnelSchlick(1), 6);
    expect(fresnelSchlick(0.3, 0.04)).toBeGreaterThan(fresnelSchlick(0.9, 0.04));
    expect(fresnelSchlick(1, 0.04)).toBeCloseTo(0.04, 6);
  });

  it("keeps reflection targets cheaper on lower quality", () => {
    expect(lightingBudget("low").reflectionScale).toBeLessThan(lightingBudget("medium").reflectionScale);
    expect(lightingBudget("medium").reflectionScale).toBeLessThan(lightingBudget("high").reflectionScale);
    expect(lightingBudget("low").reflectionScale).toBeGreaterThan(0);
    expect(lightingBudget("high").reflectionScale).toBeLessThanOrEqual(1);
  });
});
