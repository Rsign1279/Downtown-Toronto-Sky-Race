import type { LightingQuality } from "./types";

export interface LightingBudget {
  cascades: number;
  shadowMapSize: number;
  pcss: boolean;
  localShadowLights: number;
  probeX: number;
  probeY: number;
  probeZ: number;
  reflectionScale: number;
  envSize: number;
  waterSegments: number;
  fogFar: number;
  cameraFar: number;
}

export function lightingBudget(quality: LightingQuality): LightingBudget {
  if (quality === "low") {
    return {
      cascades: 1,
      shadowMapSize: 512,
      pcss: false,
      localShadowLights: 0,
      probeX: 4,
      probeY: 2,
      probeZ: 4,
      reflectionScale: 0.25,
      envSize: 64,
      waterSegments: 24,
      fogFar: 4200,
      cameraFar: 9000,
    };
  }
  if (quality === "medium") {
    return {
      cascades: 2,
      shadowMapSize: 512,
      pcss: true,
      localShadowLights: 1,
      probeX: 6,
      probeY: 3,
      probeZ: 6,
      reflectionScale: 0.4,
      envSize: 128,
      waterSegments: 48,
      fogFar: 7000,
      cameraFar: 12000,
    };
  }
  return {
    cascades: 3,
    shadowMapSize: 1024,
    pcss: true,
    localShadowLights: 2,
    probeX: 8,
    probeY: 3,
    probeZ: 8,
    reflectionScale: 0.55,
    envSize: 256,
    waterSegments: 72,
    fogFar: 9800,
    cameraFar: 16000,
  };
}
