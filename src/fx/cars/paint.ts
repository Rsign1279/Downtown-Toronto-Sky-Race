// The layered car paint as a material of its own, for cars built outside this folder.
import * as THREE from "three";
import type { CarFrame, Reflection } from "./carFactory";
import { tameFill } from "./env";
import { CLEAN, FINISHES, PaintLayers, SCRATCH, type Finish, type FinishSpec, type LayerPart, type Wear } from "./layers";
import { adapter } from "./materialsAdapter";
import type { Quality } from "./types";

/** How strongly the clear coat mirrors the street. */
export const PAINT_MIRROR = 0.78;

export interface LayeredPaintOptions {
  /** Default "high". "low" keeps base coat, dirt and snow, and drops flake, scratches, peel and rain. */
  quality?: Quality;
  /** A named finish, or your own flake, pearl and flop, 0 to 1 each. Default "metallic". */
  finish?: Finish | FinishSpec;
  /** Metres in car space: road below the origin, front axle z, rear axle z. Places dirt and spray. `CarOptions.frame` fits. */
  frame?: { ground: number; front: number; rear: number };
  /** Starting dirt, water and snow, 0 to 1 each. Default is a clean, dry car. */
  wear?: Partial<Wear>;
  /** Scratch strength, 0 to 1. Default 1. */
  scratches?: number;
  /**
   * From the mesh's own space to car space (metres, +y up, +z ahead). Needed when the glb node is moved,
   * turned, scaled or quantized. One material then fits only meshes with that same transform.
   */
  space?: THREE.Matrix4;
  /** Reflection map to start with. Default none, which leaves the paint to `scene.environment`. */
  reflection?: Reflection;
}

export interface PaintControls {
  /** One call per frame inside a `CarModel.update`: colour, wear, switch, scratches, reflections, and moving water. */
  follow(dt: number, frame: CarFrame): void;
  /** The same by hand. Values are clamped to 0 to 1, anything that is not a number is ignored. */
  setWear(wear: Partial<Wear>): void;
  setScratches(strength: number): void;
  setReflection(reflection: Reflection): void;
  /** Off, the plain clear coat paint shows. */
  setEnabled(on: boolean): void;
  /** Moves rain down the panels and back along the sides. */
  update(dt: number, speedKmh: number): void;
  /** Puts the same dirt, rain and snow on another material of this car. Dispose that material yourself. */
  extend(material: THREE.MeshStandardMaterial, part: Exclude<LayerPart, "paint">): void;
}

export type LayeredPaint = THREE.MeshStandardMaterial & { readonly coat: PaintControls };

/**
 * The materials module hands CPU renderers its low preset paint, whose coat is too thin and rough to mirror
 * anything. The finish is set here so the same lacquer shows everywhere.
 */
export function lacquer(paint: THREE.MeshPhysicalMaterial): void {
  paint.clearcoat = 1;
  paint.clearcoatRoughness = 0.04;
  paint.roughness = 0.34;
  paint.metalness = 0.24;
}

/**
 * Clear coat over a metallic, pearl or solid base, with flake, orange peel, scratches, road dirt, rain and snow on
 * flat panels. Returns an ordinary three.js material with `coat` to drive it. Do not clone it, call this again:
 * a clone would lose the controls. `dispose()` also gives back the shared pattern texture.
 */
export function createLayeredPaint(color: THREE.ColorRepresentation, options: LayeredPaintOptions = {}): LayeredPaint {
  const quality = options.quality ?? "high";
  const paint = adapter.part("carpaint", { color: new THREE.Color(color), quality });
  if ((paint as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) lacquer(paint as THREE.MeshPhysicalMaterial);
  const levels = { fill: { value: 1 }, base: { value: 1 } };
  tameFill(paint, levels);

  const finish = typeof options.finish === "object" ? options.finish : FINISHES[options.finish ?? "metallic"];
  const layers = new PaintLayers(quality);
  const uniforms = layers.uniforms(finish, options.frame ?? { ground: 0.36, front: 1.3, rear: -1.35 });
  if (options.space) uniforms.uCarSpace = { value: options.space.clone() };
  layers.apply(paint, "paint", uniforms);

  const wear = uniforms.uCarWear.value;
  const share = (value: unknown, now: number): number => (typeof value === "number" && Number.isFinite(value) ? THREE.MathUtils.clamp(value, 0, 1) : now);
  const coat: PaintControls = {
    follow(dt, frame) {
      paint.color.copy(frame.color);
      coat.setWear(frame.wear);
      coat.setScratches(frame.scratches);
      coat.setEnabled(frame.layeredPaint);
      coat.setReflection(frame.reflection);
      coat.update(dt, frame.state.speedKmh);
    },
    setWear({ dirt, rain, snow }) {
      wear.set(share(dirt, wear.x), share(rain, wear.y), share(snow, wear.z), wear.w);
    },
    setScratches(strength) {
      uniforms.uCarFinish.value.w = share(strength, uniforms.uCarFinish.value.w);
    },
    setReflection({ map, fill, base }) {
      levels.fill.value = fill;
      levels.base.value = base;
      if (paint.envMap === map) return;
      // Going from no map to one changes the shader, a new map alone does not.
      if (Boolean(paint.envMap) !== Boolean(map)) paint.needsUpdate = true;
      paint.envMap = map;
      paint.envMapIntensity = map ? PAINT_MIRROR : 1;
    },
    setEnabled: (on) => layers.enable(on),
    update(dt, speedKmh) {
      if (!(dt > 0) || !Number.isFinite(dt + speedKmh)) return;
      layers.tick(dt);
      wear.w = Math.min(1, Math.max(0, speedKmh) / 200);
      uniforms.uCarFlow.value = (uniforms.uCarFlow.value + wear.w * dt * 0.8) % 1;
    },
    extend: (material, part) => layers.apply(material, part, uniforms),
  };
  coat.setWear({ dirt: CLEAN, rain: 0, snow: 0 });
  coat.setWear(options.wear ?? {});
  coat.setScratches(options.scratches ?? SCRATCH.full);
  if (options.reflection) coat.setReflection(options.reflection);

  const free = (): void => {
    paint.removeEventListener("dispose", free);
    layers.dispose();
  };
  paint.addEventListener("dispose", free);
  return Object.defineProperty(paint, "coat", { value: coat }) as LayeredPaint;
}

/**
 * The materials stream replaces every car paint in the scene with its own copy, which would strip the layers.
 * It leaves the original in `fxOriginalMaterial`, so layered paint is put back from there.
 */
export function keepLayeredPaint(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    const original = mesh.userData.fxOriginalMaterial as (THREE.Material & { coat?: PaintControls }) | undefined;
    if (mesh.isMesh && original?.coat && mesh.material !== original) mesh.material = original;
  });
}
