// The only file in this module that talks to the materials stream (PR #4, src/fx/materials).
// Paint, glass, metal, rubber, trim and emissive materials and all box bevels come from there.
// Every call falls back to plain three.js when the library throws or returns nothing.
import * as THREE from "three";
import { bevelBox, getMaterial } from "../materials";
import { applyWeightedNormals, canBevelDimensions } from "../materials/bevel";
import { createUniforms, patchMaterialShader } from "../materials/shader";
import type { Quality } from "./types";

export type PartSurface = "carpaint" | "glass" | "metal" | "rubber" | "trim" | "emissive";

export interface PartOptions {
  color: number | THREE.Color;
  quality: Quality;
  roughness?: number;
  opacity?: number;
  vertexColors?: boolean;
  emissive?: number;
  emissiveIntensity?: number;
}

/** The pieces of the library this module uses. Tests swap in broken ones to exercise the fallback. */
export interface MaterialsLibrary {
  getMaterial: typeof getMaterial;
  createUniforms: typeof createUniforms;
  patchMaterialShader: typeof patchMaterialShader;
  bevelBox: typeof bevelBox;
  canBevelDimensions: typeof canBevelDimensions;
  applyWeightedNormals: typeof applyWeightedNormals;
}

const PR4: MaterialsLibrary = { getMaterial, createUniforms, patchMaterialShader, bevelBox, canBevelDimensions, applyWeightedNormals };

/** Plain stand-ins. Metalness and roughness keep each part on the right side of the library's own part detection. */
const PLAIN: Record<PartSurface, { roughness: number; metalness: number }> = {
  carpaint: { roughness: 0.3, metalness: 0.18 },
  glass: { roughness: 0.07, metalness: 0.06 },
  metal: { roughness: 0.32, metalness: 0.86 },
  rubber: { roughness: 0.92, metalness: 0.03 },
  trim: { roughness: 0.52, metalness: 0.03 },
  emissive: { roughness: 0.35, metalness: 0.03 },
};

export class MaterialsAdapter {
  private fromLibrary = 0;
  private fromFallback = 0;

  constructor(private readonly lib: MaterialsLibrary | null = PR4) {}

  /** "library" when everything so far came from the materials stream. */
  get source(): "library" | "fallback" | "mixed" | "unused" {
    if (this.fromLibrary && this.fromFallback) return "mixed";
    return this.fromLibrary ? "library" : this.fromFallback ? "fallback" : "unused";
  }

  private attempt<T>(use: (lib: MaterialsLibrary) => T | null | undefined, plain: () => T): T {
    try {
      const made = this.lib ? use(this.lib) : null;
      if (made) {
        this.fromLibrary += 1;
        return made;
      }
    } catch {
      // Library missing or broken: use the plain version below.
    }
    this.fromFallback += 1;
    return plain();
  }

  /** A private copy of a library material, safe to edit and dispose. */
  part(surface: PartSurface, options: PartOptions): THREE.MeshStandardMaterial {
    const material = this.attempt(
      (lib) => {
        const source = lib.getMaterial(surface, { color: options.color, quality: options.quality, skipMaps: true });
        if (!source?.isMeshStandardMaterial) return null;
        return this.repatch(lib, source, surface);
      },
      () => {
        const made =
          surface === "carpaint" && options.quality !== "low"
            ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: 0.06 })
            : new THREE.MeshStandardMaterial();
        made.setValues(PLAIN[surface]);
        if (surface === "glass") made.transparent = true;
        return made;
      },
    );
    material.color.set(options.color);
    if (options.roughness !== undefined) material.roughness = options.roughness;
    if (options.opacity !== undefined) material.opacity = options.opacity;
    material.vertexColors = Boolean(options.vertexColors);
    if (options.emissive !== undefined) material.emissive.set(options.emissive);
    if (options.emissiveIntensity !== undefined) material.emissiveIntensity = options.emissiveIntensity;
    // Transmission would make three.js draw the whole city a second time.
    if ("transmission" in material) (material as THREE.MeshPhysicalMaterial).transmission = 0;
    return material;
  }

  /** Copies one of our materials and gives the copy its own wetness, snow and dirt uniforms. */
  duplicate(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    const surface = material.userData.fxSurface as string | undefined;
    if (!surface || !this.lib) return cloneBare(material);
    try {
      return this.repatch(this.lib, material, surface);
    } catch {
      return cloneBare(material);
    }
  }

  private repatch(lib: MaterialsLibrary, source: THREE.MeshStandardMaterial, surface: string): THREE.MeshStandardMaterial {
    const copy = cloneBare(source);
    lib.patchMaterialShader(copy, lib.createUniforms(), surface);
    return copy;
  }

  /** Box with library bevels, or a plain box for parts too thin to bevel. */
  box(size: [number, number, number], radius: number, segments: number): THREE.BufferGeometry {
    const [w, h, d] = size;
    return this.attempt(
      (lib) => (lib.canBevelDimensions(w, h, d) ? lib.bevelBox(w, h, d, radius, segments) : new THREE.BoxGeometry(w, h, d)),
      () => new THREE.BoxGeometry(w, h, d),
    );
  }

  /** Area weighted normals for a closed, convex shell such as a mirror housing. Returns false when unavailable. */
  weight(geometry: THREE.BufferGeometry): boolean {
    return this.attempt(
      (lib) => {
        lib.applyWeightedNormals(geometry);
        return { ok: true };
      },
      () => ({ ok: false }),
    ).ok;
  }
}

/** Material.copy runs userData through JSON, which would serialise textures held in the shader uniforms. */
function cloneBare(source: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const held = source.userData;
  source.userData = {};
  try {
    return source.clone();
  } finally {
    source.userData = held;
  }
}

export const adapter = new MaterialsAdapter();
