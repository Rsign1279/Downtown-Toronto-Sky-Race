import type * as THREE from "three";

export type ParticlesQuality = "low" | "medium" | "high";

export interface ParticlesContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  city: THREE.Group | null;
  quality: ParticlesQuality;
}

export interface ParticlesFrameState {
  timeOfDay: "day" | "dusk" | "night";
  weather: "dry" | "rain" | "snow";
  wetness: number;
  snowCover: number;
  cameraMode: string;
  speedKmh: number;
  inReplay: boolean;
  inMenu: boolean;
}

export interface ParticlesToggle {
  wheelSpray: boolean;
  weatherParticles: boolean;
}

export const PARTICLES_FEATURES = [
  { id: "wheelSpray", label: "Wheel spray" },
  { id: "weatherParticles", label: "Weather particles" },
] as const;

export type ParticlesFeatureId = (typeof PARTICLES_FEATURES)[number]["id"];

export const PARTICLE_CAPS = {
  low: 1000,
  medium: 4000,
  high: 10000,
} as const;
