import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  chaseCameraNearPlayer,
  createSunCascades,
  lightTravelDirection,
  maxFarFor,
  shadowCameraContainsPoint,
} from "../../../src/fx/lighting/cascades";

describe("shadow cascades", () => {
  it("points cascade lights along the sun travel direction", () => {
    const towardSun = new THREE.Vector3(0.2, 0.8, -0.4).normalize();
    const travel = lightTravelDirection(towardSun);
    expect(travel.dot(towardSun)).toBeLessThan(-0.99);
  });

  it("keeps a tighter shadow far plane on lower quality", () => {
    expect(maxFarFor("high")).toBeGreaterThan(maxFarFor("medium"));
    expect(maxFarFor("medium")).toBeGreaterThan(maxFarFor("low"));
  });

  it("fits cascade cameras that cover the chase camera and the player", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
    chaseCameraNearPlayer(camera);
    scene.add(camera);
    const sun = new THREE.Vector3(0.42, 0.79, -0.45).normalize();
    const csm = createSunCascades(camera, scene, "high", 3, 1024, sun, 1.6);
    csm.update();
    const player = new THREE.Vector3(-1230, 0.4, -340);
    const nearLight = csm.lights[0]!;
    expect(shadowCameraContainsPoint(nearLight, camera.position)).toBe(true);
    expect(shadowCameraContainsPoint(nearLight, player)).toBe(true);
    const texel = (nearLight.shadow.camera.right - nearLight.shadow.camera.left) / 1024;
    expect(texel).toBeLessThan(0.45);
    csm.remove();
    csm.dispose();
  });
});
