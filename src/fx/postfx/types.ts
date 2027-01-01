import type * as THREE from "three";

export type Quality = "low" | "medium" | "high";
export type TimeOfDay = "day" | "dusk" | "night";
export type Weather = "dry" | "rain" | "snow";
export type GradeLook = "natural" | "cinematic" | "vivid";
export type DofMode = "off" | "subtle" | "cinematic";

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

export interface FxState {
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
  update(dt: number, state: FxState): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export interface PostfxToggles {
  bloom: boolean;
  grading: boolean;
  dof: boolean;
  volumetrics: boolean;
  motionBlur: boolean;
  shutterAngle: number;
  look: GradeLook;
  dofMode: DofMode;
}

export interface PostfxStats {
  enabled: boolean;
  quality: Quality;
  bloom: boolean;
  grading: boolean;
  dof: boolean;
  volumetrics: boolean;
  motionBlur: boolean;
  shutterAngle: number;
  look: GradeLook;
  dofMode: DofMode;
  motionBlurStrength: number;
  motionBlurScale: number;
  motionBlurTaps: number;
  exposure: number;
  focusDistance: number;
  bloomMips: number;
  volumeSteps: number;
  lastFrameMs: number;
  hdr: boolean;
  samples: number;
  width: number;
  height: number;
}

export interface FrameTargets {
  color: THREE.WebGLRenderTarget;
  depth: THREE.DepthTexture;
  width: number;
  height: number;
}

export const FEATURES = [
  { id: "bloom", label: "Emissive bloom" },
  { id: "grading", label: "Color grading" },
  { id: "dof", label: "Depth of field" },
  { id: "motionBlur", label: "Motion blur" },
  { id: "volumetrics", label: "Volumetric light" },
] as const;

export const STORAGE_KEY = "toronto-fx-postfx";

export const DEFAULT_TOGGLES: PostfxToggles = {
  bloom: true,
  grading: true,
  dof: true,
  volumetrics: true,
  motionBlur: true,
  shutterAngle: 180,
  look: "cinematic",
  dofMode: "subtle",
};

export function qualityBudget(quality: Quality): {
  bloomMips: number;
  volumeScale: number;
  volumeSteps: number;
  lightCones: number;
  dofTaps: number;
  samples: number;
  exposureSize: number;
} {
  if (quality === "low") {
    return { bloomMips: 4, volumeScale: 0.35, volumeSteps: 12, lightCones: 2, dofTaps: 8, samples: 0, exposureSize: 32 };
  }
  if (quality === "medium") {
    return { bloomMips: 5, volumeScale: 0.5, volumeSteps: 20, lightCones: 4, dofTaps: 12, samples: 2, exposureSize: 48 };
  }
  return { bloomMips: 6, volumeScale: 0.5, volumeSteps: 28, lightCones: 8, dofTaps: 16, samples: 4, exposureSize: 64 };
}
