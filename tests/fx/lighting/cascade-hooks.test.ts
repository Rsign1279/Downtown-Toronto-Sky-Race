import * as THREE from "three";
import { CSM } from "three/examples/jsm/csm/CSM.js";
import { describe, expect, it } from "vitest";
import { releaseCascadeMaterial, setupCascadeMaterial } from "../../../src/fx/lighting/cascades";
import { shouldCastShadow, shouldReceiveShadow } from "../../../src/fx/lighting/scan";

function makeCsm(): CSM {
  return new CSM({
    camera: new THREE.PerspectiveCamera(60, 1.6, 0.1, 500),
    parent: new THREE.Scene(),
    cascades: 2,
    shadowMapSize: 64,
  });
}

describe("cascade material hooks", () => {
  it("returns to the same shader keys when another pass wraps the material between toggles", () => {
    const material = new THREE.MeshStandardMaterial();
    let compiles = 0;
    material.onBeforeCompile = () => {
      compiles += 1;
    };
    setupCascadeMaterial(makeCsm(), material);

    // A later pass, such as global illumination, stacks its own hook on top.
    const inner = material.onBeforeCompile;
    const innerKey = material.customProgramCacheKey.bind(material);
    material.onBeforeCompile = (shader, renderer) => inner.call(material, shader, renderer);
    material.customProgramCacheKey = () => `${innerKey()}|later-pass`;
    const onKey = material.customProgramCacheKey();

    releaseCascadeMaterial(material);
    const offKey = material.customProgramCacheKey();
    expect(offKey).not.toBe(onKey);
    expect(material.defines?.USE_CSM).toBeUndefined();

    for (let i = 0; i < 3; i += 1) {
      const csm = makeCsm();
      setupCascadeMaterial(csm, material);
      expect(material.customProgramCacheKey()).toBe(onKey);
      const version = material.version;
      setupCascadeMaterial(csm, material);
      expect(material.version).toBe(version);
      releaseCascadeMaterial(material);
      expect(material.customProgramCacheKey()).toBe(offKey);
    }

    compiles = 0;
    material.onBeforeCompile({ uniforms: {}, vertexShader: "", fragmentShader: "" } as never, null as never);
    expect(compiles).toBe(1);
  });

  it("keeps glowing emitters out of the shadow maps", () => {
    const glow = new THREE.Mesh();
    glow.name = "cn-tower-glow";
    glow.userData.kind = "emitter";
    expect(shouldCastShadow(glow)).toBe(false);
    expect(shouldReceiveShadow(glow)).toBe(false);
  });
});
