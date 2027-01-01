import type * as THREE from "three";

export type Quality = "low" | "medium" | "high";

export type Surface =
  | "asphalt"
  | "concrete"
  | "brick"
  | "stone"
  | "glass"
  | "metal"
  | "foliage"
  | "grass"
  | "water"
  | "snow"
  | "carpaint"
  | "rubber"
  | "skin"
  | "fabric"
  | "plastic"
  | "emissive"
  | "paint"
  | "carbon"
  | "trim"
  | "gravel"
  | "bronze";

export type FeatureId = "pbr" | "imperfections" | "sss" | "bevels";

export interface MaterialOpts {
  color?: number | THREE.Color;
  wetness?: number;
  snow?: number;
  dirt?: number;
  quality?: Quality;
  anisotropy?: number;
  thickness?: number;
  vertexColors?: boolean;
  map?: THREE.Texture | null;
  emissiveMap?: THREE.Texture | null;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  facade?: boolean;
  skipMaps?: boolean;
}

export interface PbrRange {
  albedoMin: number;
  albedoMax: number;
  metalnessMin: number;
  metalnessMax: number;
  roughnessMin: number;
  roughnessMax: number;
}

export interface FxState {
  timeOfDay: "morning" | "day" | "dusk" | "night";
  weather: "dry" | "rain" | "snow";
  wetness: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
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

export interface ShaderUniforms {
  uWetness: { value: number };
  uSnow: { value: number };
  uDirt: { value: number };
  uImperfection: { value: number };
  uSss: { value: number };
  uSssGate: { value: number };
  uSssReach: { value: number };
  uEdgeWear: { value: number };
  /** Height of a tree crown's middle, and 1 when the mesh is such a tree. */
  uCrown: { value: THREE.Vector2 };
  uThickness: { value: number };
  uFacadeGrime: { value: number };
  uDetailFade: { value: number };
  uTime: { value: number };
  uSurfaceKind: { value: number };
  uHasDetail: { value: number };
  uTileMeters: { value: number };
  uDetailMap: { value: THREE.Texture | null };
  /** 0 for a street, 1 for paint on a street, 2 for open paved ground. */
  uRoadKind: { value: number };
  uRoadGrain: { value: THREE.Texture | null };
  uRoadWear: { value: THREE.Texture | null };
  uRoadIron: { value: THREE.Texture | null };
}

export const SURFACE_KIND: Record<string, number> = {
  asphalt: 1,
  concrete: 2,
  brick: 3,
  stone: 4,
  glass: 5,
  metal: 6,
  foliage: 7,
  grass: 8,
  water: 9,
  snow: 10,
  carpaint: 11,
  rubber: 12,
  skin: 13,
  fabric: 14,
  plastic: 15,
  emissive: 16,
  paint: 17,
  carbon: 18,
  trim: 19,
  gravel: 20,
  bronze: 21,
};

export const TAGGED_SURFACES: readonly Surface[] = [
  "asphalt",
  "concrete",
  "brick",
  "stone",
  "glass",
  "metal",
  "foliage",
  "grass",
  "water",
  "snow",
  "carpaint",
  "rubber",
  "skin",
  "fabric",
  "plastic",
  "emissive",
];
