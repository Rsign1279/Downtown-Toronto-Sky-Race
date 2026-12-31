import type * as THREE from "three";

/**
 * Hides objects that other modules own and keep writing `visible` on. While an object is veiled it reads as invisible,
 * writes are remembered, and lifting the veil puts the last written value back. That way no frame can show two sets of
 * lamps, whatever order the modules run in, and this module never overrules another module's own toggle.
 */
export class Veils {
  private wanted = new Map<THREE.Object3D, boolean>();

  hide(object: THREE.Object3D | null | undefined): void {
    if (!object || this.wanted.has(object)) return;
    const { wanted } = this;
    wanted.set(object, object.visible);
    Object.defineProperty(object, "visible", {
      configurable: true,
      enumerable: true,
      get: () => false,
      set: (on: boolean) => void wanted.set(object, on),
    });
  }

  /** Lets go of objects that have left the scene. */
  prune(): void {
    for (const object of this.wanted.keys()) if (!object.parent) this.release(object);
  }

  lift(): void {
    for (const object of [...this.wanted.keys()]) this.release(object);
  }

  get size(): number {
    return this.wanted.size;
  }

  private release(object: THREE.Object3D): void {
    const visible = this.wanted.get(object) ?? true;
    this.wanted.delete(object);
    Object.defineProperty(object, "visible", { configurable: true, enumerable: true, writable: true, value: visible });
  }
}

/**
 * Keeps a mesh on its own material. The materials module swaps every scene mesh onto a library copy whenever it
 * reapplies, which would turn painted steel into a dark mirror of the sky and drop the lens brightness map.
 */
export function pinMaterial(mesh: THREE.Mesh): void {
  const { material } = mesh;
  Object.defineProperty(mesh, "material", { configurable: true, enumerable: true, get: () => material, set: () => undefined });
}
