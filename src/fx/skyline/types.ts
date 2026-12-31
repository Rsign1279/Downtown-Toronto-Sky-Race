import type * as THREE from "three";

export type SkylineQuality = "low" | "medium" | "high";
export type TimeOfDay = "morning" | "day" | "dusk" | "night";
export type Weather = "dry" | "rain" | "snow";

export interface SkylineContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: SkylineQuality;
}

export interface SkylineState {
  timeOfDay: TimeOfDay;
  weather: Weather;
  wetness: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
}

export interface SkylineFeature {
  id: string;
  label: string;
}

export interface FxModule {
  id: string;
  features: SkylineFeature[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: SkylineQuality): void;
  update(dt: number, state: SkylineState): void;
  /** Restores the mirrored projection of a viewpoint after other modules have used the camera. */
  alignCamera(): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export interface SkylineBuilding {
  id: number;
  kind: string;
  height: number;
  pts: number[];
  lod?: "detail" | "far";
  name?: string;
}

export interface SkylineHero {
  id: number;
  name: string;
  kind: string;
  lat: number;
  lon: number;
  x: number;
  z: number;
  height: number;
}

export interface SkylineSite {
  id: number;
  name: string;
  x: number;
  z: number;
  height: number;
}

export interface SkylineCrane {
  id: number;
  x: number;
  z: number;
  height: number;
}

export interface SkylineData {
  source: {
    name: string;
    license: string;
    attribution: string;
    bbox: { south: number; north: number; west: number; east: number };
    surround: { south: number; north: number; west: number; east: number };
    origin: { lat: number; lon: number };
    projection: string;
  };
  buildings: SkylineBuilding[];
  parts?: Array<SkylineBuilding & { minHeight?: number }>;
  heightOverrides?: Record<string, number>;
  heroes: SkylineHero[];
  construction: SkylineSite[];
  cranes: SkylineCrane[];
}

export interface Viewpoint {
  id: string;
  label: string;
  frame: string;
  timeOfDay: TimeOfDay;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export type FacadeKind = "glass" | "condo" | "concrete" | "masonry" | "brick";
