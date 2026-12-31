import type * as THREE from "three";

export type Quality = "low" | "medium" | "high";

export interface FxState {
  timeOfDay: "day" | "dusk" | "night";
  weather: "dry" | "rain" | "snow";
  wetness: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
  /** Street lighting level the atmosphere asked for this frame, 0 to 1. Read from the base lamps when missing. */
  streetGlow?: number | undefined;
}

export interface FxContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: Quality;
}

export interface FxModule {
  id: string;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: Quality): void;
  update(dt: number, state: FxState): void;
  resize(w: number, h: number): void;
  dispose(): void;
}
