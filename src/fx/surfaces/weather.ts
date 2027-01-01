import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_PUDDLE } from "./masks";
import { clamp01 } from "./noise";
import { createNamedOverlayGeometry, markContactOverlay } from "./overlayGeom";
import type { SurfacesContext, SurfacesFrameState, SurfacesQuality } from "./types";

export interface WeatherDrive {
  wetness: number;
  snowCover: number;
  puddleFill: number;
  ripple: number;
  transition: number;
}

export function mapWeatherState(state: SurfacesFrameState): WeatherDrive {
  const wetness = clamp01(state.wetness);
  const snowCover = clamp01(state.snowCover);
  return {
    wetness,
    snowCover,
    puddleFill: wetness <= 0.05 ? 0 : clamp01((wetness - 0.05) / 0.7),
    ripple: state.weather === "rain" ? 0.35 + wetness * 0.65 : 0,
    transition: 1,
  };
}

export function smoothWeather(previous: number, next: number, dt: number, rate = 1.8): number {
  const t = 1 - Math.exp(-rate * Math.max(0, dt));
  return previous + (next - previous) * t;
}

export function rippleParams(time: number, wetness: number): { amplitude: number; frequency: number; phase: number } {
  return {
    amplitude: 0.012 * clamp01(wetness),
    frequency: 7.5,
    phase: time * 2.4,
  };
}

export function togglesCompose(enabled: Record<string, boolean>): boolean {
  return Object.values(enabled).every((value) => typeof value === "boolean");
}

export interface WeatherPolishSystem {
  setEnabled(on: boolean): void;
  setQuality(q: SurfacesQuality): void;
  update(dt: number, state: SurfacesFrameState): void;
  dispose(): void;
  stats(): Record<string, number | boolean | string>;
}

export function createWeatherPolishSystem(ctx: SurfacesContext): WeatherPolishSystem {
  let quality = ctx.quality;
  let enabled = true;
  let time = 0;
  const geometry = createNamedOverlayGeometry(ctx, THREE, ["roads"]);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Multiply on snow so wheel paths stay darker than the curb tops.
    // Rain keeps normal blending so ripples can sit in the puddles.
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -7,
    uniforms: {
      uWetness: { value: 0 },
      uSnowCover: { value: 0 },
      uTime: { value: 0 },
      uEnabled: { value: 1 },
      uRipple: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${getNoiseGlsl(quality)}
      ${MASK_GLSL_PUDDLE}
      uniform float uWetness;
      uniform float uSnowCover;
      uniform float uTime;
      uniform float uEnabled;
      uniform float uRipple;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (uEnabled < 0.5) discard;
        float upFacing = clamp(vWorldNormal.y, 0.0, 1.0);
        if (upFacing < 0.3) discard;
        float puddle = surfPuddleMask(vWorldPos.xz, uWetness, 3, 0.0);
        if (uSnowCover > 0.08) {
          float path = surfFbmSeeded(vWorldPos.xz * vec2(0.42, 0.05), 2, 9.0);
          float wheel = smoothstep(0.26, 0.58, path);
          float factor = mix(0.62, 0.42, wheel) * mix(1.0, 0.96, uSnowCover);
          gl_FragColor = vec4(vec3(factor), 1.0);
          return;
        }
        if (puddle < 0.08) discard;
        float rings = sin(length(vWorldPos.xz) * 7.5 + uTime * 2.4);
        float ripple = puddle * uRipple * (0.5 + 0.5 * rings);
        float alpha = clamp(ripple * 0.28, 0.0, 0.42);
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(vec3(0.05, 0.06, 0.07), alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "surfaces-weather-polish";
  mesh.position.y = 0.062;
  mesh.renderOrder = 105;
  markContactOverlay(mesh);
  ctx.scene.add(mesh);

  return {
    setEnabled(on: boolean) {
      enabled = on;
      material.uniforms.uEnabled!.value = on ? 1 : 0;
      mesh.visible = on;
    },
    setQuality(q: SurfacesQuality) {
      quality = q;
    },
    update(dt: number, state: SurfacesFrameState) {
      time += dt;
      const drive = mapWeatherState(state);
      const ripples = rippleParams(time, state.wetness);
      material.uniforms.uTime!.value = time;
      material.uniforms.uWetness!.value = state.wetness;
      material.uniforms.uSnowCover!.value = state.snowCover;
      material.uniforms.uRipple!.value = drive.ripple * (ripples.amplitude > 0 ? 1 : 0);
      const snowing = state.snowCover > 0.08;
      const nextBlend = snowing ? THREE.MultiplyBlending : THREE.NormalBlending;
      if (material.blending !== nextBlend) {
        material.blending = nextBlend;
        material.premultipliedAlpha = snowing;
        material.needsUpdate = true;
      }
      mesh.visible = enabled && !state.inMenu && (state.weather === "rain" || state.weather === "snow");
    },
    dispose() {
      ctx.scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
    stats() {
      return {
        enabled,
        quality,
        visible: mesh.visible,
      };
    },
  };
}
