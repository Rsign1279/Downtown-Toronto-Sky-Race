import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyMaterials, crownCentre, syncLiveMaterials } from "../../../src/fx/materials/apply";
import { bevelBox, bevelRadiusFor, CAR_BEVEL_MAX, CURB_BEVEL_RADIUS, edgePixels, rebuildNearbyRibbon } from "../../../src/fx/materials/bevel";
import { streetRoughness } from "../../../src/fx/materials/imperfections";
import { facadeSurface, inferSurface } from "../../../src/fx/materials/infer";
import { puddleAt, PUDDLE_GLSL } from "../../../src/fx/materials/puddles";
import { paintCover, skyMirror } from "../../../src/fx/materials/response";
import { createUniforms, patchMaterialShader, uniformsOf } from "../../../src/fx/materials/shader";
import { activeSun, CROWN_REACH, leafGlow, sssGate, thicknessFor } from "../../../src/fx/materials/sss";
import { LEAF_ALBEDO } from "../../../src/fx/materials/translucency";

const ON = { pbr: true, imperfections: true, sss: true, bevels: true };

function compiled(surface: string, material = new THREE.MeshStandardMaterial()) {
  patchMaterialShader(material, createUniforms(), surface);
  const shader = {
    uniforms: {} as Record<string, unknown>,
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

describe("backlit leaves", () => {
  const thickness = thicknessFor("foliage");
  // Looking into a low sun at the rim of a crown, and with the sun behind the camera at its middle.
  const rim = leafGlow(0, 0.1, -0.95, thickness);
  const inside = leafGlow(0.75, 0.95, 0.95, thickness);

  it("glows at the rim against the sun, brighter and greener than a front lit crown", () => {
    const leaf = [0.16, 0.3, 0.05].map((value) => value * LEAF_ALBEDO);
    const back = [...rim];
    const front = leaf.map((value, i) => value * 0.75 + inside[i]!);
    const luma = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    expect(luma(back)).toBeGreaterThan(luma(front) * 1.15);
    expect(luma(back)).toBeLessThan(luma(front) * 5);
    expect(back[1]! / back[2]!).toBeGreaterThan((front[1]! / front[2]!) * 1.15);
  });

  it("is strongest at the thin rim and gone in the shade, off the sun and at night", () => {
    expect(rim[1]).toBeGreaterThan(leafGlow(0, 1, -0.95, thickness)[1] * 2);
    expect(leafGlow(-0.5, 0.2, -0.95, thickness, 0)).toEqual([0, 0, 0]);
    expect(leafGlow(-0.5, 0.2, 0.4, thickness)[1]).toBe(0);
    expect(sssGate(2, "night")).toBe(0);
  });

  it("follows the cascade light when the plain sun is switched off", () => {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 0);
    sun.visible = false;
    const cascade = new THREE.DirectionalLight(0xffffff, 1.6);
    cascade.shadow.camera.near = 1;
    cascade.shadow.camera.far = 1801;
    scene.add(sun, cascade);
    const active = activeSun(scene, sun);
    expect(active.intensity).toBe(1.6);
    expect(sssGate(active.intensity, "morning")).toBe(1);
    expect(active.crownReach * 1800).toBeCloseTo(CROWN_REACH);
  });

  it("reaches instanced street trees with material lists and no solid surface", () => {
    const scene = new THREE.Scene();
    const crown = new THREE.BoxGeometry(6, 10, 6).translate(0, 5, 0);
    const trees = new THREE.InstancedMesh(crown, [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()], 2);
    trees.name = "dressing-trees-0-0,0";
    trees.userData.surface = "foliage";
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardMaterial());
    wall.userData.surface = "concrete";
    scene.add(trees, wall);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), ON);
    syncLiveMaterials(scene, 0, 0, 0, 0, 0.9, true, 0.004);
    for (const material of trees.material as unknown as THREE.Material[]) {
      const uniforms = uniformsOf(material)!;
      expect(uniforms.uSss.value * uniforms.uSssGate.value).toBeCloseTo(0.9);
      expect(uniforms.uSssReach.value).toBe(0.004);
      expect(uniforms.uCrown.value.y).toBe(1);
    }
    expect(crownCentre(trees)).toBeCloseTo(6.6);
    expect(crownCentre(wall)).toBe(0);
    expect(uniformsOf(wall.material as THREE.Material)!.uSss.value).toBe(0);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), { ...ON, sss: false });
    expect(uniformsOf((trees.material as unknown as THREE.Material[])[0]!)!.uSss.value).toBe(0);
  });

  it("keeps leaf only names out of other translucent surfaces, which share the light step", () => {
    for (const surface of ["plastic", "snow", "fabric"]) expect(compiled(surface).fragmentShader).not.toContain("fxLeaf");
    expect(compiled("foliage").fragmentShader).toContain("float fxLeaf =");
  });

  it("puts the scattering code in leaves and keeps it out of everything solid", () => {
    expect(compiled("foliage").fragmentShader).toContain("directionalLightShadows[0].shadowBias - reach");
    expect(compiled("foliage").vertexShader).toContain("uCrown.x");
    for (const surface of ["concrete", "metal", "glass", "asphalt"]) {
      expect(compiled(surface).fragmentShader).not.toContain("uSssGate > 0.001");
    }
  });
});

