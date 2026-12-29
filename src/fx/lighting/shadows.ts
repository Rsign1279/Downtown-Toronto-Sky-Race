import * as THREE from "three";
import { SunLight } from "three/examples/jsm/lights/SunLight.js";
import { lightingBudget } from "./budgets";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

const PATCH_FLAG = "torontoLightingPcss";

export function penumbraRadius(lightSize: number, receiverDepth: number, blockerDepth: number): number {
  const gap = Math.max(0, receiverDepth - blockerDepth);
  return lightSize * (gap / Math.max(blockerDepth, 1e-3));
}

export function overcastSoftness(weather: LightingFrameState["weather"]): number {
  if (weather === "rain") return 2.4;
  if (weather === "snow") return 2.0;
  return 1;
}

export function snapTexel(value: number, texel: number): number {
  if (texel <= 0) return value;
  return Math.round(value / texel) * texel;
}

function pcssChunk(): string {
  const source = THREE.ShaderChunk.shadowmap_pars_fragment;
  const marker = "float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord )";
  const start = source.lastIndexOf(marker);
  if (start < 0) return source;
  const end = source.indexOf("#if NUM_SUN_LIGHT_SHADOWS", start);
  if (end < 0) return source;
  const replacement = `${marker} {
			shadowCoord.xyz /= shadowCoord.w;
			shadowCoord.z += shadowBias;
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			if ( !inFrustum || shadowCoord.z > 1.0 ) return 1.0;
			vec2 texel = 1.0 / shadowMapSize;
			float blockerSum = 0.0;
			float blockerCount = 0.0;
			float search = max( shadowRadius, 1.0 ) * 1.75;
			for ( int i = 0; i < 6; i ++ ) {
				float ang = float( i ) * 2.399963;
				vec2 offset = vec2( cos( ang ), sin( ang ) ) * texel * search * ( 0.35 + 0.65 * float( i ) / 5.0 );
				float depth = textureLod( shadowMap, shadowCoord.xy + offset, 0.0 ).r;
				if ( depth < shadowCoord.z ) {
					blockerSum += depth;
					blockerCount += 1.0;
				}
			}
			float shadow = 1.0;
			if ( blockerCount >= 0.5 ) {
				float avgBlocker = blockerSum / blockerCount;
				float penumbra = max( 1.0, shadowRadius ) * clamp( ( shadowCoord.z - avgBlocker ) / max( avgBlocker, 1e-3 ), 0.35, 6.0 );
				float lit = 0.0;
				for ( int i = 0; i < 8; i ++ ) {
					float ang = float( i ) * 2.399963;
					vec2 offset = vec2( cos( ang ), sin( ang ) ) * texel * penumbra * sqrt( ( float( i ) + 0.5 ) / 8.0 );
					float depth = textureLod( shadowMap, shadowCoord.xy + offset, 0.0 ).r;
					lit += step( shadowCoord.z, depth );
				}
				shadow = lit / 8.0;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}

	#endif

	`;
  return source.slice(0, start) + replacement + source.slice(end);
}

