import type * as THREE from "three";

export type Quality = "low" | "medium" | "high";
export type TimeOfDay = "day" | "dusk" | "night";
export type Weather = "dry" | "rain" | "snow";

export interface DressingContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.Camera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: Quality;
}

export interface DressingState {
  timeOfDay: TimeOfDay;
  weather: Weather;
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
  setQuality(q: Quality): void;
  update(dt: number, state: DressingState): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  variant: number;
  tint: number;
}

export interface DressingStats {
  instances: number;
  visibleInstances: number;
  drawCalls: number;
  chunks: number;
  visibleChunks: number;
  triangles: number;
  /** Instances at each level of detail, all zero while the levels are off. */
  lod: { near: number; mid: number; impostor: number };
  hash: string;
}

export const DRESSING_SEED = 0xd2e5516;

export const VISUAL_BOUNDS = {
  minX: -2100,
  maxX: 1850,
  minZ: -1780,
  maxZ: 2200,
};

export const FEATURES = [
  { id: "instancing", label: "Street props" },
  { id: "streets", label: "Street detail" },
  { id: "vegetation", label: "Trees and parks" },
  { id: "rail", label: "Rail corridor" },
  { id: "waterfront", label: "Waterfront" },
  { id: "traffic", label: "Ambient traffic" },
  { id: "lod", label: "Detail levels and impostors" },
] as const;

export type FeatureId = (typeof FEATURES)[number]["id"];
