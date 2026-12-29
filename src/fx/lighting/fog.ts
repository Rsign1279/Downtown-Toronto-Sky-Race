import * as THREE from "three";
import { lightingFor } from "../../sim/conditions";
import { lightingBudget } from "./budgets";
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
      const look = lightingFor(state.timeOfDay, state.weather);
      const near = quality === "low" ? 420 : quality === "medium" ? 700 : 980;
      let fogHex = look.fog;
      if (state.timeOfDay === "dusk" && state.weather === "rain") fogHex = 0x5d7390;
      else if (state.timeOfDay === "dusk") fogHex = 0xc48462;
      else if (state.timeOfDay === "night") fogHex = 0x0a1018;
      if (ctx.scene.fog && "far" in ctx.scene.fog) {
        ctx.scene.fog.near = near;
        ctx.scene.fog.far = budget.fogFar;
        ctx.scene.fog.color.setHex(fogHex);
      } else {
        ctx.scene.fog = new THREE.Fog(fogHex, near, budget.fogFar);
      }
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
