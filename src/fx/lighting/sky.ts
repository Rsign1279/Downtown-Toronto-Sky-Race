import { softwareRenderer } from "../../render/software";
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { lightingBudget } from "./budgets";
import { CLOUD_SAMPLE, cloudBudget, createCloudPanorama } from "./clouds";
import { ENV_GREY, skyLookFor, type SkyLook } from "./look";
import { skySunDirectionFor, weatherClouds } from "./sun";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

const SKY_PARS = `
uniform vec3 lookZenith;
uniform vec3 lookMiddle;
uniform vec3 lookHorizon;
uniform vec3 lookSunSide;
uniform vec3 lookGlow;
uniform vec3 lookCloudSun;
uniform vec3 lookCloudSky;
uniform vec3 lookCloudBase;
uniform vec3 lookGround;
uniform float lookDisc;
uniform float envGain;
uniform float envPass;
${CLOUD_SAMPLE}
float forward(float c, float g) {
  return (1.0 - g) * (1.0 - g) / max(pow(1.0 + g * g - 2.0 * g * c, 1.5) * (1.0 + g), 1e-4);
}
`;

// The physical model supplies the sun disc and a little of its own gradient. The palette sets the rest,
// so every time of day lands on a known colour that fog and ambient light can share.
const SKY_GRADE = [
  "vec3 viewDir = normalize(vWorldPosition - cameraPosition);",
  "float up = max(viewDir.y, 0.0);",
  "float low = exp(-up * 11.0);",
  "vec3 mapped = mix(lookMiddle, lookZenith, 1.0 - exp(-up * 2.6));",
  "mapped = mix(mapped, lookHorizon, low);",
  "vec3 physical = max(texColor - sundiscColor, vec3(0.0));",
  "physical = physical / (physical + vec3(0.42));",
  "mapped *= mix(1.0, clamp(0.72 + 0.56 * dot(physical, vec3(0.3, 0.5, 0.2)), 0.8, 1.2), 0.5);",
  "float toward = dot(viewDir, vSunDirection);",
  "float side = 0.5 + 0.5 * dot(normalize(viewDir.xz + vec2(1e-5)), normalize(vSunDirection.xz));",
  "float wide = side * side * exp(-up * 6.0);",
  "mapped += lookSunSide * wide * (1.0 - 0.55 * low);",
  "vec3 halo = lookGlow * (forward(toward, 0.72) * 0.55 + forward(toward, 0.93) * 0.9);",
  "mapped += halo * (1.0 - envPass);",
  "float disc = smoothstep(0.99989, 0.99994, toward) * lookDisc * showSunDisc;",
  "vec3 clear = mapped + lookGlow * disc;",
  "float cloud = 0.0;",
  "if (viewDir.y > 0.004) {",
  "  vec4 puff = cloudAt(viewDir);",
  "  cloud = puff.a;",
  "  float rim = 0.78 + forward(toward, 0.6) * 1.5 * (1.0 - 0.6 * puff.a);",
  "  vec3 body = lookCloudSun * puff.r * rim + lookCloudSky * puff.g + lookCloudBase * max(puff.a - puff.g, 0.0);",
  // Far clouds sink into the haze in front of them.
  "  float haze = 1.0 - exp(-0.038 / viewDir.y);",
  "  body = mix(body, mapped * puff.a, haze);",
  "  clear = clear * (1.0 - puff.a) + body;",
  "}",
  "mapped = mix(lookHorizon, clear, smoothstep(0.0, 0.045, viewDir.y));",
  "if (envPass > 0.5) {",
  // Open shade is cool, not navy. Haze and bright walls take some of the blue out before it lands.
  `  mapped = mix(mapped, vec3(dot(mapped, vec3(0.2126, 0.7152, 0.0722))), ${ENV_GREY.toFixed(2)});`,
  "  mapped = mix(lookGround, mapped, smoothstep(-0.12, 0.02, viewDir.y)) * envGain;",
  "}",
  "gl_FragColor = vec4(max(mapped, vec3(0.0)), 1.0);",
].join("\n\t\t\t");

/** Maps the skyline made from a fixed daytime photo. They would show that photo's sun at every hour. */
const FIXED_MIRROR = /^skyline-(hdri|fallback)/;

