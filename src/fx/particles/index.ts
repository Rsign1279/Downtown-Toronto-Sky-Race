import type { VehicleTelemetry } from "../../sim/types";
import { createParticleSystem, type ParticleSystem } from "./system";
import {
  PARTICLES_FEATURES,
  type ParticlesContext,
  type ParticlesFeatureId,
  type ParticlesFrameState,
  type ParticlesQuality,
  type ParticlesToggle,
} from "./types";

export type { ParticlesContext, ParticlesFrameState, ParticlesQuality };

const STORAGE_KEY = "toronto-fx-particles";

function mountParticlesPanel(
  toggles: ParticlesToggle,
  onToggle: (id: ParticlesFeatureId, on: boolean) => void,
): void {
  document.getElementById("toronto-fx-particles-panel")?.remove();
  const panel = document.createElement("aside");
  panel.id = "toronto-fx-particles-panel";
  panel.dataset.testid = "particles-fx-panel";
  panel.style.cssText = "position:fixed;left:12px;bottom:188px;z-index:20;background:rgba(12,16,22,0.82);border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:8px 10px;color:#f4f1ea;font:12px/1.4 'Avenir Next','Segoe UI',sans-serif;min-width:148px";
  const title = document.createElement("button");
  title.type = "button";
  title.textContent = "Particles";
  title.style.cssText = "all:unset;cursor:pointer;font-weight:650";
  const body = document.createElement("div");
  body.style.display = "none";
  body.style.marginTop = "6px";
  for (const feature of PARTICLES_FEATURES) {
    const label = document.createElement("label");
    label.style.cssText = "display:flex;gap:8px;align-items:center;margin:3px 0;cursor:pointer";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = Boolean(toggles[feature.id]);
    input.addEventListener("change", () => onToggle(feature.id, input.checked));
    const text = document.createElement("span");
    text.textContent = feature.label;
    label.append(input, text);
    body.appendChild(label);
  }
  title.addEventListener("click", () => {
    body.style.display = body.style.display === "none" ? "block" : "none";
  });
  panel.append(title, body);
  document.body.appendChild(panel);
}

interface ParticlesApi {
  setEnabled: (id: string, on: boolean) => void;
  toggles: () => ParticlesToggle;
  stats: () => Record<string, unknown>;
  hidesBase: () => boolean;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function loadToggles(): ParticlesToggle {
  const defaults = { wheelSpray: true, weatherParticles: true };
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...(JSON.parse(raw) as Partial<ParticlesToggle>) };
  } catch {
    return defaults;
  }
}

function saveToggles(toggles: ParticlesToggle): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    // Storage blocked
  }
}

export interface ParticlesModule {
  id: string;
  features: { id: string; label: string }[];
  setEnabled(featureId: string, on: boolean): void;
  setQuality(q: ParticlesQuality): void;
  update(dt: number, state: ParticlesFrameState, cars?: VehicleTelemetry[]): void;
  resize(w: number, h: number): void;
  dispose(): void;
  stats(): Record<string, unknown>;
}

export function createModule(ctx: ParticlesContext): ParticlesModule {
  const toggles = loadToggles();
  let quality = ctx.quality;
  let system: ParticleSystem | null = createParticleSystem(ctx);

  const apply = (): void => {
    system?.setSprayEnabled(toggles.wheelSpray);
    system?.setWeatherEnabled(toggles.weatherParticles);
    saveToggles(toggles);
  };

  const module: ParticlesModule = {
    id: "particles",
    features: PARTICLES_FEATURES.map((feature) => ({ id: feature.id, label: feature.label })),
    setEnabled(featureId, on) {
      if (!(featureId in toggles)) return;
      toggles[featureId as ParticlesFeatureId] = on;
      apply();
    },
    setQuality(q) {
      quality = q;
      ctx.quality = q;
      system?.setQuality(q);
    },
    update(dt, state, cars = []) {
      const timeOfDay = state.timeOfDay === "dusk" || state.timeOfDay === "night" ? state.timeOfDay : "day";
      system?.update(dt, { ...state, timeOfDay }, cars);
    },
    resize() {},
    dispose() {
      system?.dispose();
      system = null;
      document.getElementById("toronto-fx-particles-panel")?.remove();
      const host = window as unknown as { __fx?: { particles?: ParticlesApi } };
      if (host.__fx) delete host.__fx.particles;
    },
    stats() {
      return { quality, ...toggles, ...(system?.stats() ?? {}) };
    },
  };

  apply();
  mountParticlesPanel(toggles, (id, on) => module.setEnabled(id, on));
  const host = window as unknown as { __fx?: { particles?: ParticlesApi } };
  host.__fx = host.__fx ?? {};
  host.__fx.particles = {
    setEnabled: (id, on) => module.setEnabled(id, on),
    toggles: () => ({ ...toggles }),
    stats: () => module.stats(),
    hidesBase: () => Boolean(system?.hidesBase()),
  };
  return module;
}

export { sprayRate, weatherRate, particleLife, rainAspectRatio } from "./emitters";
export { PARTICLE_CAPS, PARTICLES_FEATURES } from "./types";
