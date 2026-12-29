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
      deepColor: { value: new THREE.Color(0x0b3d66) },
      shallowColor: { value: new THREE.Color(0x1d6f8f) },
      skyTint: { value: new THREE.Color(0x9ec4de) },
    },
    vertexShader: `
      varying vec3 vWorld;
      varying vec3 vNormal;
      uniform float time;
      void main() {
        vec3 pos = position;
        float wave = sin(pos.x * 0.08 + time * 1.1) * 0.08 + cos(pos.z * 0.07 + time * 0.9) * 0.06;
        pos.y += wave;
        vec4 world = modelMatrix * vec4(pos, 1.0);
        vWorld = world.xyz;
        vNormal = normalize(mat3(modelMatrix) * vec3(-0.08 * cos(pos.x * 0.08 + time * 1.1), 1.0, 0.07 * sin(pos.z * 0.07 + time * 0.9)));
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform vec3 sunDir;
      uniform vec3 deepColor;
      uniform vec3 shallowColor;
      uniform vec3 skyTint;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 n = normalize(vNormal);
        float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
        vec3 water = mix(deepColor, shallowColor, 0.25 + 0.2 * n.y);
        vec3 env = mix(deepColor, skyTint, clamp(reflect(-viewDir, n).y * 0.5 + 0.5, 0.0, 1.0));
        float glitter = pow(max(dot(reflect(-sunDir, n), viewDir), 0.0), 80.0);
        vec3 color = mix(water, env, 0.28 + fres * 0.5) + vec3(1.0, 0.95, 0.8) * glitter * 0.65;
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
    update(dt, _state, sunDirection) {
      time += dt;
      bindLake();
      if (!enabled || !lake) return;
      lake.material = material;
      material.uniforms.time!.value = time;
      material.uniforms.sunDir!.value.copy(sunDirection);
      if (stateTimeSky(ctx)) material.uniforms.skyTint!.value.copy(stateTimeSky(ctx)!);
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