describe("rounded edges at chase distance", () => {
  it("rounds car panels and kerbs wide enough to see from eight metres", () => {
    expect(edgePixels(bevelRadiusFor(0.37, true), 8, 62, 900)).toBeGreaterThan(6);
    expect(edgePixels(CURB_BEVEL_RADIUS, 8, 62, 900)).toBeGreaterThan(6);
    // The old car radius, about two centimetres, was lost to the screen filter.
    expect(edgePixels(0.37 * 0.055, 8, 62, 900)).toBeLessThan(3.5);
    expect(bevelRadiusFor(4, true)).toBe(CAR_BEVEL_MAX);
  });

  it("gives every edge normals that turn from the top to the side", () => {
    const normal = bevelBox(1.7, 0.37, 3.5, bevelRadiusFor(0.37, true), 3).getAttribute("normal");
    let turning = 0;
    for (let i = 0; i < normal.count; i++) if (normal.getY(i) > 0.3 && normal.getY(i) < 0.95) turning += 1;
    expect(turning).toBeGreaterThan(16);
  });

  it("marks real kerbs for a polished nose, only while bevels are on", () => {
    const scene = new THREE.Scene();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 2, 8, 0, 2, 8, 0.14, 2, 0, 0.14, 2], 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const kerb = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
    kerb.name = "curbs";
    scene.add(kerb);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), ON);
    expect(uniformsOf(kerb.material as THREE.Material)!.uEdgeWear.value).toBe(1);
    expect(kerb.geometry).not.toBe(geometry);
    const rebuilt = rebuildNearbyRibbon(geometry, new THREE.Vector3(), "high", "curb")!;
    expect(rebuilt.addedTriangles).toBeLessThan(260);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), { ...ON, bevels: false });
    expect(uniformsOf(kerb.material as THREE.Material)!.uEdgeWear.value).toBe(0);
  });
});

