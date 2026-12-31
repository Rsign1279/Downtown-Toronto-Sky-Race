import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { lightingBudget } from "./budgets";
import { skyExposureScale, skySunDirectionFor, weatherClouds } from "./sun";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

const SKY_GRADE = [
  "float exposure = skyGrade < 0.5 ? 0.42 : skyGrade < 1.5 ? 0.28 : skyGrade < 2.5 ? 0.48 : 0.55;",
  "vec3 x = max(texColor, vec3(0.0)) * exposure;",
  "vec3 mapped = x / (x + vec3(0.42));",
  "vec3 viewDir = normalize(vWorldPosition - cameraPosition);",
  "float horizon = 1.0 - smoothstep(0.0, 0.28, viewDir.y);",
  "if (skyGrade < 0.5) {",
  "  mapped.r *= 0.55;",
  "  mapped.g *= 0.78;",
  "  mapped.b = min(1.15, mapped.b * 1.28 + 0.02);",
  "  mapped = mix(mapped, vec3(0.62, 0.74, 0.86), horizon * 0.28);",
  "} else if (skyGrade < 1.5) {",
  "  float grey = dot(mapped, vec3(0.30, 0.50, 0.20));",
  "  mapped = mix(mapped, vec3(grey * 0.92, grey * 0.94, grey * 0.98), 0.38);",
  "  mapped *= 0.92;",
  "  mapped = mix(mapped, vec3(0.70, 0.73, 0.76), horizon * 0.22);",
  "} else if (skyGrade < 2.5) {",
  "  mapped = mix(mapped, mapped * vec3(1.18, 0.94, 0.72), horizon * 0.62);",
  "  mapped = mix(mapped, vec3(0.86, 0.70, 0.52), horizon * 0.18);",
  "} else {",
  "  mapped = max(mapped, vec3(0.012, 0.02, 0.045));",
  "  mapped = mix(mapped, vec3(0.04, 0.06, 0.10), horizon * 0.35);",
  "}",
  "float cloudMask = 0.0;",
  "if (viewDir.y > 0.02 && cloudCoverage > 0.05) {",
  "  vec2 uv = viewDir.xz / max(viewDir.y + 0.18, 0.08);",
  "  uv = uv * mix(1.6, 3.4, cloudCoverage) + vec2(time * 0.004, time * 0.002);",
  "  float n = 0.0;",
  "  float amp = 0.55;",
  "  vec2 p = uv;",
  "  for (int i = 0; i < 5; i++) {",
  "    n += amp * fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);",
  "    p = p * 2.07 + vec2(1.7, 9.2);",
  "    amp *= 0.52;",
  "  }",
  "  float threshold = mix(0.62, 0.34, cloudCoverage);",
  "  cloudMask = smoothstep(threshold, threshold + mix(0.16, 0.08, cloudDensity), n);",
  "  cloudMask *= smoothstep(0.02, 0.16, viewDir.y);",
  "  vec3 cloudLit = skyGrade < 1.5 ? vec3(0.86, 0.88, 0.90) : vec3(0.96, 0.97, 0.98);",
  "  if (skyGrade > 1.5 && skyGrade < 2.5) cloudLit = vec3(0.92, 0.78, 0.66);",
  "  if (skyGrade > 2.5) cloudLit = vec3(0.10, 0.13, 0.18);",
  "  float shade = mix(0.72, 1.0, smoothstep(threshold, threshold + 0.22, n));",
  "  mapped = mix(mapped, cloudLit * shade, cloudMask * mix(0.55, 0.88, cloudDensity));",
  "}",
  "mapped = pow(max(mapped, vec3(0.0)), vec3(2.2));",
  "gl_FragColor = vec4(mapped, 1.0);",
].join("\n\t\t\t");

export function createSky(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const sky = new Sky();
  sky.name = "lighting-sky";
  sky.scale.setScalar(20000);
  sky.frustumCulled = false;
  sky.material.uniforms.skyGrade = { value: 0 };
  sky.material.fragmentShader = sky.material.fragmentShader.replace(
    "uniform vec3 cameraDirection;",
    "uniform vec3 cameraDirection;\n\t\tuniform float skyGrade;",
  );
  sky.material.fragmentShader = sky.material.fragmentShader.replace(
    "gl_FragColor = vec4( texColor, 1.0 );",
    SKY_GRADE,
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
    uniforms.cloudScale!.value = state.weather === "dry" ? 0.00038 : 0.00022;
    uniforms.cloudElevation!.value = state.weather === "dry" ? 0.34 : 0.48;
    uniforms.turbidity!.value = state.weather === "dry" ? 1.8 : 5.4;
    uniforms.time!.value = time;
    uniforms.skyGrade!.value = state.timeOfDay === "night" ? 3 : state.timeOfDay === "dusk" ? 2 : state.weather === "dry" ? 0 : 1;
    if (state.timeOfDay === "night") {
      uniforms.rayleigh!.value = 0.35;
      uniforms.mieCoefficient!.value = 0.004;
      uniforms.showSunDisc!.value = 0;
      uniforms.cloudCoverage!.value = Math.min(clouds.coverage, state.weather === "dry" ? 0.22 : 0.4);
      uniforms.cloudDensity!.value = 0.28;
    } else if (state.timeOfDay === "dusk") {
      uniforms.rayleigh!.value = state.weather === "rain" ? 1.6 : 2.2;
      uniforms.mieCoefficient!.value = state.weather === "rain" ? 0.007 : 0.012;
      uniforms.showSunDisc!.value = state.weather === "rain" ? 0.25 : 1;
      uniforms.cloudCoverage!.value = state.weather === "dry" ? 0.28 : clouds.coverage;
      uniforms.turbidity!.value = state.weather === "dry" ? 3.4 : 6.2;
    } else if (state.weather !== "dry") {
      uniforms.rayleigh!.value = 1.05;
      uniforms.mieCoefficient!.value = 0.01;
      uniforms.showSunDisc!.value = 0.04;
      uniforms.cloudCoverage!.value = 0.88;
      uniforms.cloudDensity!.value = 0.7;
    } else {
      uniforms.rayleigh!.value = 2.6;
      uniforms.mieCoefficient!.value = 0.003;
      uniforms.showSunDisc!.value = 1;
      uniforms.cloudCoverage!.value = 0.46;
      uniforms.cloudDensity!.value = 0.7;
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
    ctx.scene.environmentIntensity = state.timeOfDay === "night" ? 0.08 : state.timeOfDay === "dusk" ? 0.32 : 0.42;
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
      if (state.timeOfDay === "night") {
        ctx.hemi.intensity = 0.12;
        ctx.scene.environmentIntensity = 0.08;
        ctx.scene.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) return;
          const material = mesh.material as THREE.MeshStandardMaterial;
          if (material?.userData?.windows) material.emissiveIntensity = 0.16;
        });
      } else if (state.timeOfDay === "day" && state.weather === "dry") {
        ctx.hemi.intensity = Math.min(ctx.hemi.intensity, 0.32);
        ctx.scene.environmentIntensity = 0.22;
      } else {
        ctx.hemi.intensity = THREE.MathUtils.clamp(ctx.hemi.intensity * (0.7 + 0.2 * scale), 0.18, 0.7);
      }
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
