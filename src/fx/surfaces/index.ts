/**
 * Surfaces FX Module
 * Provides procedural noise for snow breakup, dirt masks, puddle shapes,
 * wet patches, and ice patches.
 */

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
import { NOISE_BUDGETS, type NoiseQuality } from "./noise";

export type { FxModule, SurfacesContext, SurfacesFrameState, SurfacesQuality };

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
  const defaults: SurfacesToggle = { noise: true };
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
}

export function createModule(ctx: SurfacesContext): SurfacesModule {
  const toggles = loadToggles(storage());
  let quality: SurfacesQuality = ctx.quality;
  let overlays: SurfaceOverlays | null = null;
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

  const applyToggles = (): void => {
    if (overlays) {
      overlays.setEnabled(toggles.noise);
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
    },

    update(dt: number, state: SurfacesFrameState) {
      lastState = state;
      if (overlays && toggles.noise) {
        overlays.update(dt, state);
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
      const fx = host();
      if (fx.surfaces) delete fx.surfaces;
    },

    stats() {
      const budget = NOISE_BUDGETS[quality];
      return {
        enabled: toggles.noise,
        quality,
        octaves: budget.octaves,
        textureSize: budget.textureSize,
        wetness: lastState.wetness,
        snowCover: lastState.snowCover,
        snowOverlayVisible: overlays?.snow.visible ?? false,
        dirtOverlayVisible: overlays?.dirt.visible ?? false,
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