describe("surfaces answer light differently", () => {
  it("shows sky on polished surfaces that face up and walls on those that do not", () => {
    for (const surface of ["glass", "carpaint", "metal"]) {
      expect(skyMirror(surface, 0.1, 0.9)).toBeGreaterThan(1.4);
      expect(skyMirror(surface, 0.1, 0.1)).toBeLessThan(0.35);
      expect(compiled(surface).fragmentShader).toContain("radiance *= mix(1.0,");
    }
    expect(skyMirror("concrete", 0.82, 0.9)).toBe(1);
    expect(compiled("concrete").fragmentShader).not.toContain("radiance *= mix(1.0,");
  });

  it("knows painted steel from bare steel", () => {
    expect(paintCover(0.6, 0.62, 0.64)).toBe(0);
    expect(paintCover(0.6, 0.08, 0.06)).toBe(1);
    expect(paintCover(0.02, 0.025, 0.03)).toBe(1);
    expect(compiled("metal").fragmentShader).toContain("mix(metalnessFactor, 0.06, fxPaintCover)");
  });

  it("does not take unnamed landmarks for steel because signals stand nearby", () => {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(7, 80, 3), new THREE.MeshStandardMaterial({ color: 0xc5ced4 }));
    tower.userData.surface = "metal";
    tower.userData.kind = "prop";
    expect(inferSurface(tower)).toBe("concrete");
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 1.15, 0.42), new THREE.MeshStandardMaterial(), 1);
    heads.userData.surface = "metal";
    heads.userData.kind = "prop";
    expect(inferSurface(heads)).toBe("metal");
    const curtain = new THREE.Mesh();
    curtain.name = "buildings-0,0,glass";
    expect(facadeSurface(curtain)).toBe("glass");
  });

  it("keeps the depth offset of surfaces laid over others", () => {
    const scene = new THREE.Scene();
    const overlay = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, depthWrite: false }),
    );
    overlay.userData.surface = "concrete";
    const original = overlay.material;
    scene.add(overlay);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), ON);
    expect(overlay.material).not.toBe(original);
    expect(overlay.material).toMatchObject({ polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, depthWrite: false });
  });

  it("darkens car glass and leaves the paint its own colour under a clear coat", () => {
    const scene = new THREE.Scene();
    const car = new THREE.Group();
    car.userData.kind = "car";
    const paint = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.4, 3.5), new THREE.MeshStandardMaterial({ color: 0x1c4f8a, metalness: 0.62, roughness: 0.28 }));
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.35, 1.4), new THREE.MeshStandardMaterial({ color: 0x9ec4d8, transparent: true, opacity: 0.78 }));
    const original = glass.material;
    car.add(paint, glass);
    scene.add(car);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), ON);
    syncLiveMaterials(scene, 0, 0, 0, 0);
    const coat = paint.material as unknown as THREE.MeshPhysicalMaterial;
    expect(coat.clearcoat).toBe(1);
    expect(coat.color.getHex()).toBe(0x1c4f8a);
    const pane = glass.material as THREE.MeshStandardMaterial;
    expect(pane.color.r + pane.color.g + pane.color.b).toBeLessThan(0.05);
    expect(pane.roughness).toBeLessThan(0.1);
    applyMaterials(scene, "high", new THREE.PerspectiveCamera(), { ...ON, pbr: false });
    expect(glass.material).toBe(original);
    expect(original.color.getHex()).toBe(0x9ec4d8);
  });
});

describe("road under low sun and rain", () => {
  it("polishes narrow wheel paths well below the roughness beside them", () => {
    const half = 6.3;
    const samples = Array.from({ length: 200 }, (_, i) => streetRoughness(-half + (i / 199) * half * 2, half));
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.28);
    const polished = samples.filter((value) => value < 0.78).length / samples.length;
    expect(polished).toBeGreaterThan(0.1);
    expect(polished).toBeLessThan(0.4);
  });

  it("stands water only in the low spots", () => {
    let wet = 0;
    let damp = 0;
    const count = 20000;
    for (let i = 0; i < count; i++) {
      const x = (i * 0.731) % 900;
      const z = (i * 1.937) % 700;
      const across = ((i * 0.377) % 12.6) - 6.3;
      const value = puddleAt(x, z, across, 6.3, 0.5);
      if (value > 0.6) wet += 1;
      if (value < 0.05) damp += 1;
      if (i % 50 === 0) expect(puddleAt(x, z, across, 6.3, 0)).toBe(0);
    }
    expect(wet / count).toBeGreaterThan(0.05);
    expect(wet / count).toBeLessThan(0.35);
    expect(damp / count).toBeGreaterThan(0.45);
    expect(compiled("asphalt").fragmentShader).toContain(PUDDLE_GLSL.trim());
  });
});
