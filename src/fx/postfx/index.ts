import * as THREE from "three";
import { clamp, finiteOr } from "./math";
import { mountPanel } from "./panel";
import { PostfxPipeline } from "./pipeline";
import {
  DEFAULT_TOGGLES,
  FEATURES,
  FILM_PRESETS,
  STORAGE_KEY,
  type DofMode,
  type FxContext,
  type FxModule,
  type FxState,
  type GradeLook,
  type PostfxStats,
  type PostfxToggles,
  type Quality,
} from "./types";

export type { FxContext, FxModule, FxState, PostfxStats, PostfxToggles };
export { DEFAULT_TOGGLES, FEATURES, STORAGE_KEY };

export interface PostfxModule extends FxModule {
  render(): void;
  rebind(ctx: FxContext): void;
  stats(): PostfxStats;
  setLook(look: GradeLook): void;
  setDofMode(mode: DofMode): void;
  setShutterAngle(degrees: number): void;
  getToggles(): PostfxToggles;
}

function validAngle(degrees: number): number {
  return clamp(finiteOr(degrees, DEFAULT_TOGGLES.shutterAngle), 0, 360);
}

function loadToggles(): PostfxToggles {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TOGGLES };
    const parsed = JSON.parse(raw) as Partial<PostfxToggles>;
    return {
      motionBlur: typeof parsed.motionBlur === "boolean" ? parsed.motionBlur : DEFAULT_TOGGLES.motionBlur,
      shutterAngle: validAngle(parsed.shutterAngle ?? DEFAULT_TOGGLES.shutterAngle),
      ssr: typeof parsed.ssr === "boolean" ? parsed.ssr : DEFAULT_TOGGLES.ssr,
      bloom: parsed.bloom ?? DEFAULT_TOGGLES.bloom,
      grading: parsed.grading ?? DEFAULT_TOGGLES.grading,
      grain: typeof parsed.grain === "boolean" ? parsed.grain : DEFAULT_TOGGLES.grain,
      vignette: typeof parsed.vignette === "boolean" ? parsed.vignette : DEFAULT_TOGGLES.vignette,
      filmPreset: parsed.filmPreset && Object.hasOwn(FILM_PRESETS, parsed.filmPreset) ? parsed.filmPreset : "auto",
      dof: parsed.dof ?? DEFAULT_TOGGLES.dof,
      volumetrics: parsed.volumetrics ?? DEFAULT_TOGGLES.volumetrics,
      look: parsed.look === "film" || parsed.look === "natural" || parsed.look === "vivid" || parsed.look === "cinematic" ? parsed.look : DEFAULT_TOGGLES.look,
      dofMode: parsed.dofMode === "off" || parsed.dofMode === "cinematic" || parsed.dofMode === "subtle" ? parsed.dofMode : DEFAULT_TOGGLES.dofMode,
    };
  } catch {
    return { ...DEFAULT_TOGGLES };
  }
}

function saveToggles(toggles: PostfxToggles): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toggles));
  } catch {
    /* ignore quota */
  }
}

export function createModule(ctx: FxContext): PostfxModule {
  let toggles = loadToggles();
  const pipeline = new PostfxPipeline(ctx, toggles);
  const panel = mountPanel(toggles, (next) => {
    toggles = next;
    pipeline.setToggles(toggles);
    panel.sync(toggles);
    saveToggles(toggles);
    publish();
  });

  const module: PostfxModule = {
    id: "postfx",
    features: FEATURES.map((feature) => ({ id: feature.id, label: feature.label })),
    setEnabled(featureId, on) {
      if (FEATURES.some(({ id }) => id === featureId)) {
        toggles = { ...toggles, [featureId]: on };
        pipeline.setToggles(toggles);
        panel.sync(toggles);
        saveToggles(toggles);
        publish();
      }
    },
    setQuality(quality: Quality) {
      pipeline.setQuality(quality);
    },
    update(dt: number, state: FxState) {
      pipeline.update(dt, state);
    },
    resize(w: number, h: number) {
      pipeline.resize(w, h);
    },
    dispose() {
      panel.dispose();
      pipeline.dispose();
      const host = window as Window & { __fx?: Record<string, unknown> };
      if (host.__fx) delete host.__fx.postfx;
    },
    render() {
      pipeline.render();
    },
    rebind(next: FxContext) {
      pipeline.rebind(next);
    },
    stats() {
      return pipeline.stats();
    },
    setLook(look: GradeLook) {
      toggles = { ...toggles, look };
      pipeline.setLook(look);
      panel.sync(toggles);
      saveToggles(toggles);
      publish();
    },
    setDofMode(mode: DofMode) {
      toggles = { ...toggles, dofMode: mode };
      pipeline.setDofMode(mode);
      panel.sync(toggles);
      saveToggles(toggles);
      publish();
    },
    setShutterAngle(degrees) {
      toggles = { ...toggles, shutterAngle: validAngle(degrees) };
      pipeline.setToggles(toggles);
      panel.sync(toggles);
      saveToggles(toggles);
    },
    getToggles() {
      return { ...toggles };
    },
  };

  function publish(): void {
    const host = window as Window & { __fx?: Record<string, unknown> };
    host.__fx = host.__fx ?? {};
    host.__fx.postfx = {
      module,
      stats: () => module.stats(),
      setEnabled: (id: string, on: boolean) => module.setEnabled(id, on),
      setLook: (look: GradeLook) => module.setLook(look),
      setDofMode: (mode: DofMode) => module.setDofMode(mode),
      setShutterAngle: (degrees: number) => module.setShutterAngle(degrees),
      toggles: () => module.getToggles(),
    };
  }

  publish();
  void THREE;
  return module;
}
