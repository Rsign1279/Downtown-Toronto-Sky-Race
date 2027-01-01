import * as THREE from "three";
import { lightingBudget } from "./budgets";
import { skyLookFor } from "./look";
import type { FeatureRuntime, LightingContext, LightingQuality } from "./types";

export function createFog(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const previousFar = ctx.camera.far;
  const previousFog = ctx.scene.fog;

  return {
    setEnabled(on) {
      enabled = on;
      if (!on) {
        ctx.camera.far = previousFar;
        ctx.camera.updateProjectionMatrix();
        ctx.scene.fog = previousFog;
      }
    },
    setQuality(q) {
      quality = q;
    },
    update(_dt, state) {
      if (!enabled) return;
      const budget = lightingBudget(quality);
      ctx.camera.far = budget.cameraFar;
      ctx.camera.updateProjectionMatrix();
      const near = quality === "low" ? 680 : quality === "medium" ? 1100 : 1500;
      // The haze is the colour of the horizon, so the far lake melts into the sky at every hour.
      const horizon = skyLookFor(state.timeOfDay, state.weather).horizon;
      if (!(ctx.scene.fog && "far" in ctx.scene.fog)) ctx.scene.fog = new THREE.Fog(0xffffff, near, budget.fogFar);
      const fog = ctx.scene.fog as THREE.Fog;
      fog.near = near;
      fog.far = budget.fogFar;
      fog.color.setRGB(horizon[0], horizon[1], horizon[2]);
    },
    resize() {},
    dispose() {
      ctx.camera.far = previousFar;
      ctx.camera.updateProjectionMatrix();
    },
    stats() {
      const budget = lightingBudget(quality);
      return {
        enabled,
        fogFar: ctx.scene.fog && "far" in ctx.scene.fog ? ctx.scene.fog.far : budget.fogFar,
        cameraFar: ctx.camera.far,
      };
    },
  };
}
