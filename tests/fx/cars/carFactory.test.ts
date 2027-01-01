import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createLayeredPaint, createModule, setPlayerCarFactory, type CarFactory, type CarFrame, type CarsModule } from "../../../src/fx/cars";
import type { FxContext, FxState } from "../../../src/fx/cars/types";
import { applyMaterials } from "../../../src/fx/materials/apply";
import { createCarView, type CarView } from "../../../src/render/carMesh";
import { CARS } from "../../../src/sim/cars";

const state = (over: Partial<FxState> = {}): FxState => ({
  timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false, ...over,
});
const open: CarsModule[] = [];

function setup() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, -6);
  const views: CarView[] = CARS.map((def, i) => createCarView(def, i === 0));
  views.forEach((view, i) => {
    view.group.position.set(i * 3, 0.36, 0);
    scene.add(view.group);
  });
  const ghost = createCarView(CARS[0]!);
  scene.add(ghost.group);
  const module = createModule({ THREE, scene, camera, renderer: null, sun: null, hemi: null, city: null, quality: "high" } as unknown as FxContext);
  open.push(module);
  const attach = (): void => module.attach(views, ghost);
  return { scene, camera, views, ghost, module, attach };
}

/** A stand-in for a loaded model. Records what the cars module does with it. */
function hero() {
  const frames: CarFrame[] = [];
  const made: THREE.Group[] = [];
  const disposed = vi.fn();
  const factory = vi.fn<CarFactory>(() => {
    const root = new THREE.Group();
    root.name = "hero";
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 1, 4.4), new THREE.MeshStandardMaterial()));
    made.push(root);
    return { root, update: (_dt, frame) => void frames.push({ ...frame }), dispose: disposed };
  });
  return { factory, frames, made, disposed };
}

const has = (view: CarView, name: string): boolean => Boolean(view.group.getObjectByName(name));

beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined }));
afterEach(() => {
  setPlayerCarFactory(null);
  while (open.length) open.pop()!.dispose();
  vi.unstubAllGlobals();
});

