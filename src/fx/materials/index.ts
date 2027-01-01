import { softwareRenderer } from "../../render/software";
import { applyMaterials, refreshBevels, restoreScene, syncLiveMaterials, type ApplyStats } from "./apply";
import { bevelBox, CAMERA_BEVEL_STEP } from "./bevel";
import { createDirtState, dirtAmount, resetDirt, roadCost, stepDirt, type RoadCost } from "./imperfections";
import { activeSun, sssGate } from "./sss";
import { disposeLibrary, ensureMaps, getMaterial, librarySize } from "./library";
import { mountPanel, loadToggles, saveToggles, type MaterialsToggles } from "./panel";
import { disposeMaps, mapStats } from "./textures";
import { disposeFoliage, ensureFoliage } from "./foliage";
import { disposeWearMaps, ensureWearMaps, wearMapBytes } from "./wearMaps";
import type { FxContext, FxModule, FxState, Quality } from "./types";

export { getMaterial } from "./library";
export { bevelBox } from "./bevel";
export type { MaterialOpts, Surface } from "./types";

export interface MaterialsModule extends FxModule {
  stats(): ApplyStats & {
    dirt: number;
    library: number;
    wetness: number;
    snow: number;
    textureBytes: number;
    textureCount: number;
    road: RoadCost;
  };
  refresh(): void;
  resetRaceDirt(): void;
}

export function createModule(ctx: FxContext): MaterialsModule {
  const toggles: MaterialsToggles = loadToggles(ctx.quality);
  const dirt = createDirtState();
  let quality: Quality = ctx.quality;
  let lastStats: ApplyStats = { upgraded: 0, facades: 0, skippedWater: 0, beveled: 0, sss: 0 };
  let wetness = 0;
  let snow = 0;
  let time = 0;
  let meshCount = 0;
  let panel: HTMLElement | null = null;
  const lastBevelCamera = new ctx.THREE.Vector3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const cameraWorld = new ctx.THREE.Vector3();
  const anisotropy = Math.min(8, ctx.renderer.capabilities.getMaxAnisotropy());

  const features = () => ({
    software: softwareRenderer(ctx.renderer),
    pbr: toggles.pbr,
    imperfections: toggles.imperfections,
    sss: toggles.sss,
    bevels: toggles.bevels,
  });

  const countMeshes = () => {
    let count = 0;
    ctx.scene.traverse((object) => {
      const mesh = object as { isMesh?: boolean; isInstancedMesh?: boolean };
      if (mesh.isMesh || mesh.isInstancedMesh) count += 1;
    });
    return count;
  };

  let disposed = false;
  const apply = () => {
    if (disposed) return;
    const software = softwareRenderer(ctx.renderer);
    if (!software) ensureMaps(anisotropy, quality);
    const roadFiltering = software || quality === "low" ? 2 : quality === "medium" ? 4 : 8;
    ensureWearMaps(Math.min(roadFiltering, anisotropy));
    if (ctx.city) {
      const existing = ctx.scene.getObjectByName("fx-foliage") as { instanceMatrix?: { array: ArrayLike<number> } } | undefined;
      const matrix = existing?.instanceMatrix?.array;
      const far = matrix ? Math.hypot((matrix[12] ?? 0) - ctx.camera.position.x, (matrix[14] ?? 0) - ctx.camera.position.z) > 180 : false;
      if (far) disposeFoliage(ctx.scene);
      ensureFoliage(ctx.scene, quality, ctx.camera.position.x, ctx.camera.position.z);
    }
    lastStats = applyMaterials(ctx.scene, quality, ctx.camera, features());
    meshCount = countMeshes();
    ctx.camera.getWorldPosition(lastBevelCamera);
  };

  apply();
  if (typeof document !== "undefined") {
    panel = mountPanel(toggles, () => apply());
  }

  const api = {
    setEnabled(featureId: string, on: boolean) {
      if (featureId === "pbr" || featureId === "imperfections" || featureId === "sss" || featureId === "bevels") {
        toggles[featureId] = on;
        saveToggles(toggles);
        apply();
      }
    },
    setQuality(q: Quality) {
      quality = q;
      toggles.quality = q;
      saveToggles(toggles);
      apply();
    },
    update(dt: number, state: FxState) {
      const foliage = ctx.scene.getObjectByName("fx-foliage") as { instanceMatrix?: { array: ArrayLike<number> } } | undefined;
      const matrix = foliage?.instanceMatrix?.array;
      const foliageFar = Boolean(matrix) && Math.hypot((matrix?.[12] ?? 0) - ctx.camera.position.x, (matrix?.[14] ?? 0) - ctx.camera.position.z) > 180;
      ctx.camera.getWorldPosition(cameraWorld);
      const cameraMoved = cameraWorld.distanceTo(lastBevelCamera) > CAMERA_BEVEL_STEP;
      if (countMeshes() !== meshCount || foliageFar) apply();
      else if (toggles.bevels && quality !== "low" && cameraMoved) {
        lastStats = { ...lastStats, beveled: refreshBevels(ctx.scene, quality, ctx.camera, toggles.bevels) };
        ctx.camera.getWorldPosition(lastBevelCamera);
      }
      time += dt;
      wetness = state.wetness;
      snow = state.weather === "snow" ? Math.max(state.wetness * 0.35, 0.45) : 0;
      if (state.inMenu) {
        resetDirt(dirt);
      } else if (!state.inReplay) {
        stepDirt(dirt, dt, state.speedKmh, state.weather, state.wetness, toggles.imperfections);
      }
      const sun = activeSun(ctx.scene, ctx.sun);
      syncLiveMaterials(ctx.scene, wetness, snow, dirtAmount(dirt), time, sssGate(sun.intensity, state.timeOfDay), toggles.sss, sun.crownReach);
    },
    resize(_w: number, _h: number) {
      /* materials are resolution independent */
    },
    dispose() {
      disposed = true;
      restoreScene(ctx.scene);
      disposeFoliage(ctx.scene);
      panel?.remove();
      panel = null;
    },
    stats() {
      const maps = mapStats();
      return {
        ...lastStats,
        dirt: dirtAmount(dirt),
        library: librarySize(),
        wetness,
        snow,
        textureBytes: maps.bytes + wearMapBytes(),
        textureCount: maps.count + (wearMapBytes() > 0 ? 3 : 0),
        road: roadCost(softwareRenderer(ctx.renderer) ? "low" : quality),
      };
    },
    resetRaceDirt() {
      resetDirt(dirt);
    },
  };

  const module: MaterialsModule = {
    id: "materials",
    features: [
      { id: "pbr", label: "PBR materials" },
      { id: "imperfections", label: "Surface wear" },
      { id: "sss", label: "Subsurface scattering" },
      { id: "bevels", label: "Beveled edges" },
    ],
    refresh: apply,
    ...api,
  };

  if (typeof window !== "undefined") {
    const host = window as unknown as { __fx?: Record<string, unknown> };
    host.__fx = host.__fx ?? {};
    host.__fx.materials = {
      module,
      setEnabled: module.setEnabled,
      setQuality: module.setQuality,
      stats: module.stats,
      resetRaceDirt: module.resetRaceDirt,
      getMaterial,
      bevelBox,
      toggles,
    };
  }

  return module;
}

export function disposeMaterialsRuntime(): void {
  disposeLibrary();
  disposeMaps();
  disposeWearMaps();
}
