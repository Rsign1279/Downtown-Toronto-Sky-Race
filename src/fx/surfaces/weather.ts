import * as THREE from "three";
import { getNoiseGlsl } from "./noise.glsl";
import { MASK_GLSL_PUDDLE, MASK_GLSL_SNOW } from "./masks";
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
    // Rain puddles also multiply so leftover reflection blobs go dark
    // instead of reading as flat grey decals.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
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
      ${MASK_GLSL_SNOW}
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
          float wheel = smoothstep(0.20, 0.52, path);
          // The driving lane stays grey slush and dark asphalt, including the
          // near chase road. Ice gloss is added later by the roughness overlay.
          // The polish mesh sits 6.8 cm up, so road height cannot gate curbs.
          float factor = mix(0.10, 0.030, wheel) * mix(1.0, 0.96, uSnowCover);
          gl_FragColor = vec4(vec3(factor), 1.0);
          return;
        }
        // Cover the blocky reflection patches with irregular dark water.
        // Multiply keeps the reflection structure while the puddle stays darker
        // than the surrounding wet film.
        vec2 warp = vec2(
          surfFbmSeeded(vWorldPos.xz * 0.05, 4, 4.0),
          surfFbmSeeded(vWorldPos.xz * 0.05 + 17.0, 4, 8.0)
        );
        vec2 puddlePos = vWorldPos.xz + (warp - 0.5) * 16.0;
        float pool = surfFbmSeeded(puddlePos * 0.09, 4, 3.0);
        float bite = surfFbmSeeded(puddlePos * 0.41, 3, 21.0);
        float lobe = surfFbmSeeded(puddlePos * 0.19 + bite, 3, 14.0);
        float standing = surfPuddleMask(puddlePos, uWetness, 3, 0.0);
        puddle = max(smoothstep(0.18, 0.42, pool) * smoothstep(0.04, 0.28, bite) * smoothstep(0.10, 0.38, lobe), standing * 0.84);
        puddle *= smoothstep(0.18, 0.55, uWetness);
        float rings = sin((puddlePos.x * 1.7 + puddlePos.y * 1.1) * 3.4 + uTime * 2.4);
        float ripple = puddle * uRipple * (0.5 + 0.5 * rings);
        float edge = smoothstep(0.10, 0.28, puddle) * (1.0 - smoothstep(0.55, 0.86, puddle));
        // The lighting reflection mask is a 0.28 m cell grid. An irregular
        // wet-film multiply breaks those diamonds so leftover sky patches
        // read as dark water, while the rim stays lighter for the toggle.
        float filmNoise = surfFbmSeeded(puddlePos * 0.16, 3, 11.0);
        float film = mix(0.54, 0.70, filmNoise);
        float water = mix(0.07, 0.14, edge * 0.40 + ripple * 0.14);
        float cover = smoothstep(0.04, 0.18, puddle);
        float factor = mix(film, water, cover);
        gl_FragColor = vec4(vec3(factor), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "surfaces-weather-polish";
  mesh.position.y = 0.068;
  // Draw rain puddles after the wet multiply so dark water covers leftover reflection blobs.
  mesh.renderOrder = 113;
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
      // Both weather coats multiply. Rain used to paint opaque grey water,
      // which left the reflection blobs looking like flat decals.
      if (material.blending !== THREE.CustomBlending) {
        material.blending = THREE.CustomBlending;
        material.blendEquation = THREE.AddEquation;
        material.blendSrc = THREE.DstColorFactor;
        material.blendDst = THREE.ZeroFactor;
        material.premultipliedAlpha = false;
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
