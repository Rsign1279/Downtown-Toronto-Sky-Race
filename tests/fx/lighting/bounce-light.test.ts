import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGi, facadeLight } from "../../../src/fx/lighting/gi";
import { syncReflectionHaze } from "../../../src/fx/lighting/reflections";
import type { LightingContext } from "../../../src/fx/lighting/types";

function lights(intensity: number, y: number) {
  const sun = new THREE.DirectionalLight(0xffffff, intensity);
  sun.position.set(1, y, 0);
  return { sun, hemi: new THREE.HemisphereLight(0x000000, 0x000000, 0) };
}

describe("light bounced off the facades", () => {
  it("follows the sun, so it fades at night and under a sun that only grazes the walls", () => {
    const day = lights(1.75, 1);
    const night = lights(0.2, 1);
    const overhead = lights(1.75, 50);
    expect(facadeLight(night.sun, night.hemi).r).toBeCloseTo((facadeLight(day.sun, day.hemi).r * 0.2) / 1.75, 5);
    expect(facadeLight(overhead.sun, overhead.hemi).r).toBeLessThan(facadeLight(day.sun, day.hemi).r * 0.1);
  });

  it("never gives walls more light than the sun and sky send", () => {
    const { sun, hemi } = lights(1.75, 0);
    expect(facadeLight(sun, hemi).g).toBeLessThan(1.75 / 2);
  });

  it("is tinted by the surface that receives it", () => {
    const scene = new THREE.Scene();
    const material = new THREE.MeshStandardMaterial();
    const { sun, hemi } = lights(1.75, 1);
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), material), sun, sun.target, hemi);
    const camera = new THREE.PerspectiveCamera();
    const gi = createGi({ scene, camera, sun, hemi, quality: "high" } as unknown as LightingContext);
    gi.update(
      1 / 60,
      { timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: true },
      new THREE.Vector3(0, 1, 0),
    );
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    material.onBeforeCompile(shader as never, null as never);
    const bounce = shader.fragmentShader.split("\n").find((line) => line.includes("+= giBounce"));
    expect(bounce).toContain("BRDF_Lambert(material.diffuseColor)");
    gi.dispose();
  });
});

describe("haze in the mirrors", () => {
  it("copies the haze the volumetric pass drew and clears when that pass is off", () => {
    const scene = new THREE.Scene();
    scene.userData.haze = {
      fog: 0.0016,
      aerial: 0.16,
      ambient: new THREE.Vector3(0.1, 0.2, 0.3),
      sun: new THREE.Vector3(1, 0.9, 0.8),
      sunDirection: new THREE.Vector3(0, 1, 0),
    };
    const haze = syncReflectionHaze(scene);
    expect(haze.hazeFog.value).toBe(0.0016);
    expect(haze.hazeAmbient.value.z).toBe(0.3);
    delete scene.userData.haze;
    syncReflectionHaze(scene);
    expect(haze.hazeFog.value + haze.hazeAerial.value).toBe(0);
  });
});
