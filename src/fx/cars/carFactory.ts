// Where cars come from. Another module can take over the player's car here without touching anything else in this folder.
import type * as THREE from "three";
import type { CarView } from "../../render/carMesh";
import type { Wear } from "./layers";
import type { FxContext, FxState, Quality } from "./types";

/** One wheel in car space: metres, +x left, +y up, +z ahead, origin at the centre of gravity. Order: front right, front left, rear right, rear left. */
export interface WheelPose {
  position: THREE.Vector3;
  /** Turn about +y in radians. */
  steer: number;
  /** Roll about +x in radians. Turn first, then roll. */
  spin: number;
}

/** The street the car mirrors, for materials of your own. `map` is null while the reflections switch is off. */
export interface Reflection {
  map: THREE.Texture | null;
  /** Share of the map to use as diffuse light. */
  fill: number;
  /** Share of the map the layer under the clear coat mirrors. */
  base: number;
}

/** What a car needs to know each frame. Read it, do not keep or change it: the same object is filled in again next time. */
export interface CarFrame {
  state: FxState;
  /** Current body colour in linear space, already dulled by damage. */
  color: THREE.Color;
  /** Dirt, water and snow on the body, 0 to 1 each. */
  wear: Readonly<Wear>;
  /** The layered paint switch. */
  layeredPaint: boolean;
  /** Scratch strength. Drops while the surfaces stream draws its own. */
  scratches: number;
  wheels: readonly WheelPose[];
  /** Headlights, 0 to 1. */
  headlights: number;
  braking: boolean;
  damaged: boolean;
  /** The camera is inside the car. Glass and roof should be out of its way. */
  interior: boolean;
  /** Metres from the camera to the car. */
  distance: number;
  reflection: Reflection;
}

export interface CarOptions {
  /** The base car: `view.rig.def` has the sizes, `view.group` moves with the physics body. */
  view: CarView;
  /** Grid slot. The player is 0. */
  index: number;
  quality: Quality;
  ghost: boolean;
  /** Car space heights and axles in metres: road below the origin, front axle z, rear axle z. Fits `createLayeredPaint` as is. */
  frame: { ground: number; front: number; rear: number };
  /** The procedural car for this slot. Return it, wrap it, or ignore it. It is only built when called. */
  standard(): CarModel;
}

export interface CarModel {
  /** Added to the car's group by this module and removed again before `dispose`. */
  root: THREE.Object3D;
  update(dt: number, frame: CarFrame): void;
  dispose(): void;
}

/** Return null while the car is not ready, for example during loading, and the procedural one stands in. */
export type CarFactory = (ctx: FxContext, opts: CarOptions) => CarModel | null;

let override: CarFactory | null = null;
const watchers = new Set<() => void>();

/**
 * Replaces the player's car everywhere, null brings the procedural one back. Cars already on the road swap
 * at once, so a model that loads late can register, or register again, when it is ready.
 * Returns a function that undoes this registration and leaves any later one alone.
 */
export function setPlayerCarFactory(factory: CarFactory | null): () => void {
  override = factory;
  for (const swap of [...watchers]) swap();
  return () => {
    if (factory && override === factory) setPlayerCarFactory(null);
  };
}

/** Calls back after every change of the player's factory. Returns the way out. */
export function onPlayerCarFactory(swap: () => void): () => void {
  watchers.add(swap);
  return () => void watchers.delete(swap);
}

/** The one place the player's car is made. A broken override must not take the race down with it. */
export function createPlayerCar(ctx: FxContext, opts: CarOptions): CarModel {
  if (override) {
    try {
      const made = override(ctx, opts);
      if (made) return made;
    } catch (error) {
      console.warn("The player car override failed, using the procedural car.", error);
    }
  }
  return opts.standard();
}

/** The one place opponents and the ghost are made. No override reaches them. */
export function createTrafficCar(_ctx: FxContext, opts: CarOptions): CarModel {
  return opts.standard();
}
