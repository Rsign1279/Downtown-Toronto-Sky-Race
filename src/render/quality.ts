import type { GraphicsQuality } from "../game/storage";

export interface QualityBudget {
  pixelRatioCap: number;
  shadows: boolean;
  particles: number;
  streetLights: number;
  reflections: boolean;
  skidMarks: number;
  smoke: number;
  spray: number;
  antialias: boolean;
}

export function qualityBudget(quality: GraphicsQuality): QualityBudget {
  if (quality === "low") {
    return {
      pixelRatioCap: 1,
      shadows: false,
      particles: 0,
      streetLights: 0,
      reflections: false,
      skidMarks: 16,
      smoke: 0,
      spray: 0,
      antialias: false,
    };
  }
  if (quality === "medium") {
    return {
      pixelRatioCap: 1.25,
      shadows: false,
      particles: 180,
      streetLights: 3,
      reflections: true,
      skidMarks: 80,
      smoke: 36,
      spray: 40,
      antialias: true,
    };
  }
  return {
    pixelRatioCap: 1.75,
    shadows: true,
    particles: 460,
    streetLights: 6,
    reflections: true,
    skidMarks: 220,
    smoke: 80,
    spray: 90,
    antialias: true,
  };
}
