import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import {
  chaseCameraNearPlayer,
  coverCascadeCamera,
  createSunCascades,
  lightTravelDirection,
  maxFarFor,
  PLAYER_SPAWN,
  shadowCameraContainsPoint,
} from "../../../src/fx/lighting/cascades";
import { overcastSoftness, penumbraRadius, snapTexel } from "../../../src/fx/lighting/shadows";
import { sunDirectionFor } from "../../../src/fx/lighting/sun";

describe("soft shadows", () => {
  it("widens the penumbra as the caster distance grows", () => {
    const near = penumbraRadius(0.04, 12, 11.2);
    const far = penumbraRadius(0.04, 18, 11.2);
    expect(far).toBeGreaterThan(near);
  });

  it("snaps a cascade origin onto the shadow texel grid", () => {
    expect(snapTexel(10.3, 0.5)).toBe(10.5);
    expect(snapTexel(10.1, 0.5)).toBe(10);
  });

  it("softens shadows more under overcast weather", () => {
    expect(overcastSoftness("rain")).toBeGreaterThan(overcastSoftness("dry"));
    expect(overcastSoftness("snow")).toBeGreaterThan(overcastSoftness("dry"));
  });

  it("spends more shadow resolution on higher quality", () => {
    expect(lightingBudget("high").shadowMapSize).toBeGreaterThan(lightingBudget("medium").shadowMapSize);
    expect(lightingBudget("high").localShadowLights).toBeGreaterThan(lightingBudget("low").localShadowLights);
  });

  it("caps cascade distance so the near split stays sharp", () => {
    expect(maxFarFor("medium")).toBe(520);
    expect(maxFarFor("high")).toBe(780);
    expect(lightingBudget("medium").cascades).toBe(2);
    expect(lightingBudget("high").cascades).toBe(3);
  });

  it("points cascade lights along the sun travel direction", () => {
    const sun = new THREE.Vector3(0.2, 0.9, 0.3);
    const travel = lightTravelDirection(sun);
    expect(travel.dot(sun.clone().normalize())).toBeLessThan(0);
    expect(travel.length()).toBeCloseTo(1, 5);
  });

  it("covers the chase camera and player spawn with the near cascade", () => {
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
    chaseCameraNearPlayer(camera);
    const scene = new THREE.Scene();
    const dir = sunDirectionFor("day");
    const sunDirection = new THREE.Vector3(dir.x, dir.y, dir.z);
    const csm = createSunCascades(camera, scene, "high", 3, 1024, sunDirection, 1.75);
    csm.update();
    const near = csm.lights[0];
    expect(near).toBeTruthy();
    coverCascadeCamera(near!, camera.position);
    const player = new THREE.Vector3(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z);
    coverCascadeCamera(near!, player);
    expect(shadowCameraContainsPoint(near!, camera.position)).toBe(true);
    expect(shadowCameraContainsPoint(near!, player)).toBe(true);
    csm.remove();
  });
});
