import { softwareRenderer } from "../../render/software";
import * as THREE from "three";
import type { CSM } from "three/examples/jsm/csm/CSM.js";
import { lightingBudget } from "./budgets";
import {
  coverCascadeCamera,
  createSunCascades,
  injectCsmChunks,
  lightTravelDirection,
  maxFarFor,
  PLAYER_SPAWN,
  releaseSceneCascadeMaterials,
  restoreLightingChunks,
  setupSceneCascadeMaterials,
} from "./cascades";
import { createContactShadows } from "./contact";
import { applyShadowFlags } from "./scan";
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

/** Golden angle sample offsets, written out as constants so no pixel has to work out sines. */
function spiral(count: number, radius: (index: number) => number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = i * 2.399963;
    return `vec2( ${(Math.cos(angle) * radius(i)).toFixed(7)}, ${(Math.sin(angle) * radius(i)).toFixed(7)} )`;
  });
}

function pcssChunk(source: string, compact: boolean): string {
  const marker = "float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord )";
  const start = source.lastIndexOf(marker);
  if (start < 0) return source;
  const end = source.indexOf("#if NUM_SUN_LIGHT_SHADOWS", start);
  const tail = end < 0 ? source.length : end;
  const searchSamples = compact ? 2 : 6;
  const filterSamples = compact ? 3 : 8;
  const replacement = `${marker} {
			shadowCoord.xyz /= shadowCoord.w;
			shadowCoord.z += shadowBias;
			bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
			if ( !inFrustum || shadowCoord.z > 1.0 ) return 1.0;
			vec2 texel = 1.0 / shadowMapSize;
			float blockerSum = 0.0;
			float blockerCount = 0.0;
			float search = max( shadowRadius, 1.0 ) * 1.75;
			float depth;
			${spiral(searchSamples, (i) => 0.35 + (0.65 * i) / (searchSamples - 1))
        .map((offset) => `depth = textureLod( shadowMap, shadowCoord.xy + ${offset} * texel * search, 0.0 ).r;
			if ( depth < shadowCoord.z ) { blockerSum += depth; blockerCount += 1.0; }`)
        .join("\n\t\t\t")}
			float shadow = 1.0;
			if ( blockerCount >= 0.5 ) {
				float avgBlocker = blockerSum / blockerCount;
				float penumbra = max( 1.0, shadowRadius ) * clamp( ( shadowCoord.z - avgBlocker ) / max( avgBlocker, 1e-3 ), 0.35, 6.0 );
				float lit = 0.0;
				${spiral(filterSamples, (i) => Math.sqrt((i + 0.5) / filterSamples))
          .map((offset) => `lit += step( shadowCoord.z, textureLod( shadowMap, shadowCoord.xy + ${offset} * texel * penumbra, 0.0 ).r );`)
          .join("\n\t\t\t\t")}
				shadow = lit / ${filterSamples}.0;
			}
			return mix( 1.0, shadow, shadowIntensity );
		}

	#endif

	`;
  return source.slice(0, start) + replacement + source.slice(tail);
}

function isSpot(child: THREE.Object3D): child is THREE.SpotLight {
  return (child as THREE.SpotLight).isSpotLight === true;
}

