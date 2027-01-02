import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { MaterialsAdapter, type MaterialsLibrary, type PartSurface } from "../../../src/fx/cars/materialsAdapter";
import { inferCarPart as inferPart } from "../../../src/fx/materials/infer";

const SURFACES: PartSurface[] = ["carpaint", "glass", "metal", "rubber", "trim", "emissive"];
const inferCarPart = (material: THREE.Material): string => inferPart(new THREE.Mesh(new THREE.BufferGeometry(), material));
const fail = (): never => {
  throw new Error("library broken");
};
const broken = {
  getMaterial: fail, createUniforms: fail, patchMaterialShader: fail, bevelBox: fail, canBevelDimensions: fail, applyWeightedNormals: fail,
} as unknown as MaterialsLibrary;
const empty = {
  getMaterial: () => null, createUniforms: () => ({}), patchMaterialShader: () => undefined,
  bevelBox: () => null, canBevelDimensions: () => true, applyWeightedNormals: () => undefined,
} as unknown as MaterialsLibrary;
const looks: Record<PartSurface, { color: number; emissive?: number; emissiveIntensity?: number }> = {
  carpaint: { color: 0xc9520f }, glass: { color: 0x1c2529 }, metal: { color: 0xffffff }, rubber: { color: 0x18191b },
  trim: { color: 0x2a2a2a }, emissive: { color: 0xb9bec4, emissive: 0xffffff, emissiveIntensity: 0.5 },
};

describe("cars materials adapter", () => {
  it("hands out patched private copies of the library paint", () => {
    const adapter = new MaterialsAdapter();
    const a = adapter.part("carpaint", { color: 0x1c4f8a, quality: "high" }) as THREE.MeshPhysicalMaterial;
    const b = adapter.part("carpaint", { color: 0x1c4f8a, quality: "high" });
    expect(adapter.source).toBe("library");
    expect(a).not.toBe(b);
    expect(a.isMeshPhysicalMaterial).toBe(true);
    expect(a.clearcoat).toBeGreaterThan(0.9);
    expect(a.userData.fxSurface).toBe("carpaint");
    expect(a.userData.fxUniforms).toBeDefined();
    expect(a.userData.fxUniforms).not.toBe(b.userData.fxUniforms);
    a.color.set(0xff0000);
    expect(b.color.getHex()).toBe(0x1c4f8a);
  });

  it("never asks for transmission, which would redraw the whole city", () => {
    const glass = new MaterialsAdapter().part("glass", { color: 0x1c2529, quality: "high", opacity: 0.66 });
    expect((glass as THREE.MeshPhysicalMaterial).transmission ?? 0).toBe(0);
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeCloseTo(0.66);
  });

  it.each([["missing", null], ["throwing", broken], ["empty", empty]] as const)("falls back to plain three.js when the library is %s", (_name, library) => {
    const adapter = new MaterialsAdapter(library);
    for (const surface of SURFACES) {
      const material = adapter.part(surface, { ...looks[surface], quality: "high" });
      expect(material.isMeshStandardMaterial, surface).toBe(true);
      expect(material.userData.fxSurface).toBeUndefined();
      expect(inferCarPart(material)).toBe(surface);
    }
    const box = adapter.box([0.3, 0.2, 0.1], 0.02, 2);
    expect(box.type).toBe("BoxGeometry");
    expect(adapter.source).toBe("fallback");
    expect(adapter.duplicate(adapter.part("trim", { color: 0x222222, quality: "low" })).isMeshStandardMaterial).toBe(true);
  });

  it("keeps library parts readable to the library's own part detection", () => {
    const adapter = new MaterialsAdapter();
    for (const surface of SURFACES) expect(inferCarPart(adapter.part(surface, { ...looks[surface], quality: "medium" }))).toBe(surface);
  });

  it("bevels thick boxes and leaves parts under 5.5 cm square", () => {
    const adapter = new MaterialsAdapter();
    const thick = adapter.box([0.3, 0.2, 0.1], 0.02, 2);
    const thin = adapter.box([0.3, 0.2, 0.012], 0.004, 2);
    expect(thick.getAttribute("position").count).toBeGreaterThan(24);
    expect(thin.type).toBe("BoxGeometry");
  });

  it("does not serialise shader uniforms while copying", () => {
    const adapter = new MaterialsAdapter();
    const source = adapter.part("trim", { color: 0x222222, quality: "high" });
    const spy = vi.fn(() => "x");
    source.userData.probe = { toJSON: spy };
    const copy = adapter.duplicate(source);
    expect(spy).not.toHaveBeenCalled();
    expect(source.userData.probe).toBeDefined();
    expect(copy.userData.fxSurface).toBe("trim");
  });
});
