import type * as THREE from "three";

export type SurfacesQuality = "low" | "medium" | "high";

export interface SurfacesContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: SurfacesQuality;
}

export interface SurfacesFrameState {
  timeOfDay: "day" | "dusk" | "night";
  weather: "dry" | "rain" | "snow";
  wetness: number;
  snowCover: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
}

export interface FxModule {
  id: string;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export interface FeatureRuntime {
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  resize(w: number, h: number): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

export interface SurfacesToggle {
  noise: boolean;
  normals: boolean;
  roughness: boolean;
  ao: boolean;
  layers: boolean;
  weatherPolish: boolean;
}

export const SURFACES_FEATURES = [
  { id: "noise", label: "Procedural noise" },
  { id: "normals", label: "Normal map detail" },
  { id: "roughness", label: "Roughness maps" },
  { id: "ao", label: "Ambient occlusion" },
  { id: "layers", label: "Layered materials" },
  { id: "weatherPolish", label: "Rain and snow polish" },
] as const;

export type SurfacesFeatureId = (typeof SURFACES_FEATURES)[number]["id"];
