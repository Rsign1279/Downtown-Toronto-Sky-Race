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
    uniforms: {
      time: { value: 0 },
      sunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
      deepColor: { value: new THREE.Color(0x03182c) },
      shallowColor: { value: new THREE.Color(0x0a4568) },
      skyTint: { value: new THREE.Color(0x9ec4de) },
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
      varying vec3 vWorld;
      varying vec3 vNormal;
      float waveHeight(vec2 p) {
        return sin(p.x * 0.28 + time * 1.25) * 0.5
          + cos(p.y * 0.24 - time * 1.05) * 0.38
          + sin((p.x + p.y) * 0.66 + time * 1.6) * 0.18;
      }
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec2 p = vWorld.xz;
        float h = waveHeight(p);
        float hx = waveHeight(p + vec2(0.4, 0.0));
        float hz = waveHeight(p + vec2(0.0, 0.4));
        vec3 ripple = normalize(vec3((h - hx) * 1.4, 1.0, (h - hz) * 1.4));
        vec3 n = normalize(mix(normalize(vNormal), ripple, 0.7));
        float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
        vec3 water = mix(deepColor, shallowColor, 0.25 + 0.22 * n.y);
        vec3 env = mix(deepColor, skyTint, clamp(reflect(-viewDir, n).y * 0.5 + 0.5, 0.0, 1.0));
        float glitter = pow(max(dot(reflect(-sunDir, n), viewDir), 0.0), 80.0);
        vec3 color = mix(water, env, 0.12 + fres * 0.35) + vec3(1.0, 0.95, 0.8) * glitter * 0.65;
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
      const tint = material.uniforms.skyTint!.value as THREE.Color;
      if (state.timeOfDay === "night") tint.setHex(0x24384c);
      else if (state.timeOfDay === "dusk") tint.setHex(0x7eabc4);
      else if (state.weather !== "dry") tint.setHex(0x8aa0ac);
      else tint.setHex(0x6ea4c4);
      const deep = material.uniforms.deepColor!.value as THREE.Color;
      const shallow = material.uniforms.shallowColor!.value as THREE.Color;
      if (state.timeOfDay === "dusk") {
        deep.setHex(0x0a3a58);
        shallow.setHex(0x1a6a8c);
      } else if (state.timeOfDay === "night") {
        deep.setHex(0x041018);
        shallow.setHex(0x0a3048);
      } else {
        deep.setHex(0x03182c);
        shallow.setHex(0x0a4568);
      }
      if (stateTimeSky(ctx) && state.timeOfDay === "day" && state.weather === "dry") {
        tint.lerp(stateTimeSky(ctx)!, 0.12);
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
