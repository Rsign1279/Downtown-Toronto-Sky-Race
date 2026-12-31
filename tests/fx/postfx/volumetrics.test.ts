import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { activeSunLight, sunShadowLights } from "../../../src/fx/postfx/volumetrics";

function withShadowMap(light: THREE.DirectionalLight, comparison: boolean): THREE.DirectionalLight {
  light.castShadow = true;
  light.shadow.map = new THREE.WebGLRenderTarget(4, 4);
  light.shadow.map.depthTexture = new THREE.DepthTexture(4, 4);
  light.shadow.map.depthTexture.compareFunction = comparison ? THREE.LessEqualCompare : null;
  return light;
}

describe("volumetric sun light", () => {
  it("follows the cascades when soft shadows turn the base sun off", () => {
    const sun = new THREE.DirectionalLight(0xffffff, 0);
    const near = withShadowMap(new THREE.DirectionalLight(0xffeecc, 1.75), false);
    const far = withShadowMap(new THREE.DirectionalLight(0xffeecc, 1.75), false);
    sun.userData.cascadeLights = [near, far];
    expect(activeSunLight(sun).intensity).toBe(1.75);
    expect(sunShadowLights(sun)).toEqual([near, far]);
  });

  it("uses the base sun without cascades and skips unreadable shadow maps", () => {
    const sun = new THREE.DirectionalLight(0xffffff, 1.35);
    expect(activeSunLight(sun)).toBe(sun);
    expect(sunShadowLights(sun)).toEqual([]);
    expect(sunShadowLights(withShadowMap(sun, true))).toEqual([]);
    expect(sunShadowLights(withShadowMap(sun, false))).toEqual([sun]);
  });
});
