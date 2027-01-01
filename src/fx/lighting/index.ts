import * as THREE from "three";
import { createFog } from "./fog";
import { createGi, evaluateCornellBleed, enclosedDarkerThanOpen } from "./gi";
import { skyLookFor } from "./look";
import { mountLightingPanel, syncLightingPanel, unmountLightingPanel } from "./panel";
import { loadToggles, saveToggles, type LightingToggles } from "./persist";
import { createReflections, reflectionMarkerError } from "./reflections";
import { createShadows } from "./shadows";
import { createSky } from "./sky";
import { sunDirectionFor } from "./sun";
import {
  LIGHTING_FEATURES,
  type FeatureRuntime,
  type FxModule,
  type LightingContext,
  type LightingFeatureId,
  type LightingFrameState,
  type LightingQuality,
} from "./types";
import { createWater } from "./water";

export type { FxModule, LightingContext, LightingFrameState, LightingQuality };

export interface LightingModule extends FxModule {
  preRender(): void;
}

interface FxHost {
  lighting?: LightingApi;
}

interface LightingApi {
  features: LightingToggles;
  setEnabled: (id: string, on: boolean) => void;
  stats: () => Record<string, unknown>;
  cornell: () => ReturnType<typeof evaluateCornellBleed>;
  occlusion: () => ReturnType<typeof enclosedDarkerThanOpen>;
  reflectionError: () => number;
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

export function createModule(ctx: LightingContext): LightingModule {
  const toggles = loadToggles(storage());
  let quality = ctx.quality;
  let lastState: LightingFrameState = {
    timeOfDay: "day",
    weather: "dry",
    wetness: 0,
    cameraMode: "chase",
    speedKmh: 0,
    inReplay: false,
    inMenu: true,
  };

  const shadows = createShadows(ctx);
  const gi = createGi(ctx);
  const reflections = createReflections(ctx);
  const sky = createSky(ctx);
  const water = createWater(ctx);
  const fog = createFog(ctx);

  const runtimes: Record<LightingFeatureId, FeatureRuntime[]> = {
    shadows: [shadows],
    gi: [gi],
    reflections: [reflections],
    sky: [sky, water, fog],
  };

  const applyToggles = (): void => {
    for (const feature of LIGHTING_FEATURES) {
      for (const runtime of runtimes[feature.id]) runtime.setEnabled(toggles[feature.id]);
    }
    saveToggles(storage(), toggles);
    syncLightingPanel(toggles);
  };

  const module: LightingModule = {
    id: "lighting",
    features: LIGHTING_FEATURES.map((feature) => ({ id: feature.id, label: feature.label })),
    setEnabled(featureId, on) {
      if (!(featureId in toggles)) return;
      toggles[featureId as LightingFeatureId] = on;
      applyToggles();
    },
    setQuality(q) {
      quality = q;
      ctx.quality = q;
      for (const feature of LIGHTING_FEATURES) {
        for (const runtime of runtimes[feature.id]) runtime.setQuality(q);
      }
    },
    update(dt, state) {
      lastState = state;
      const dir = sunDirectionFor(state.timeOfDay);
      const sunDirection = new THREE.Vector3(dir.x, dir.y, dir.z);
      for (const feature of LIGHTING_FEATURES) {
        if (!toggles[feature.id] && feature.id !== "shadows") continue;
        for (const runtime of runtimes[feature.id]) runtime.update(dt, state, sunDirection);
      }
    },
    preRender() {
      // The shadow pass sets a daytime level each frame, which must not light a scene with the sky off.
      if (ctx.scene.userData.environmentMuted) ctx.scene.environmentIntensity = 0;
      // Ambient balance belongs to the scene, not to the shadow toggle.
      // It is set before the mirror pass so reflections match the main view.
      if (!lastState.inMenu) {
        const look = skyLookFor(lastState.timeOfDay, lastState.weather);
        ctx.hemi.color.setHex(look.hemiSky);
        ctx.hemi.groundColor.setHex(look.hemiGround);
        // Without the sky map, the flat light has to carry what that map gave the shade.
        ctx.hemi.intensity = ctx.scene.userData.environmentMuted ? look.hemi * 2.2 : look.hemi;
        ctx.scene.environmentIntensity = Math.min(ctx.scene.environmentIntensity, look.environment);
      }
      for (const feature of LIGHTING_FEATURES) {
        if (!toggles[feature.id]) continue;
        for (const runtime of runtimes[feature.id]) runtime.preRender?.(lastState);
      }
    },
    resize(w, h) {
      for (const feature of LIGHTING_FEATURES) {
        for (const runtime of runtimes[feature.id]) runtime.resize(w, h);
      }
    },
    dispose() {
      for (const feature of LIGHTING_FEATURES) {
        for (const runtime of runtimes[feature.id]) runtime.dispose();
      }
      unmountLightingPanel();
      const fx = host();
      if (fx.lighting) delete fx.lighting;
    },
  };

  applyToggles();
  module.setQuality(quality);
  mountLightingPanel(toggles, (id, on) => module.setEnabled(id, on));

  const api: LightingApi = {
    get features() {
      return { ...toggles };
    },
    setEnabled: (id, on) => module.setEnabled(id, on),
    stats: () => ({
      quality,
      shadows: shadows.stats(),
      gi: gi.stats(),
      reflections: reflections.stats(),
      sky: sky.stats(),
      water: water.stats(),
      fog: fog.stats(),
    }),
    cornell: () => evaluateCornellBleed(),
    occlusion: () => enclosedDarkerThanOpen(),
    reflectionError: () => reflectionMarkerError(),
  };
  host().lighting = api;
  return module;
}