export function createShadows(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  let budget = lightingBudget(quality);
  let softness = 1;
  let scanAge = 0;
  const originalChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const originalType = ctx.renderer.shadowMap.type;
  const sunLight = new SunLight(0xfff4e0, 1.35);
  sunLight.name = "lighting-sun-csm";
  sunLight.castShadow = true;
  ctx.scene.add(sunLight);

  const localGroup = new THREE.Group();
  localGroup.name = "lighting-local-shadows";
  ctx.scene.add(localGroup);

  const applyPatch = (on: boolean): void => {
    const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
    if (on && budget.pcss) {
      chunks.shadowmap_pars_fragment = pcssChunk();
      ctx.renderer.shadowMap.type = THREE.BasicShadowMap;
    } else {
      chunks.shadowmap_pars_fragment = originalChunk;
      ctx.renderer.shadowMap.type = originalType;
    }
    ctx.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const list = Array.isArray(material) ? material : material ? [material] : [];
      for (const item of list) item.needsUpdate = true;
    });
  };

  const syncLocals = (state: LightingFrameState): void => {
    const want = enabled && state.timeOfDay === "night" ? budget.localShadowLights : 0;
    while (localGroup.children.length < want) {
      const spot = new THREE.SpotLight(0xffd7a1, 0, 42, Math.PI / 5, 0.45, 1.4);
      spot.castShadow = quality !== "low";
      spot.shadow.mapSize.set(quality === "high" ? 512 : 256, quality === "high" ? 512 : 256);
      spot.shadow.bias = -0.0004;
      spot.shadow.normalBias = 0.03;
      const target = new THREE.Object3D();
      spot.target = target;
      localGroup.add(spot);
      localGroup.add(target);
    }
    while (localGroup.children.length > want * 2) {
      const child = localGroup.children.pop();
      if (!child) break;
      localGroup.remove(child);
      const light = child as THREE.SpotLight;
      if (light.isSpotLight) light.dispose();
    }
    const cam = ctx.camera.position;
    let index = 0;
    for (const child of localGroup.children) {
      const spot = child as THREE.SpotLight;
      if (!spot.isSpotLight) continue;
      const angle = index * 2.1;
      spot.position.set(cam.x + Math.cos(angle) * 10, 7.2, cam.z + Math.sin(angle) * 10);
      spot.target.position.set(cam.x + Math.cos(angle) * 4, 0, cam.z + Math.sin(angle) * 4);
      spot.intensity = 18;
      spot.visible = true;
      index += 1;
    }
  };

  const syncSun = (state: LightingFrameState, sunDirection: THREE.Vector3): void => {
    const shadowsOn = enabled && quality !== "low";
    ctx.renderer.shadowMap.enabled = shadowsOn || (quality === "high" && !enabled);
    if (!enabled) {
      sunLight.visible = false;
      sunLight.castShadow = false;
      ctx.sun.castShadow = quality === "high";
      return;
    }
    sunLight.visible = true;
    sunLight.color.copy(ctx.sun.color);
    sunLight.intensity = Math.max(ctx.sun.intensity, 0.05);
    sunLight.position.copy(sunDirection).multiplyScalar(120);
    sunLight.castShadow = shadowsOn;
    sunLight.shadow.mapSize.set(budget.shadowMapSize, budget.shadowMapSize);
    sunLight.shadow.camera.far = quality === "high" ? 720 : 520;
    sunLight.shadow.bias = -0.00025;
    sunLight.shadow.normalBias = 0.035;
    sunLight.shadow.radius = (quality === "high" ? 2.4 : 1.6) * softness;
    if (ctx.sun.intensity > 0) ctx.sun.intensity = 0;
    ctx.sun.castShadow = false;
    scanAge += 1;
    if (scanAge === 1 || scanAge % 45 === 0) {
      ctx.scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const name = mesh.name;
        if (name.startsWith("buildings-") || name.startsWith("gardiner") || name === "roads" || name === "circuit-barriers") {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });
    }
    syncLocals(state);
  };

  return {
    setEnabled(on) {
      enabled = on;
      applyPatch(on);
      if (!on) {
        sunLight.visible = false;
        sunLight.castShadow = false;
        localGroup.visible = false;
      } else {
        localGroup.visible = true;
      }
    },
    setQuality(q) {
      quality = q;
      budget = lightingBudget(q);
      applyPatch(enabled);
    },
    update(_dt, state, sunDirection) {
      softness = overcastSoftness(state.weather);
      if (enabled) applyPatch(true);
      syncSun(state, sunDirection);
    },
    resize() {},
    dispose() {
      applyPatch(false);
      ctx.scene.remove(sunLight);
      ctx.scene.remove(localGroup);
      sunLight.dispose();
      for (const child of [...localGroup.children]) {
        const light = child as THREE.SpotLight;
        if (light.isSpotLight) light.dispose();
      }
    },
    stats() {
      return {
        enabled,
        cascades: 2,
        mapSize: budget.shadowMapSize,
        pcss: enabled && budget.pcss,
        localShadowLights: localGroup.children.filter((child) => (child as THREE.SpotLight).isSpotLight).length,
        overcastSoftness: softness,
        texelSnap: true,
        fade: true,
        patch: PATCH_FLAG,
      };
    },
  };
}
