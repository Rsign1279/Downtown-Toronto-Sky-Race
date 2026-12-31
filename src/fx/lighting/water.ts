import * as THREE from "three";
import type { FeatureRuntime, LightingContext } from "./types";

function stateTimeSky(ctx: LightingContext): THREE.Color | null {
  if (ctx.scene.fog && "color" in ctx.scene.fog) return ctx.scene.fog.color;
  return null;
}

export function createWater(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let time = 0;
  let lake: THREE.Mesh | null = null;
  let original: THREE.Material | THREE.Material[] | null = null;
  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        time: { value: 0 },
        sunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
        deepColor: { value: new THREE.Color(0x021526) },
        shallowColor: { value: new THREE.Color(0x0a4a6e) },
        skyTint: { value: new THREE.Color(0x7eafd0) },
      },
    ]),
    vertexShader: `
      varying vec3 vWorld;
      varying vec3 vNormal;
      uniform float time;
      #include <fog_pars_vertex>
      void main() {
        vec3 pos = position;
        float wave = sin(pos.x * 0.21 + time * 1.3) * 0.04 + cos(pos.z * 0.19 + time * 1.05) * 0.03 + sin((pos.x + pos.z) * 0.47 + time * 1.7) * 0.016;
        pos.y += wave;
        vec4 world = modelMatrix * vec4(pos, 1.0);
        vWorld = world.xyz;
        float dx = 0.21 * 0.04 * cos(pos.x * 0.21 + time * 1.3) + 0.47 * 0.016 * cos((pos.x + pos.z) * 0.47 + time * 1.7);
        float dz = -0.19 * 0.03 * sin(pos.z * 0.19 + time * 1.05) + 0.47 * 0.016 * cos((pos.x + pos.z) * 0.47 + time * 1.7);
        vNormal = normalize(mat3(modelMatrix) * vec3(-dx, 1.0, -dz));
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform float time;
      uniform vec3 sunDir;
      uniform vec3 deepColor;
      uniform vec3 shallowColor;
      uniform vec3 skyTint;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_fragment>
      float waveHeight(vec2 p) {
        return sin(p.x * 0.31 + time * 1.35) * 0.55
          + cos(p.y * 0.27 - time * 1.12) * 0.42
          + sin((p.x + p.y) * 0.73 + time * 1.7) * 0.22
          + sin(p.x * 1.55 - p.y * 1.18 + time * 2.1) * 0.12;
      }
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec2 p = vWorld.xz;
        float h = waveHeight(p);
        float hx = waveHeight(p + vec2(0.35, 0.0));
        float hz = waveHeight(p + vec2(0.0, 0.35));
        vec3 ripple = normalize(vec3((h - hx) * 1.8, 1.0, (h - hz) * 1.8));
        vec3 n = normalize(mix(normalize(vNormal), ripple, 0.82));
        float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
        float crest = smoothstep(-0.15, 0.55, h);
        vec3 water = mix(deepColor, shallowColor, 0.22 + 0.28 * crest);
        vec3 env = mix(deepColor, skyTint, clamp(reflect(-viewDir, n).y * 0.5 + 0.5, 0.0, 1.0));
        float glitter = pow(max(dot(reflect(-sunDir, n), viewDir), 0.0), 96.0);
        vec3 color = mix(water, env, 0.22 + fres * 0.55) + vec3(1.0, 0.95, 0.82) * glitter * 0.7;
        color += vec3(0.04, 0.08, 0.10) * crest;
        gl_FragColor = vec4(color, 1.0);
        #include <fog_fragment>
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
      const tint = material.uniforms.skyTint!.value as THREE.Color;
      if (state.timeOfDay === "night") tint.setHex(0x1a3048);
      else if (state.timeOfDay === "dusk") tint.setHex(0x6f97b4);
      else if (state.weather !== "dry") tint.setHex(0xb4c2ca);
      else tint.setHex(0x8eb9d4);
      if (stateTimeSky(ctx) && state.timeOfDay === "day" && state.weather === "dry") {
        tint.lerp(stateTimeSky(ctx)!, 0.18);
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
