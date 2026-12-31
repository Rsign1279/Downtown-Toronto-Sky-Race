import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createModule, type FxModule } from "../../../src/fx/skyline";

describe("skyline camera", () => {
  it("mirrors the projection again after another module resets it, but only for viewpoints", () => {
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
    const skyline = createModule({
      THREE,
      scene: new THREE.Scene(),
      camera,
      renderer: {} as THREE.WebGLRenderer,
      sun: new THREE.DirectionalLight(),
      hemi: new THREE.HemisphereLight(),
      city: new THREE.Group(),
      quality: "low",
    }) as FxModule & { setViewpoint(id: string | null): void; setFlyover(on: boolean): void };
    const step = (): number => {
      skyline.update(1 / 60, { timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false });
      // Lighting and fog do this while fitting shadows to the camera.
      camera.updateProjectionMatrix();
      skyline.alignCamera();
      return camera.projectionMatrix.elements[0]!;
    };
    expect(step()).toBeGreaterThan(0);
    skyline.setViewpoint("harbour-panorama");
    expect(step()).toBeLessThan(0);
    const roundTrip = camera.projectionMatrix.clone().multiply(camera.projectionMatrixInverse);
    roundTrip.elements.forEach((value, i) => expect(value).toBeCloseTo(i % 5 === 0 ? 1 : 0));
    skyline.setFlyover(true);
    expect(step()).toBeLessThan(0);
    skyline.setFlyover(false);
    expect(step()).toBeGreaterThan(0);
  });
});
