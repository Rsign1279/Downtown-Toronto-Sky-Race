import type * as THREE from "three";

export type LightingQuality = "low" | "medium" | "high";
export type LightingTimeOfDay = "morning" | "day" | "dusk" | "night";
export type LightingWeather = "dry" | "rain" | "snow";

export interface LightingContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: LightingQuality;
}

export interface LightingFrameState {
  timeOfDay: LightingTimeOfDay;
  weather: LightingWeather;
  wetness: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
}

export interface FxModule {
  id: string;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: LightingQuality): void;
  update(dt: number, state: LightingFrameState): void;
  preRender(): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export interface FeatureRuntime {
  setEnabled(on: boolean): void;
  setQuality(q: LightingQuality): void;
  update(dt: number, state: LightingFrameState, sunDirection: THREE.Vector3): void;
  preRender?(state: LightingFrameState): void;
  resize(w: number, h: number): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

export const LIGHTING_FEATURES = [
  { id: "shadows", label: "Soft shadows" },
  { id: "gi", label: "Global illumination" },
  { id: "reflections", label: "Planar reflections" },
  { id: "sky", label: "Sky and water" },
] as const;

export type LightingFeatureId = (typeof LIGHTING_FEATURES)[number]["id"];
