import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { lightingBudget } from "./budgets";
import { skyExposureScale, skySunDirectionFor, weatherClouds } from "./sun";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

export function createSky(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const sky = new Sky();
  sky.name = "lighting-sky";
  sky.scale.setScalar(20000);
  sky.frustumCulled = false;
  sky.material.fragmentShader = sky.material.fragmentShader.replace(
    "gl_FragColor = vec4( texColor, 1.0 );",
    "vec3 mapped = texColor / (texColor + vec3(1.0));\n\t\t\tgl_FragColor = vec4(mapped, 1.0);",
  );
  sky.material.needsUpdate = true;
  ctx.scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(ctx.renderer);
  let envTarget: THREE.WebGLCubeRenderTarget | null = null;
  let envKey = "";
  let time = 0;
  const previousBackground = ctx.scene.background;
  const previousEnv = ctx.scene.environment;

  const uniforms = sky.material.uniforms;

  const applyLook = (state: LightingFrameState, _sunDirection: THREE.Vector3): void => {
    const clouds = weatherClouds(state.weather);
    const skyDir = skySunDirectionFor(state.timeOfDay);
    uniforms.sunPosition!.value.set(skyDir.x, skyDir.y, skyDir.z).multiplyScalar(4000);
    uniforms.cloudCoverage!.value = clouds.coverage;
    uniforms.cloudDensity!.value = clouds.density;
    uniforms.cloudElevation!.value = state.weather === "dry" ? 0.42 : 0.62;
    uniforms.time!.value = time;
    if (state.timeOfDay === "night") {
      uniforms.rayleigh!.value = 0.25;
      uniforms.mieCoefficient!.value = 0.003;
      uniforms.showSunDisc!.value = 0;
      uniforms.cloudCoverage!.value = Math.min(clouds.coverage, 0.28);
      uniforms.cloudDensity!.value = 0.25;
    } else if (state.timeOfDay === "dusk") {
      uniforms.rayleigh!.value = 2.4;
      uniforms.mieCoefficient!.value = 0.012;
      uniforms.showSunDisc!.value = 1;
    } else if (state.weather !== "dry") {
      uniforms.rayleigh!.value = 0.7;
      uniforms.mieCoefficient!.value = 0.02;
      uniforms.showSunDisc!.value = 0.15;
    } else {
      uniforms.rayleigh!.value = 2.2;
      uniforms.mieCoefficient!.value = 0.004;
      uniforms.showSunDisc!.value = 1;
      uniforms.cloudCoverage!.value = 0.46;
      uniforms.cloudDensity!.value = 0.5;
    }
    sky.scale.setScalar(Math.max(12000, lightingBudget(quality).cameraFar * 0.9));
  };

  const rebuildEnv = (state: LightingFrameState): void => {
    const key = `${state.timeOfDay}|${state.weather}|${quality}`;
    if (key === envKey && envTarget) return;
    envKey = key;
    const previousDisc = uniforms.showSunDisc!.value;
    uniforms.showSunDisc!.value = 0;
    const skyScene = new THREE.Scene();
    const clone = new Sky();
    clone.material = sky.material;
    clone.scale.copy(sky.scale);
    skyScene.add(clone);
    envTarget?.dispose();
    envTarget = pmrem.fromScene(skyScene, 0, 0.1, 20000, { size: Math.max(256, lightingBudget(quality).envSize) });
      ctx.scene.environment = envTarget.texture;
      ctx.scene.environmentIntensity = 0.42;
    uniforms.showSunDisc!.value = previousDisc;
  };

  return {
    setEnabled(on) {
      enabled = on;
      sky.visible = on;
      if (!on) {
        ctx.scene.background = previousBackground;
        ctx.scene.environment = previousEnv;
        ctx.scene.environmentIntensity = 1;
      }
    },
    setQuality(q) {
      quality = q;
      envKey = "";
    },
    update(dt, state, sunDirection) {
      time += dt;
      if (!enabled) return;
      sky.position.copy(ctx.camera.position);
      applyLook(state, sunDirection);
      ctx.scene.background = null;
      rebuildEnv(state);
      const scale = skyExposureScale(state.timeOfDay, state.weather);
      ctx.hemi.intensity = THREE.MathUtils.clamp(ctx.hemi.intensity * (0.82 + 0.18 * scale), 0.35, 1.2);
    },
    resize() {},
    dispose() {
      ctx.scene.remove(sky);
      sky.dispose();
      envTarget?.dispose();
      pmrem.dispose();
      ctx.scene.environment = previousEnv;
    },
    stats() {
      return {
        enabled,
        cloudCoverage: Number(uniforms.cloudCoverage!.value ?? 0),
        envReady: Boolean(envTarget),
        sunElevation: Number(uniforms.sunPosition!.value.y ?? 0),
      };
    },
  };
}
