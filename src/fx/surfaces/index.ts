/**
 * Surfaces FX Module
 * Procedural noise, normal detail, roughness, ambient occlusion, layered
 * materials, and rain/snow polish for Downtown Toronto.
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
import { clipOverlayGeometry } from "./overlayGeom";
import { createMaskBake, type MaskBake } from "./maskBake";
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
import { createOcclusionSystem, type OcclusionSystem } from "./occlusion";
import { createLayerSystem, type LayerSystem } from "./layers";
import { createWeatherPolishSystem, mapWeatherState, smoothWeather, type WeatherPolishSystem } from "./weather";
import {
  mountSurfacesPanel,
  syncSurfacesPanel,
  unmountSurfacesPanel,
  updateSurfacesWeatherReadout,
} from "./panel";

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

function defaultToggles(): SurfacesToggle {
  return {
    noise: true,
    normals: true,
    roughness: true,
    ao: true,
    layers: true,
    weatherPolish: true,
  };
}

function loadToggles(store: Storage | null): SurfacesToggle {
  const defaults = defaultToggles();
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

function normalizeTimeOfDay(value: string): SurfacesFrameState["timeOfDay"] {
  if (value === "dusk" || value === "night") return value;
  return "day";
}

export interface SurfacesModule extends FxModule {
  stats(): Record<string, unknown>;
  stampWheels(vehicles: VehicleTrackData[]): void;
}

export function createModule(ctx: SurfacesContext): SurfacesModule {
  const toggles = loadToggles(storage());
  let quality: SurfacesQuality = ctx.quality;
  let overlays: SurfaceOverlays | null = createSurfaceOverlays(ctx);
  let normalDetail: NormalDetailSystem | null = createNormalDetailSystem(ctx);
  let roughnessSystem: RoughnessSystem | null = createRoughnessSystem(ctx);
  let occlusion: OcclusionSystem | null = createOcclusionSystem(ctx);
  let layers: LayerSystem | null = createLayerSystem(ctx);
  let weatherPolish: WeatherPolishSystem | null = createWeatherPolishSystem(ctx);
  const maskBake: MaskBake = createMaskBake(ctx);
  const cameraPos = new THREE.Vector3();
  let smoothWetness = 0;
  let smoothSnow = 0;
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

  const applyToggles = (): void => {
    overlays?.setEnabled(toggles.noise);
    normalDetail?.setEnabled(toggles.normals);
    roughnessSystem?.setEnabled(toggles.roughness);
    occlusion?.setEnabled(toggles.ao);
    layers?.setEnabled(toggles.layers);
    weatherPolish?.setEnabled(toggles.weatherPolish);
    saveToggles(storage(), toggles);
    syncSurfacesPanel(toggles);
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
      overlays?.setQuality(q);
      normalDetail?.setQuality(q);
      roughnessSystem?.setQuality(q);
      occlusion?.setQuality(q);
      layers?.setQuality(q);
      weatherPolish?.setQuality(q);
    },

    update(dt: number, state: SurfacesFrameState) {
      lastState = { ...state, timeOfDay: normalizeTimeOfDay(String(state.timeOfDay)) };
      if (toggles.weatherPolish) {
        smoothWetness = smoothWeather(smoothWetness, lastState.wetness, dt);
        smoothSnow = smoothWeather(smoothSnow, lastState.snowCover, dt);
        lastState = { ...lastState, wetness: smoothWetness, snowCover: smoothSnow };
      } else {
        smoothWetness = lastState.wetness;
        smoothSnow = lastState.snowCover;
      }
      void mapWeatherState(lastState);
      ctx.camera.getWorldPosition(cameraPos);
      maskBake.update(cameraPos.x, cameraPos.z, lastState, quality);
      overlays?.setMaskBake(maskBake.texture, maskBake.origin.x, maskBake.origin.y, maskBake.size);
      normalDetail?.setMaskBake(maskBake.texture, maskBake.heightTexture, maskBake.origin.x, maskBake.origin.y, maskBake.size, maskBake.heightOrigin.x, maskBake.heightOrigin.y, maskBake.heightSize);
      ctx.scene.traverse((object) => {
        const mesh = object as { isMesh?: boolean; name?: string; geometry?: import("three").BufferGeometry };
        if (!mesh.isMesh || !mesh.geometry || !mesh.name?.startsWith("surfaces-")) return;
        if (mesh.name.includes("ao-") || mesh.name.includes("rust") || mesh.name.includes("particle")) return;
        clipOverlayGeometry(mesh.geometry, cameraPos.x, cameraPos.z, 130);
      });
      if (overlays && toggles.noise) overlays.update(dt, lastState);
      if (normalDetail && toggles.normals) normalDetail.update(dt, lastState, cameraPos);
      if (roughnessSystem && toggles.roughness) roughnessSystem.update(dt, lastState);
      if (occlusion && toggles.ao) occlusion.update(dt, lastState, cameraPos);
      if (layers && toggles.layers) layers.update(dt, lastState);
      if (weatherPolish && toggles.weatherPolish) weatherPolish.update(dt, lastState);
      updateSurfacesWeatherReadout(lastState.wetness, lastState.snowCover);
    },

    stampWheels(vehicles: VehicleTrackData[]) {
      if (normalDetail && toggles.normals) {
        normalDetail.stampWheels(vehicles, lastState.snowCover);
      }
    },

    resize(w: number, h: number) {
      occlusion?.resize(w, h);
    },

    dispose() {
      overlays?.dispose();
      overlays = null;
      normalDetail?.dispose();
      normalDetail = null;
      roughnessSystem?.dispose();
      roughnessSystem = null;
      occlusion?.dispose();
      occlusion = null;
      layers?.dispose();
      layers = null;
      weatherPolish?.dispose();
      maskBake.dispose();
      weatherPolish = null;
      unmountSurfacesPanel();
      const fx = host();
      if (fx.surfaces) delete fx.surfaces;
    },

    stats() {
      const budget = NOISE_BUDGETS[quality];
      const normalStats = normalDetail?.stats() ?? {};
      const roughnessStats = roughnessSystem?.stats() ?? {};
      const aoStats = occlusion?.stats() ?? {};
      return {
        aoEnabled: toggles.ao,
        layersEnabled: toggles.layers,
        weatherPolishEnabled: toggles.weatherPolish,
        quality,
        octaves: budget.octaves,
        textureSize: budget.textureSize,
        snowOverlayVisible: overlays?.snow.visible ?? false,
        dirtOverlayVisible: overlays?.dirt.visible ?? false,
        ...normalStats,
        ...roughnessStats,
        wetness: lastState.wetness,
        snowCover: lastState.snowCover,
        ao: aoStats,
        aoNear: occlusion?.placements().slice(0, 6) ?? [],
        layers: layers?.stats() ?? {},
        weatherPolish: weatherPolish?.stats() ?? {},
        normalsEnabled: toggles.normals,
        roughnessEnabled: toggles.roughness,
        enabled: toggles.noise,
      };
    },
  };

  applyToggles();
  module.setQuality(quality);
  mountSurfacesPanel(toggles, (id, on) => module.setEnabled(id, on));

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
export {
  AO_BUDGETS,
  AO_MAX_DARKENING,
  AO_CAR_STRENGTH,
  AO_CAR_CONTACT_SCALE,
  aoFalloff,
  aoDistanceFade,
  isWaterObject,
  collectAoPlacements,
  createOcclusionSystem,
  type OcclusionSystem,
  type AoPlacement,
} from "./occlusion";
export {
  LAYER_BUDGETS,
  snowSettle,
  wetDarken,
  glassWetChange,
  scratchDensity,
  layerBlend,
  createLayerSystem,
  type LayerSystem,
} from "./layers";
export { mapWeatherState, smoothWeather, rippleParams, togglesCompose, createWeatherPolishSystem, type WeatherDrive, type WeatherPolishSystem } from "./weather";
