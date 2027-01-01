/**
 * Surfaces FX Module
 * Provides procedural noise for snow breakup, dirt masks, puddle shapes,
 * wet patches, and ice patches, plus normal map detail for tire tracks,
 * asphalt relief, and mud depth.
 */

import * as THREE from "three";
import type {
  FxModule,
  SurfacesContext,
  SurfacesFeatureId,
  SurfacesFrameState,
  SurfacesQuality,
  SurfacesToggle,
} from "./types";
import { SURFACES_FEATURES } from "./types";
import { createSurfaceOverlays, type SurfaceOverlays } from "./overlays";
import { NOISE_BUDGETS } from "./noise";
import {
  createNormalDetailSystem,
  type NormalDetailSystem,
  type VehicleTrackData,
} from "./normals";
import {
  createRoughnessSystem,
  type RoughnessSystem,
} from "./roughness";

export type { FxModule, SurfacesContext, SurfacesFrameState, SurfacesQuality };
export type { VehicleTrackData } from "./normals";

const STORAGE_KEY = "toronto-fx-surfaces";

interface FxHost {
  surfaces?: SurfacesApi;
}

interface SurfacesApi {
  features: SurfacesToggle;
  setEnabled: (id: string, on: boolean) => void;
  toggles: () => SurfacesToggle;
  stats: () => Record<string, unknown>;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function host(): FxHost {
  const root = window as unknown as { __fx?: FxHost };
  if (!root.__fx) root.__fx = {};
  return root.__fx;
}

function loadToggles(store: Storage | null): SurfacesToggle {
  const defaults: SurfacesToggle = { noise: true, normals: true, roughness: true };
  if (!store) return defaults;
  try {
    const saved = store.getItem(STORAGE_KEY);
    if (!saved) return defaults;
    const parsed = JSON.parse(saved) as Partial<SurfacesToggle>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function saveToggles(store: Storage | null, toggles: SurfacesToggle): void {
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    // Storage full or blocked
  }
}

export interface SurfacesModule extends FxModule {
  stats(): Record<string, unknown>;
  stampWheels(vehicles: VehicleTrackData[]): void;
}

export function createModule(ctx: SurfacesContext): SurfacesModule {
  const toggles = loadToggles(storage());
  let quality: SurfacesQuality = ctx.quality;
  let overlays: SurfaceOverlays | null = null;
  let normalDetail: NormalDetailSystem | null = null;
  let roughnessSystem: RoughnessSystem | null = null;
  const cameraPos = new THREE.Vector3();
  let lastState: SurfacesFrameState = {
    timeOfDay: "day",
    weather: "dry",
    wetness: 0,
    snowCover: 0,
    cameraMode: "chase",
    speedKmh: 0,
    inReplay: false,
    inMenu: true,
  };

  // Create overlays
  overlays = createSurfaceOverlays(ctx);

  // Create normal detail system
  normalDetail = createNormalDetailSystem(ctx);

  // Create roughness system
  roughnessSystem = createRoughnessSystem(ctx);

  const applyToggles = (): void => {
    if (overlays) {
      overlays.setEnabled(toggles.noise);
    }
    if (normalDetail) {
      normalDetail.setEnabled(toggles.normals);
    }
    if (roughnessSystem) {
      roughnessSystem.setEnabled(toggles.roughness);
    }
    saveToggles(storage(), toggles);
  };

  const module: SurfacesModule = {
    id: "surfaces",
    features: SURFACES_FEATURES.map((f) => ({ id: f.id, label: f.label })),

    setEnabled(featureId: string, on: boolean) {
      if (!(featureId in toggles)) return;
      toggles[featureId as SurfacesFeatureId] = on;
      applyToggles();
    },

    setQuality(q: SurfacesQuality) {
      quality = q;
      ctx.quality = q;
      if (overlays) {
        overlays.setQuality(q);
      }
      if (normalDetail) {
        normalDetail.setQuality(q);
      }
      if (roughnessSystem) {
        roughnessSystem.setQuality(q);
      }
    },

    update(dt: number, state: SurfacesFrameState) {
      lastState = state;
      ctx.camera.getWorldPosition(cameraPos);
      if (overlays && toggles.noise) {
        overlays.update(dt, state);
      }
      if (normalDetail && toggles.normals) {
        normalDetail.update(dt, state, cameraPos);
      }
      if (roughnessSystem && toggles.roughness) {
        roughnessSystem.update(dt, state);
      }
    },

    stampWheels(vehicles: VehicleTrackData[]) {
      if (normalDetail && toggles.normals) {
        normalDetail.stampWheels(vehicles, lastState.snowCover);
      }
    },

    resize(_w: number, _h: number) {
      // Overlays don't need resize handling
    },

    dispose() {
      if (overlays) {
        overlays.dispose();
        overlays = null;
      }
      if (normalDetail) {
        normalDetail.dispose();
        normalDetail = null;
      }
      if (roughnessSystem) {
        roughnessSystem.dispose();
        roughnessSystem = null;
      }
      const fx = host();
      if (fx.surfaces) delete fx.surfaces;
    },

    stats() {
      const budget = NOISE_BUDGETS[quality];
      const normalStats = normalDetail?.stats() ?? {};
      const roughnessStats = roughnessSystem?.stats() ?? {};
      return {
        enabled: toggles.noise,
        normalsEnabled: toggles.normals,
        roughnessEnabled: toggles.roughness,
        quality,
        octaves: budget.octaves,
        textureSize: budget.textureSize,
        wetness: lastState.wetness,
        snowCover: lastState.snowCover,
        snowOverlayVisible: overlays?.snow.visible ?? false,
        dirtOverlayVisible: overlays?.dirt.visible ?? false,
        ...normalStats,
        ...roughnessStats,
      };
    },
  };

  // Apply initial state
  applyToggles();
  module.setQuality(quality);

  // Expose API at window.__fx.surfaces
  const api: SurfacesApi = {
    get features() {
      return { ...toggles };
    },
    setEnabled: (id, on) => module.setEnabled(id, on),
    toggles: () => ({ ...toggles }),
    stats: () => module.stats(),
  };
  host().surfaces = api;

  return module;
}

// Re-export noise functions for other modules
export * from "./noise";
export * from "./masks";
export { getNoiseGlsl, NOISE_GLSL_FULL, NOISE_GLSL_MEDIUM, NOISE_GLSL_LOW } from "./noise.glsl";
export {
  TrackRingBuffer,
  TRACK_BUFFER_SIZES,
  DETAIL_STRENGTHS,
  asphaltCrackDepth,
  asphaltPatchEdge,
  manholeRim,
  aggregateDetail,
  mudRutDepth,
  vehicleToTrackData,
  type WheelContact,
} from "./normals";
export {
  ROUGHNESS_VALUES,
  ROUGHNESS_GLSL,
  iceRoughness,
  wetRoughness,
  snowRoughness,
  dryAsphaltRoughness,
  roadMarkingMask,
  rubberDepositMask,
  getRoughnessAt,
  createRoughnessSystem,
  type RoughnessSystem,
  type RoughnessOptions,
} from "./roughness";