function nearestStreetLamps(root: THREE.Object3D, x: number, z: number, count: number): Array<{ x: number; z: number }> {
  if (count <= 0) return [];
  const lamps = root.getObjectByName("street-lamps") as THREE.InstancedMesh | undefined;
  if (!lamps) return [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const found: Array<{ x: number; z: number; d: number }> = [];
  for (let i = 0; i < lamps.count; i++) {
    lamps.getMatrixAt(i, matrix);
    position.setFromMatrixPosition(matrix);
    const d = Math.hypot(position.x - x, position.z - z);
    if (d < 48) found.push({ x: position.x, z: position.z, d });
  }
  found.sort((a, b) => a.d - b.d);
  return found.slice(0, count).map((lamp) => ({ x: lamp.x, z: lamp.z }));
}

export function createShadows(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  let budget = lightingBudget(quality);
  let softness = 1;
  let scanAge = 0;
  let casters = 0;
  let receivers = 0;
  let pcssPatched = false;
  let cascadeMapsReady = false;
  let heldSunIntensity = ctx.sun.intensity;
  let reportedSunIntensity = ctx.sun.intensity;
  let csm: CSM | null = null;
  const originalShadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const originalLightsFragment = THREE.ShaderChunk.lights_fragment_begin;
  const originalLightsPars = THREE.ShaderChunk.lights_pars_begin;
  const compact = softwareRenderer(ctx.renderer);
  const lastPosition = new THREE.Vector3();
  const lastRotation = new THREE.Quaternion();
  const lastSun = new THREE.Vector3();
  const lastProjection = new THREE.Matrix4();
  const carPositions: THREE.Vector3[] = [];
  const carsMoved = (): boolean => {
    let index = 0;
    let moved = false;
    for (const child of ctx.scene.children) {
      if (child.userData.kind !== "car" || !child.visible) continue;
      const last = (carPositions[index] ??= new THREE.Vector3(Infinity, Infinity, Infinity));
      if (last.distanceToSquared(child.position) > 0.0025) {
        last.copy(child.position);
        moved = true;
      }
      index += 1;
    }
    if (carPositions.length !== index) {
      carPositions.length = index;
      moved = true;
    }
    return moved;
  };
  const originalType = ctx.renderer.shadowMap.type;
  const contact = createContactShadows(ctx.scene);
  const travel = new THREE.Vector3();
  const playerPoint = new THREE.Vector3(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z);
  const localGroup = new THREE.Group();
  localGroup.name = "lighting-local-shadows";
  ctx.scene.add(localGroup);

  const markMaterialsDirty = (): void => {
    ctx.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      const list = Array.isArray(material) ? material : material ? [material] : [];
      for (const item of list) item.needsUpdate = true;
    });
  };

  const applyPcss = (on: boolean): void => {
    const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
    const wantPatch = on && budget.pcss;
    const wantType = wantPatch ? THREE.BasicShadowMap : originalType;
    if (wantPatch === pcssPatched && ctx.renderer.shadowMap.type === wantType) return;
    pcssPatched = wantPatch;
    if (wantPatch) {
      chunks.shadowmap_pars_fragment = pcssChunk(originalShadowChunk, softwareRenderer(ctx.renderer));
      ctx.renderer.shadowMap.type = THREE.BasicShadowMap;
    } else {
      chunks.shadowmap_pars_fragment = originalShadowChunk;
      ctx.renderer.shadowMap.type = originalType;
    }
    markMaterialsDirty();
  };

  const restoreSun = (): void => {
    ctx.sun.visible = true;
    if (ctx.sun.intensity <= 0) ctx.sun.intensity = heldSunIntensity;
    ctx.sun.castShadow = false;
  };

  const destroyCsm = (): void => {
    if (!csm) {
      restoreLightingChunks(originalLightsFragment, originalLightsPars);
      return;
    }
    releaseSceneCascadeMaterials(ctx.scene);
    csm.remove();
    for (const light of csm.lights) {
      light.shadow.map?.dispose();
      light.dispose();
    }
    csm.lights.length = 0;
    csm = null;
    delete ctx.sun.userData.cascadeLights;
    cascadeMapsReady = false;
    restoreLightingChunks(originalLightsFragment, originalLightsPars);
    restoreSun();
    markMaterialsDirty();
  };

  const ensureCsm = (sunDirection: THREE.Vector3, intensity: number): CSM => {
    const want = budget.cascades;
    if (csm && csm.cascades === want && csm.shadowMapSize === budget.shadowMapSize) {
      injectCsmChunks();
      return csm;
    }
    destroyCsm();
    csm = createSunCascades(ctx.camera, ctx.scene, quality, want, budget.shadowMapSize, sunDirection, intensity);
    // The base sun is dark while cascades light the city, so other passes read these instead.
    ctx.sun.userData.cascadeLights = csm.lights;
    injectCsmChunks();
    cascadeMapsReady = false;
    return csm;
  };

  const syncLocals = (state: LightingFrameState, shadowsOn: boolean): void => {
    const want = shadowsOn ? budget.localShadowLights : 0;
    while (localGroup.children.length < want * 2) {
      const spot = new THREE.SpotLight(0xffd7a1, 0, 42, Math.PI / 5, 0.45, 1.4);
      spot.castShadow = quality !== "low";
      spot.shadow.mapSize.set(quality === "high" ? 512 : 256, quality === "high" ? 512 : 256);
      spot.shadow.bias = -0.00035;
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
      if (isSpot(child)) child.dispose();
    }
    const cam = ctx.camera.position;
    const lamps = nearestStreetLamps(ctx.scene, cam.x, cam.z, want);
    let index = 0;
    for (const child of localGroup.children) {
      if (!isSpot(child)) continue;
      const lamp = lamps[index];
      if (lamp) {
        child.position.set(lamp.x, 5.45, lamp.z);
        child.target.position.set(lamp.x, 0.05, lamp.z);
      } else {
        const angle = index * 2.1;
        child.position.set(cam.x + Math.cos(angle) * 10, 7.2, cam.z + Math.sin(angle) * 10);
        child.target.position.set(cam.x + Math.cos(angle) * 4, 0, cam.z + Math.sin(angle) * 4);
      }
      const lit = state.timeOfDay === "night";
      child.intensity = lit ? 11 : 0;
      child.shadow.autoUpdate = lit;
      child.visible = true;
      index += 1;
    }
  };

  const syncLowSunBox = (sunDirection: THREE.Vector3, shadowsOn: boolean): void => {
    const extent = 180;
    const cam = ctx.camera.position;
    const texel = (extent * 2) / budget.shadowMapSize;
    const targetX = snapTexel(cam.x, texel);
    const targetZ = snapTexel(cam.z, texel);
    ctx.sun.target.position.set(targetX, 0, targetZ);
    ctx.sun.position.set(
      targetX + sunDirection.x * 240,
      Math.max(40, sunDirection.y * 240),
      targetZ + sunDirection.z * 240,
    );
    ctx.sun.target.updateMatrixWorld();
    ctx.sun.visible = true;
    ctx.sun.castShadow = shadowsOn;
    if (ctx.sun.shadow.mapSize.x !== budget.shadowMapSize) {
      ctx.sun.shadow.mapSize.set(budget.shadowMapSize, budget.shadowMapSize);
      ctx.sun.shadow.map?.dispose();
      ctx.sun.shadow.map = null;
      cascadeMapsReady = false;
    }
    ctx.sun.shadow.camera.near = 1;
    ctx.sun.shadow.camera.far = 520;
    ctx.sun.shadow.camera.left = -extent;
    ctx.sun.shadow.camera.right = extent;
    ctx.sun.shadow.camera.top = extent;
    ctx.sun.shadow.camera.bottom = -extent;
    ctx.sun.shadow.camera.updateProjectionMatrix();
    ctx.sun.shadow.bias = -0.00025;
    ctx.sun.shadow.normalBias = 0.03;
    ctx.sun.shadow.radius = 0.9 * softness;
    ctx.sun.shadow.intensity = 1;
  };

  const tuneSunIntensity = (state: LightingFrameState): number => {
    if (state.timeOfDay === "day" && state.weather === "dry") {
      ctx.sun.intensity = 1.75;
      ctx.hemi.intensity = 0.32;
      ctx.scene.environmentIntensity = 0.18;
    } else if (state.timeOfDay === "day") {
      ctx.sun.intensity = Math.min(ctx.sun.intensity, 1.75);
    } else if (state.timeOfDay === "night") {
      ctx.sun.intensity = Math.min(ctx.sun.intensity, 0.16);
      ctx.hemi.intensity = Math.min(ctx.hemi.intensity, 0.14);
    } else {
      ctx.sun.intensity = Math.min(ctx.sun.intensity, 1.75);
    }
    heldSunIntensity = ctx.sun.intensity;
    reportedSunIntensity = heldSunIntensity;
    return heldSunIntensity;
  };

  // The base sun follows the same sky direction as the cascades, so toggling shadows
  // never moves the light, and volumetric shafts point at the visible sun.
  const aimSun = (sunDirection: THREE.Vector3): void => {
    ctx.sun.position.copy(ctx.sun.target.position).addScaledVector(sunDirection, 240);
    ctx.sun.updateMatrixWorld();
  };

  const cascadeMapsAreReady = (): boolean => {
    if (csm) return csm.lights.length > 0 && csm.lights.every((light) => Boolean(light.shadow.map));
    return Boolean(ctx.sun.shadow.map);
  };

  return {
    setEnabled(on) {
      enabled = on;
      applyPcss(on);
      if (!on) {
        contact.update(false);
        destroyCsm();
        restoreSun();
        ctx.sun.castShadow = false;
        localGroup.visible = false;
        ctx.renderer.shadowMap.enabled = false;
      } else {
        localGroup.visible = true;
        ctx.renderer.shadowMap.enabled = true;
      }
    },
    setQuality(q) {
      quality = q;
      budget = lightingBudget(q);
      applyPcss(enabled);
      if (quality === "low" || !enabled) destroyCsm();
    },
    update(_dt, state, sunDirection) {
      softness = overcastSoftness(state.weather);
      const shadowsOn = enabled && !state.inMenu && quality !== "low";
      contact.update(enabled && !state.inMenu);
      applyPcss(shadowsOn);
      ctx.renderer.shadowMap.enabled = shadowsOn;
      const intensity = tuneSunIntensity(state);
      aimSun(sunDirection);
      ctx.camera.updateMatrixWorld();
      // Hero LOD0 lives on layer 1 so only the near cascade redraws those triangles.
      ctx.camera.layers.enable(1);
      if (csm) {
        csm.lights.forEach((light, index) => {
          light.shadow.camera.layers.set(0);
          // Three.js ignores a shadow camera that only has layer 0 and falls back to the main camera.
          if (index === 0) light.shadow.camera.layers.enable(1);
          else light.shadow.camera.layers.enable(2);
        });
      }

      scanAge += 1;
      if (scanAge === 1 || scanAge % 30 === 0) {
        const flags = applyShadowFlags(ctx.scene);
        casters = flags.casters;
        receivers = flags.receivers;
      }

      if (!shadowsOn) {
        destroyCsm();
        restoreSun();
        ctx.sun.castShadow = false;
        ctx.renderer.shadowMap.enabled = false;
        localGroup.visible = false;
        syncLocals(state, false);
        return;
      }

      localGroup.visible = true;

      if (quality === "low") {
        destroyCsm();
        restoreSun();
        ctx.sun.intensity = intensity;
        syncLowSunBox(sunDirection, true);
        syncLocals(state, true);
        if (!cascadeMapsReady && ctx.sun.shadow.map) {
          cascadeMapsReady = true;
          markMaterialsDirty();
        }
        return;
      }

      const cascade = ensureCsm(sunDirection, intensity);
      cascade.lightDirection.copy(lightTravelDirection(sunDirection, travel));
      cascade.lightIntensity = intensity;
      cascade.fade = true;
      cascade.maxFar = maxFarFor(quality);
      ctx.sun.intensity = 0;
      ctx.sun.castShadow = false;
      ctx.sun.visible = false;
      for (const light of cascade.lights) {
        light.color.copy(ctx.sun.color);
        light.intensity = intensity;
        light.castShadow = true;
        light.shadow.bias = -0.00025;
        light.shadow.normalBias = 0.018 + cascade.lights.indexOf(light) * 0.006;
        light.shadow.radius = (quality === "high" ? 1.15 : 0.95) * softness;
        light.shadow.intensity = 1;
      }
      // Reuse the depth maps while stationary, refreshing moving props periodically.
      let refresh = true;
      if (compact) {
        refresh = carsMoved() || !cascadeMapsReady || scanAge % 6 === 0 ||
          !lastProjection.equals(ctx.camera.projectionMatrix) ||
          lastPosition.distanceToSquared(ctx.camera.position) > 0.01 ||
          lastRotation.angleTo(ctx.camera.quaternion) > 0.002 || !lastSun.equals(sunDirection);
        for (const light of cascade.lights) light.shadow.autoUpdate = refresh;
        if (refresh) {
          lastPosition.copy(ctx.camera.position);
          lastRotation.copy(ctx.camera.quaternion);
          lastSun.copy(sunDirection);
          lastProjection.copy(ctx.camera.projectionMatrix);
        }
      }
      // The light matrices must stay put while the old depth maps are reused.
      if (refresh) {
        cascade.updateFrustums();
        cascade.update();
        const nearLight = cascade.lights[0];
        if (nearLight) {
          coverCascadeCamera(nearLight, ctx.camera.position);
          playerPoint.set(ctx.camera.position.x, Math.max(1.2, ctx.camera.position.y - 2.4), ctx.camera.position.z);
          coverCascadeCamera(nearLight, playerPoint);
        }
      }
      setupSceneCascadeMaterials(cascade, ctx.scene);
      if (!cascadeMapsReady && cascadeMapsAreReady()) {
        cascadeMapsReady = true;
        markMaterialsDirty();
      }
      syncLocals(state, true);
    },
    preRender(state) {
      if (!enabled || state.inMenu) {
        ctx.sun.castShadow = false;
        ctx.renderer.shadowMap.enabled = false;
      }
    },
    resize() {
      if (csm) csm.updateFrustums();
    },
    dispose() {
      contact.dispose();
      applyPcss(false);
      destroyCsm();
      restoreSun();
      restoreLightingChunks(originalLightsFragment, originalLightsPars);
      ctx.scene.remove(localGroup);
      for (const child of [...localGroup.children]) {
        if (isSpot(child)) child.dispose();
      }
    },
    stats() {
      const cascades = csm ? csm.lights.length : 1;
      return {
        enabled,
        cascades,
        mapSize: budget.shadowMapSize,
        pcss: enabled && budget.pcss,
        localShadowLights: localGroup.children.filter((child) => isSpot(child)).length,
        overcastSoftness: softness,
        texelSnap: true,
        fade: Boolean(csm?.fade) || quality === "low",
        patch: PATCH_FLAG,
        casters,
        receivers,
        mapReady: cascadeMapsAreReady(),
        sunCast: csm ? csm.lights.some((light) => light.castShadow) : ctx.sun.castShadow,
        sunIntensity: reportedSunIntensity,
        shadowEnabled: ctx.renderer.shadowMap.enabled,
        shadowType: ctx.renderer.shadowMap.type,
        maxFar: quality === "low" ? 280 : maxFarFor(quality),
        memoryTextures: ctx.renderer.info.memory.textures,
        memoryGeometries: ctx.renderer.info.memory.geometries,
        programs: ctx.renderer.info.programs?.length ?? 0,
      };
    },
  };
}
