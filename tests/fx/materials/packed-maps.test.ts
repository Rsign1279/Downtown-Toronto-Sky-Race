import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createUniforms, patchMaterialShader, sharesPackedMap } from "../../../src/fx/materials/shader";

function compile(material: THREE.MeshStandardMaterial): string {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader.fragmentShader;
}

describe("packed roughness and metalness maps", () => {
  it("reads one image once, including the separate clones a glTF loader makes", () => {
    const packed = new THREE.Texture();
    const material = new THREE.MeshStandardMaterial({ roughnessMap: packed.clone(), metalnessMap: packed.clone() });
    expect(sharesPackedMap(material)).toBe(true);
    patchMaterialShader(material, createUniforms(), "metal");
    const fragment = compile(material);
    expect(fragment).not.toContain("#include <metalnessmap_pars_fragment>");
    expect(fragment).toContain("metalnessFactor *= texelRoughness.b;");
    expect(fragment.indexOf("#include <roughnessmap_fragment>")).toBeLessThan(fragment.indexOf("texelRoughness.b"));
  });

  it("keeps both samplers when the images, channels or transforms differ", () => {
    const packed = new THREE.Texture();
    const material = new THREE.MeshStandardMaterial({ roughnessMap: packed, metalnessMap: new THREE.Texture() });
    expect(sharesPackedMap(material)).toBe(false);
    patchMaterialShader(material, createUniforms(), "metal");
    const separateKey = material.customProgramCacheKey();
    expect(compile(material)).toContain("#include <metalnessmap_pars_fragment>");

    const other = packed.clone();
    material.metalnessMap = other;
    expect(material.customProgramCacheKey()).not.toBe(separateKey);
    other.channel = 1;
    expect(sharesPackedMap(material)).toBe(false);
    other.channel = 0;
    other.repeat.set(2, 2);
    expect(sharesPackedMap(material)).toBe(false);
  });
});