export function createSky(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  const software = softwareRenderer(ctx.renderer);
  const sky = new Sky();
  sky.name = "lighting-sky";
  sky.scale.setScalar(20000);
  sky.frustumCulled = false;
  const clouds3d = createCloudPanorama(ctx.renderer, cloudBudget(quality, software));
  const uniforms = sky.material.uniforms;
  for (const name of ["Zenith", "Middle", "Horizon", "SunSide", "Glow", "CloudSun", "CloudSky", "CloudBase", "Ground"]) {
    uniforms[`look${name}`] = { value: new THREE.Vector3() };
  }
  uniforms.lookDisc = { value: 0 };
  uniforms.envGain = { value: 1 };
  uniforms.envPass = { value: 0 };
  Object.assign(uniforms, clouds3d.uniforms);
  const pars = `uniform vec3 cameraDirection;\n${SKY_PARS}`;
  sky.material.fragmentShader = sky.material.fragmentShader.replace("uniform vec3 cameraDirection;", pars);
  // The panorama replaces the flat noise layer that comes with the addon.
  sky.material.fragmentShader = sky.material.fragmentShader.replace("direction.y > 0.0 && cloudCoverage > 0.0", "false");
  sky.material.fragmentShader = sky.material.fragmentShader.replace("gl_FragColor = vec4( texColor, 1.0 );", SKY_GRADE);
  const smooth = (): void => {
    const on = quality !== "low" && !software;
    if (Boolean(sky.material.defines.CLOUD_SMOOTH) === on) return;
    if (on) sky.material.defines.CLOUD_SMOOTH = 1;
    else delete sky.material.defines.CLOUD_SMOOTH;
    sky.material.needsUpdate = true;
  };
  sky.material.defines ??= {};
  smooth();
  ctx.scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(ctx.renderer);
  let envTarget: THREE.WebGLRenderTarget | null = null;
  let envKey = "";
  let time = 0;
  const previousBackground = ctx.scene.background;
  const previousEnv = ctx.scene.environment;
  let envLevel = 1;
  let look: SkyLook = skyLookFor("day", "dry");
  let scanAge = 0;
  const mirrors = new Map<THREE.MeshStandardMaterial, { map: THREE.Texture; level: number }>();

  const applyLook = (state: LightingFrameState): void => {
    const clouds = weatherClouds(state.weather);
    const skyDir = skySunDirectionFor(state.timeOfDay);
    look = skyLookFor(state.timeOfDay, state.weather);
    uniforms.sunPosition!.value.set(skyDir.x, skyDir.y, skyDir.z).multiplyScalar(4000);
    uniforms.cloudCoverage!.value = clouds.coverage;
    uniforms.cloudDensity!.value = clouds.density;
    uniforms.time!.value = time;
    uniforms.rayleigh!.value = state.timeOfDay === "night" ? 0.35 : 2.2;
    uniforms.mieCoefficient!.value = state.weather === "dry" ? 0.0027 : 0.02;
    uniforms.showSunDisc!.value = state.weather === "dry" && state.timeOfDay !== "night" ? 1 : 0;
    uniforms.lookZenith!.value.fromArray(look.zenith);
    uniforms.lookMiddle!.value.fromArray(look.middle);
    uniforms.lookHorizon!.value.fromArray(look.horizon);
    uniforms.lookSunSide!.value.fromArray(look.sunSide);
    uniforms.lookGlow!.value.fromArray(look.glow);
    uniforms.lookCloudSun!.value.fromArray(look.cloudSun);
    uniforms.lookCloudSky!.value.fromArray(look.cloudSky);
    uniforms.lookCloudBase!.value.fromArray(look.cloudBase);
    uniforms.lookGround!.value.fromArray(look.ground);
    uniforms.lookDisc!.value = look.disc;
    sky.scale.setScalar(Math.max(12000, lightingBudget(quality).cameraFar * 0.9));
  };

  const releaseMirrors = (): void => {
    for (const [material, before] of mirrors) {
      material.envMap = before.map;
      material.envMapIntensity = before.level;
    }
    mirrors.clear();
  };

  // Glass towers mirror the sky that is really there, not the daytime photo they were built with.
  const claimMirrors = (): void => {
    if (!envTarget) return;
    const texture = envTarget.texture;
    ctx.scene.traverse((object) => {
      const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!material) return;
      for (const item of Array.isArray(material) ? material : [material]) {
        const glass = item as THREE.MeshStandardMaterial;
        if (!glass.envMap || mirrors.has(glass) || !FIXED_MIRROR.test(glass.envMap.name)) continue;
        mirrors.set(glass, { map: glass.envMap, level: glass.envMapIntensity });
      }
    });
    for (const [material, before] of mirrors) {
      if (material.envMap !== texture) {
        // The two maps can differ in size, which three bakes into the shader.
        material.envMap = texture;
        material.needsUpdate = true;
      }
      // The same number also scales the sky light on a dull wall, so it never drops below the rest of the street.
      material.envMapIntensity = Math.max((before.level * look.mirror) / look.envGain, look.environment);
    }
  };

  const rebuildEnv = (state: LightingFrameState): void => {
    const key = `${state.timeOfDay}|${state.weather}|${quality}`;
    if (key === envKey && envTarget) return;
    envKey = key;
    uniforms.envPass!.value = 1;
    uniforms.envGain!.value = look.envGain;
    const previousDisc = uniforms.showSunDisc!.value;
    uniforms.showSunDisc!.value = 0;
    const skyScene = new THREE.Scene();
    const clone = new THREE.Mesh(sky.geometry, sky.material);
    clone.scale.copy(sky.scale);
    clone.frustumCulled = false;
    skyScene.add(clone);
    // A mirrored reference view turns the dome inside out for the main camera. The sky map is not mirrored,
    // and drawn that way every face would come out black and leave the city with no sky light.
    const side = sky.material.side;
    sky.material.side = THREE.BackSide;
    const old = envTarget;
    envTarget = pmrem.fromScene(skyScene, 0, 0.1, 20000, { size: software ? 32 : Math.max(256, lightingBudget(quality).envSize) });
    sky.material.side = side;
    old?.dispose();
    ctx.scene.environment = envTarget.texture;
    uniforms.envPass!.value = 0;
    uniforms.showSunDisc!.value = previousDisc;
    claimMirrors();
  };

  return {
    setEnabled(on) {
      enabled = on;
      sky.visible = on;
      ctx.scene.userData.environmentMuted = !on && !previousEnv;
      if (on && envTarget) {
        ctx.scene.environment = envTarget.texture;
        ctx.scene.environmentIntensity = envLevel;
        claimMirrors();
      }
      if (!on) {
        releaseMirrors();
        ctx.scene.background = previousBackground;
        // Dropping the map would rebuild every lit shader, so without a fallback it stays at zero strength.
        ctx.scene.environment = previousEnv ?? envTarget?.texture ?? null;
        ctx.scene.environmentIntensity = previousEnv ? 1 : 0;
      }
    },
    setQuality(q) {
      quality = q;
      envKey = "";
      clouds3d.setBudget(cloudBudget(q, software));
      smooth();
    },
    update(dt, state) {
      time += dt;
      if (!enabled) return;
      sky.position.copy(ctx.camera.position);
      applyLook(state);
      ctx.scene.background = null;
      const sun = uniforms.sunPosition!.value as THREE.Vector3;
      clouds3d.update(dt, `${state.timeOfDay}|${state.weather}`, sun.clone().normalize(), weatherClouds(state.weather).overcast);
      rebuildEnv(state);
      scanAge += 1;
      if (scanAge % 30 === 0) claimMirrors();
      ctx.hemi.color.setHex(look.hemiSky);
      ctx.hemi.groundColor.setHex(look.hemiGround);
      ctx.hemi.intensity = look.hemi;
      envLevel = look.environment;
      ctx.scene.environmentIntensity = envLevel;
      if (state.timeOfDay === "night") {
        ctx.scene.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) return;
          const material = mesh.material as THREE.MeshStandardMaterial;
          if (material?.userData?.windows) material.emissiveIntensity = 0.16;
        });
      }
    },
    resize() {},
    dispose() {
      releaseMirrors();
      ctx.scene.remove(sky);
      sky.dispose();
      clouds3d.dispose();
      envTarget?.dispose();
      pmrem.dispose();
      ctx.scene.environment = previousEnv;
      delete ctx.scene.userData.environmentMuted;
    },
    stats() {
      const picture = clouds3d.stats();
      return {
        enabled,
        cloudCoverage: Number(uniforms.cloudCoverage!.value ?? 0),
        envReady: Boolean(envTarget),
        sunElevation: Number(uniforms.sunPosition!.value.y ?? 0),
        cloudMode: "panorama",
        cloudWidth: picture.width,
        cloudHeight: picture.height,
        cloudSteps: picture.steps,
        cloudLightSteps: picture.lightSteps,
        cloudRefreshSeconds: picture.refresh,
        cloudSlices: picture.slices,
        cloudBytes: picture.bytes,
        cloudRedraws: picture.redraws,
        mirrors: mirrors.size,
      };
    },
  };
}