describe("car factories", () => {
  it("builds every car procedurally until someone registers an override", () => {
    const { module, attach } = setup();
    attach();
    expect(module.stats().cars).toHaveLength(CARS.length + 1);
    expect(module.stats().cars.every((car) => car.procedural && car.parts.length > 10)).toBe(true);
  });

  it("swaps only the player's car", () => {
    const { views, ghost, module, attach } = setup();
    const { factory, made } = hero();
    setPlayerCarFactory(factory);
    attach();
    module.update(1 / 60, state());

    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls[0]![1]).toMatchObject({ index: 0, ghost: false, quality: "high", view: views[0] });
    expect(views.map((view) => has(view, "hero"))).toEqual(views.map((_, i) => i === 0));
    expect(views.map((view) => has(view, "fx-car-high"))).toEqual(views.map((_, i) => i !== 0));
    expect(has(ghost, "hero")).toBe(false);
    expect(module.stats().cars.map((car) => car.procedural)).toEqual([false, ...CARS.slice(1).map(() => true), true]);
    expect(module.stats().cars[0]).toMatchObject({ triangles: 12 + 2, lod: "high" });
    // The box car underneath stays hidden, and the switch still brings it back.
    const base = views[0]!.rig.damagePanel;
    expect(base.layers.mask).toBe(0);
    module.setEnabled("bodies", false);
    expect(base.layers.mask).toBe(1);
    expect(made[0]!.parent!.visible).toBe(false);
  });

  it("swaps a car that is already on the road, and back, without touching the others", () => {
    const { views, module, attach } = setup();
    attach();
    module.setWear({ dirt: 0.6 }, 0);
    const others = views.slice(1).map((view) => view.group.getObjectByName("fx-car"));
    const { factory, disposed } = hero();
    const undo = setPlayerCarFactory(factory);
    expect(has(views[0]!, "hero")).toBe(true);
    expect(has(views[0]!, "fx-car-high")).toBe(false);
    expect(module.stats().cars[0]!.wear.dirt).toBe(0.6);
    undo();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(has(views[0]!, "hero")).toBe(false);
    expect(has(views[0]!, "fx-car-high")).toBe(true);
    expect(module.stats().cars[0]!.procedural).toBe(true);
    expect(views.slice(1).map((view) => view.group.getObjectByName("fx-car"))).toEqual(others);
  });

  it("undoes its own registration only", () => {
    const { views, attach } = setup();
    attach();
    const undo = setPlayerCarFactory(hero().factory);
    const second = hero();
    setPlayerCarFactory(second.factory);
    undo();
    expect(second.made[0]!.parent).not.toBeNull();
    expect(has(views[0]!, "hero")).toBe(true);
  });

  it("stands the procedural car in while the override is not ready or fails", () => {
    const { module, attach } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setPlayerCarFactory(() => null);
    attach();
    expect(module.stats().cars[0]!.procedural).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    setPlayerCarFactory(() => {
      throw new Error("no model");
    });
    expect(module.stats().cars[0]!.procedural).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("lets an override wrap the procedural car", () => {
    const { views, module, attach } = setup();
    setPlayerCarFactory((_ctx, opts) => {
      const inner = opts.standard();
      const root = new THREE.Group();
      root.name = "wrapped";
      root.add(inner.root);
      return { root, update: inner.update, dispose: inner.dispose };
    });
    attach();
    module.update(1 / 60, state());
    expect(has(views[0]!, "wrapped") && has(views[0]!, "fx-car-high")).toBe(true);
    expect(module.stats().cars[0]!.parts.length).toBeGreaterThan(10);
    setPlayerCarFactory(null);
    expect(has(views[0]!, "wrapped")).toBe(false);
  });

  it("tells the model everything it needs each frame", () => {
    const { camera, views, module, attach } = setup();
    const { factory, frames } = hero();
    setPlayerCarFactory(factory);
    attach();
    views[0]!.rig.lights = { headlight: 1, braking: true };
    views[0]!.rig.wheels[0]!.rotation.set(0.7, 0.2, 0);
    module.setWear({ dirt: 0.5, rain: 0.25, snow: 0 }, 0);
    module.update(0, state());
    const seen = frames.at(-1)!;
    expect(seen).toMatchObject({ headlights: 1, braking: true, interior: false, layeredPaint: true, damaged: false, scratches: 1 });
    expect(seen.wear.dirt).toBeCloseTo(0.5);
    expect(seen.color.getHex()).toBe(CARS[0]!.paint);
    expect(seen.wheels).toHaveLength(4);
    expect(seen.wheels[0]).toMatchObject({ spin: 0.7, steer: 0.2 });
    expect(seen.wheels[0]!.position.x).toBeLessThan(0);
    expect(seen.wheels[1]!.position.x).toBeGreaterThan(0);
    expect(seen.wheels[0]!.position.z).toBeGreaterThan(seen.wheels[2]!.position.z);
    camera.position.copy(views[0]!.group.position).add(new THREE.Vector3(0, 0.6, 0.15));
    module.update(0, state({ cameraMode: "cockpit" }));
    expect(frames.at(-1)!.interior).toBe(true);
  });

  it("drops the model with the module and stops listening", () => {
    const { module, attach } = setup();
    const { factory, disposed } = hero();
    setPlayerCarFactory(factory);
    attach();
    module.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
    setPlayerCarFactory(null);
    setPlayerCarFactory(factory);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("gives layered paint back to the model after the materials stream has swapped it", () => {
    const { scene, camera, module, attach } = setup();
    const paint = createLayeredPaint(0xff0000);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1, 4.4), paint);
    mesh.userData = { kind: "car", surface: "carpaint" };
    setPlayerCarFactory(() => ({ root: mesh, update: (dt, frame) => paint.coat.follow(dt, frame), dispose: () => paint.dispose() }));
    attach();
    applyMaterials(scene, "high", camera, { pbr: true, imperfections: true, sss: false, bevels: false });
    expect(mesh.material).not.toBe(paint);
    module.update(1 / 60, state());
    expect(mesh.material).toBe(paint);
    expect(paint.color.getHex()).toBe(CARS[0]!.paint);
  });
});
