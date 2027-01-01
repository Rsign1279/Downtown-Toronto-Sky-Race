import * as THREE from "three";
import { skyGradient, skyLookFor } from "./look";
import type { FeatureRuntime, LightingContext, LightingTimeOfDay, LightingWeather } from "./types";

interface WaterLook {
  /** Light coming back up out of the lake, open water and toward the crests. */
  deep: readonly [number, number, number];
  shallow: readonly [number, number, number];
  glint: readonly [number, number, number];
}

/** Lake Ontario is a clear blue on a sunny day, slate under cloud, and nearly black at night. */
export function waterLookFor(time: LightingTimeOfDay, weather: LightingWeather): WaterLook {
  if (time === "night") return { deep: [0.002, 0.0035, 0.006], shallow: [0.004, 0.007, 0.011], glint: [0.05, 0.05, 0.06] };
  if (time === "dusk") {
    return weather === "dry"
      ? { deep: [0.03, 0.055, 0.1], shallow: [0.07, 0.1, 0.15], glint: [1.5, 0.75, 0.3] }
      : { deep: [0.03, 0.042, 0.06], shallow: [0.05, 0.066, 0.085], glint: [0, 0, 0] };
  }
  if (weather !== "dry") return { deep: [0.07, 0.105, 0.13], shallow: [0.11, 0.155, 0.18], glint: [0, 0, 0] };
  if (time === "morning") return { deep: [0.025, 0.115, 0.22], shallow: [0.06, 0.21, 0.33], glint: [1.5, 1.15, 0.75] };
  return { deep: [0.018, 0.115, 0.24], shallow: [0.045, 0.225, 0.37], glint: [1.3, 1.25, 1.1] };
}

export function createWater(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let time = 0;
  let lake: THREE.Mesh | null = null;
  let original: THREE.Material | THREE.Material[] | null = null;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      sunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
      deepColor: { value: new THREE.Color() },
      shallowColor: { value: new THREE.Color() },
      skyTint: { value: new THREE.Color() },
      skyLow: { value: new THREE.Color() },
      glint: { value: new THREE.Color() },
      fogColor: { value: new THREE.Color() },
      fogNear: { value: 1500 },
      fogFar: { value: 9800 },
    },
    vertexShader: `
      varying vec3 vWorld;
      varying vec3 vNormal;
      uniform float time;
      void main() {
        vec3 pos = position;
        float wave = sin(pos.x * 0.21 + time * 1.3) * 0.045 + cos(pos.z * 0.19 + time * 1.05) * 0.035 + sin((pos.x + pos.z) * 0.47 + time * 1.7) * 0.018;
        pos.y += wave * 0.25;
        vec4 world = modelMatrix * vec4(pos, 1.0);
        vWorld = world.xyz;
        float dx = 0.21 * 0.045 * cos(pos.x * 0.21 + time * 1.3) + 0.47 * 0.018 * cos((pos.x + pos.z) * 0.47 + time * 1.7);
        float dz = -0.19 * 0.035 * sin(pos.z * 0.19 + time * 1.05) + 0.47 * 0.018 * cos((pos.x + pos.z) * 0.47 + time * 1.7);
        vNormal = normalize(mat3(modelMatrix) * vec3(-dx, 1.0, -dz));
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float time;
      uniform vec3 sunDir;
      uniform vec3 deepColor;
      uniform vec3 shallowColor;
      uniform vec3 skyTint;
      uniform vec3 skyLow;
      uniform vec3 glint;
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying vec3 vWorld;
      varying vec3 vNormal;
      float waveHeight(vec2 p) {
        return sin(p.x * 0.28 + time * 1.25) * 0.5
          + cos(p.y * 0.24 - time * 1.05) * 0.38
          + sin((p.x + p.y) * 0.66 + time * 1.6) * 0.18;
      }
      // Broad patches of ruffled and calm water, so a wide view of the lake is never one flat colour.
      float patches(vec2 p) {
        return sin(p.x * 0.0061 + sin(p.y * 0.0043) * 1.7) * 0.5 + sin(p.y * 0.0093 + sin(p.x * 0.0037 + 2.0) * 2.1) * 0.5;
      }
      void main() {
        vec3 toEye = cameraPosition - vWorld;
        float away = length(toEye);
        vec3 viewDir = toEye / away;
        vec2 p = vWorld.xz;
        float h = waveHeight(p);
        float hx = waveHeight(p + vec2(0.4, 0.0));
        float hz = waveHeight(p + vec2(0.0, 0.4));
        // Ripples smaller than a pixel would only shimmer.
        float near = exp(-away / 420.0);
        float ruffle = patches(p + time * vec2(1.4, 0.6));
        vec3 ripple = normalize(vec3((h - hx) * 1.4, 1.0, (h - hz) * 1.4));
        vec3 n = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(mix(normalize(vNormal), ripple, 0.7)), 0.12 + 0.88 * near));
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(viewDir, n), 0.0), 5.0);
        vec3 water = mix(deepColor, shallowColor, clamp(0.34 + 0.16 * ruffle + 0.22 * h * near, 0.0, 1.0));
        vec3 bounce = reflect(-viewDir, n);
        vec3 env = mix(skyLow, skyTint, smoothstep(0.02, 0.5, abs(bounce.y)));
        float facing = max(dot(reflect(-sunDir, n), viewDir), 0.0);
        float glitter = pow(facing, 90.0) * 0.5 * near + pow(facing, 24.0) * 0.1;
        vec3 color = mix(water, env, fres * 0.86) + glint * glitter;
        color = mix(color, fogColor, smoothstep(fogNear, fogFar, away));
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const bindLake = (): void => {
    if (lake || !ctx.city) return;
    const found = ctx.city.getObjectByName("lake-ontario") as THREE.Mesh | undefined;
    if (!found) return;
    lake = found;
    original = found.material;
    found.userData.kind = "water";
    found.userData.surface = "water";
  };

  return {
    setEnabled(on) {
      enabled = on;
      bindLake();
      if (!lake) return;
      lake.material = on ? material : (original ?? lake.material);
    },
    setQuality() {},
    update(dt, state, sunDirection) {
      time += dt;
      bindLake();
      if (!enabled || !lake) return;
      lake.material = material;
      material.uniforms.time!.value = time;
      material.uniforms.sunDir!.value.copy(sunDirection);
      const sky = skyLookFor(state.timeOfDay, state.weather);
      const look = waterLookFor(state.timeOfDay, state.weather);
      (material.uniforms.deepColor!.value as THREE.Color).fromArray(look.deep);
      (material.uniforms.shallowColor!.value as THREE.Color).fromArray(look.shallow);
      (material.uniforms.glint!.value as THREE.Color).fromArray(look.glint);
      (material.uniforms.skyTint!.value as THREE.Color).fromArray(skyGradient(sky, 0.5));
      (material.uniforms.skyLow!.value as THREE.Color).fromArray(skyGradient(sky, 0.06));
      const fog = ctx.scene.fog;
      if (fog && "far" in fog) {
        (material.uniforms.fogColor!.value as THREE.Color).copy(fog.color);
        material.uniforms.fogNear!.value = fog.near;
        material.uniforms.fogFar!.value = fog.far;
      }
    },
    resize() {},
    dispose() {
      if (lake && original) lake.material = original;
      material.dispose();
    },
    stats() {
      return { enabled, ripples: enabled };
    },
  };
}
