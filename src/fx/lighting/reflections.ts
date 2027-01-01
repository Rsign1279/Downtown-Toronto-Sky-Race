import { renderScale, softwareRenderer } from "../../render/software";
import * as THREE from "three";
import type { SceneHaze } from "../postfx/volumetrics";
import { lightingBudget } from "./budgets";
import type { FeatureRuntime, LightingContext, LightingFrameState, LightingQuality } from "./types";

export function fresnelSchlick(cosTheta: number, f0 = 0.02): number {
  const m = THREE.MathUtils.clamp(1 - cosTheta, 0, 1);
  return f0 + (1 - f0) * m * m * m * m * m;
}

export function mirrorPoint(point: THREE.Vector3, planeY: number): THREE.Vector3 {
  return new THREE.Vector3(point.x, 2 * planeY - point.y, point.z);
}

export function projectPixel(
  point: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): { x: number; y: number } {
  const projected = point.clone().project(camera);
  return {
    x: (projected.x * 0.5 + 0.5) * width,
    y: (-projected.y * 0.5 + 0.5) * height,
  };
}

export function geometricReflectionPixel(
  marker: THREE.Vector3,
  planeY: number,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): { x: number; y: number } {
  return projectPixel(mirrorPoint(marker, planeY), camera, width, height);
}

export function reflectionMarkerError(): number {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  camera.position.set(0, 8, 24);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const marker = new THREE.Vector3(2, 6, -4);
  const a = geometricReflectionPixel(marker, 0, camera, 1280, 720);
  const mirrored = mirrorPoint(marker, 0);
  const b = projectPixel(mirrored, camera, 1280, 720);
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function applyObliqueClip(camera: THREE.PerspectiveCamera, plane: THREE.Plane, clipBias: number): void {
  const clipPlane = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const projection = camera.projectionMatrix;
  const q = new THREE.Vector4(
    (Math.sign(clipPlane.x) + projection.elements[8]!) / projection.elements[0]!,
    (Math.sign(clipPlane.y) + projection.elements[9]!) / projection.elements[5]!,
    -1,
    (1 + projection.elements[10]!) / projection.elements[14]!,
  );
  clipPlane.multiplyScalar(2 / clipPlane.dot(q));
  projection.elements[2] = clipPlane.x;
  projection.elements[6] = clipPlane.y;
  projection.elements[10] = clipPlane.z + 1 - clipBias;
  projection.elements[14] = clipPlane.w;
}

// Shared by both mirrors and filled from the haze the volumetric pass last drew.
const hazeUniforms = {
  hazeFog: { value: 0 },
  hazeAerial: { value: 0 },
  hazeAmbient: { value: new THREE.Vector3() },
  hazeSun: { value: new THREE.Vector3() },
  hazeSunDirection: { value: new THREE.Vector3(0, 1, 0) },
  // Distance over which the mirror hands over to the plain fogged lake.
  fadeNear: { value: 1500 },
  fadeFar: { value: 9800 },
};

export function syncReflectionHaze(scene: THREE.Scene): typeof hazeUniforms {
  const haze = scene.userData.haze as SceneHaze | undefined;
  if (scene.fog && "far" in scene.fog) {
    hazeUniforms.fadeNear.value = scene.fog.near;
    hazeUniforms.fadeFar.value = scene.fog.far;
  }
  hazeUniforms.hazeFog.value = haze?.fog ?? 0;
  hazeUniforms.hazeAerial.value = haze?.aerial ?? 0;
  if (haze) {
    hazeUniforms.hazeAmbient.value.copy(haze.ambient);
    hazeUniforms.hazeSun.value.copy(haze.sun);
    hazeUniforms.hazeSunDirection.value.copy(haze.sunDirection);
  }
  return hazeUniforms;
}

function makeReflectorMaterial(kind: "water" | "road"): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // The mirror sits a few centimetres above the surface, too close for the depth buffer at a distance.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -32,
    uniforms: {
      tDiffuse: { value: null },
      textureMatrix: { value: new THREE.Matrix4() },
      wetness: { value: 0 },
      time: { value: 0 },
      roughness: { value: kind === "water" ? 0.12 : 0.28 },
      water: { value: kind === "water" ? 1 : 0 },
      tDepth: { value: null },
      mirrorInverse: { value: new THREE.Matrix4() },
      ...hazeUniforms,
    },
    vertexShader: `
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vWorld;
      varying vec3 vView;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vUv = textureMatrix * world;
        vec4 mv = viewMatrix * world;
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float wetness;
      uniform float time;
      uniform float roughness;
      uniform float water;
      uniform sampler2D tDepth;
      uniform mat4 mirrorInverse;
      uniform float hazeFog;
      uniform float hazeAerial;
      uniform vec3 hazeAmbient;
      uniform vec3 hazeSun;
      uniform vec3 hazeSunDirection;
      uniform float fadeNear;
      uniform float fadeFar;
      varying vec4 vUv;
      varying vec3 vWorld;
      varying vec3 vView;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      // Haze thickness along a path, the closed form of what the volumetric pass adds up in steps.
      float hazeDepth(float path, float rise) {
        float k = 0.028 * max(rise, 1e-3);
        return hazeFog * (1.0 - exp(-k * path)) / k + hazeAerial * 0.0065 * (path - (1.0 - exp(-0.0032 * path)) / 0.0032);
      }
      // The volumetric pass only sees as far as the surface. This adds the rest of the light's way.
      vec3 throughHaze(vec3 color, vec2 uv, vec3 ray) {
        if (hazeFog + hazeAerial <= 0.0) return color;
        float raw = texture2D(tDepth, uv).r;
        vec4 point = mirrorInverse * vec4(vec3(uv, raw) * 2.0 - 1.0, 1.0);
        float total = raw >= 1.0 ? 420.0 : min(length(point.xyz / point.w), 420.0);
        float near = min(distance(cameraPosition, vWorld), 420.0);
        float before = exp(-hazeDepth(near, ray.y));
        float after = exp(-hazeDepth(max(total, near), ray.y));
        float c = dot(ray, hazeSunDirection);
        float phase = 0.6156 / (12.5663706 * pow(max(1.3844 - 1.24 * c, 1e-3), 1.5));
        vec3 light = hazeAmbient + hazeSun * (0.35 + phase * 2.4);
        float keep = (1.0 - 0.46 * min(1.0 - after, 0.38)) / (1.0 - 0.46 * min(1.0 - before, 0.38));
        return color * keep + light * (before - after) * 0.7;
      }
      void main() {
        vec2 uv = vUv.xy / max(vUv.w, 1e-4);
        float away = distance(cameraPosition, vWorld);
        // Ripples finer than a pixel would alias into speckle. Far water is smeared up and down instead.
        float fine = 1.0 - smoothstep(0.4, 2.2, max(length(dFdx(vWorld.xz)), length(dFdy(vWorld.xz))));
        float ripple = (water > 0.5 ? 0.0055 : 0.0018 * wetness) * fine;
        uv += ripple * vec2(
          sin(vWorld.x * 0.85 + time * 1.1) + 0.4 * sin(vWorld.z * 1.35 + time * 0.7),
          cos(vWorld.z * 0.78 + time * 0.85) + 0.4 * cos(vWorld.x * 1.15 - time * 0.6)
        );
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        uv = clamp(uv, 0.001, 0.999);
        float blur = roughness * (1.0 - wetness * 0.75) * (water > 0.5 ? 0.014 : 0.007);
        vec3 refl = texture2D(tDiffuse, uv).rgb;
        refl += texture2D(tDiffuse, uv + vec2(blur, 0.0)).rgb;
        refl += texture2D(tDiffuse, uv - vec2(blur, 0.0)).rgb;
        float tall = blur + (1.0 - fine) * water * 0.03;
        refl += texture2D(tDiffuse, clamp(uv + vec2(0.0, tall), 0.001, 0.999)).rgb;
        if (water > 0.5) {
          refl += texture2D(tDiffuse, clamp(uv - vec2(0.0, tall), 0.001, 0.999)).rgb;
          refl += texture2D(tDiffuse, clamp(uv + vec2(0.0, tall * 2.0), 0.001, 0.999)).rgb;
          refl += texture2D(tDiffuse, clamp(uv - vec2(0.0, tall * 2.0), 0.001, 0.999)).rgb;
          refl /= 7.0;
        } else refl *= 0.25;
        vec3 viewDir = normalize(cameraPosition - vWorld);
        refl = throughHaze(refl, uv, vec3(-viewDir.x, abs(viewDir.y), -viewDir.z));
        float fres = 0.04 + 0.96 * pow(1.0 - clamp(abs(viewDir.y), 0.0, 1.0), 4.0);
        float puddle = smoothstep(0.22, 0.7, hash(floor(vWorld.xz * 0.28)) * 0.55 + wetness);
        float alpha = (water > 0.5 ? mix(0.06, 0.98, fres) : wetness * puddle * mix(0.45, 0.96, fres)) * inside;
        alpha *= 1.0 - smoothstep(fadeNear, fadeFar, away);
        // Wind breaks up the picture with distance and leaves the blue of the lake.
        if (water > 0.5) alpha *= mix(1.0, 0.5, smoothstep(500.0, 2600.0, away) * (1.0 - fine * 0.5));
        if (alpha < 0.03) discard;
        gl_FragColor = vec4(refl, alpha);
      }
    `,
  });
}

export function createReflections(ctx: LightingContext): FeatureRuntime {
  let enabled = true;
  let quality: LightingQuality = ctx.quality;
  let budget = lightingBudget(quality);
  let wetness = 0;
  let skipped = true;
  let time = 0;
  let frame = 0;
  let width = 512;
  let height = 288;
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
  });
  const textureMatrix = new THREE.Matrix4();
  const lakeMat = makeReflectorMaterial("water");
  const roadMat = makeReflectorMaterial("road");
  const overlays = new THREE.Group();
  overlays.name = "lighting-planar-reflections";
  ctx.scene.add(overlays);
  const reflectCam = ctx.camera.clone();
  // CPU rasterizers reuse the mirror while the view is still, refreshing moving props like the shadow maps do.
  const compact = softwareRenderer(ctx.renderer);
  const lastMatrix = new THREE.Matrix4();
  let heldFrames = Infinity;
  let heldLook = "";

  const rebuildSize = (): void => {
    const size = ctx.renderer.getSize(new THREE.Vector2()).multiplyScalar(renderScale(ctx.renderer));
    const nextWidth = Math.max(64, Math.floor(size.x * budget.reflectionScale));
    const nextHeight = Math.max(64, Math.floor(size.y * budget.reflectionScale));
    if (nextWidth === width && nextHeight === height && target.width === width) return;
    heldFrames = Infinity;
    width = nextWidth;
    height = nextHeight;
    target.setSize(width, height);
  };

  const ensureOverlays = (): void => {
    if (overlays.children.length > 0 || !ctx.city) return;
    let lake = ctx.city.getObjectByName("lake-ontario") as THREE.Mesh | undefined;
    if (!lake) {
      ctx.scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!lake && mesh.isMesh && (mesh.userData.kind === "water" || mesh.userData.surface === "water")) lake = mesh;
      });
    }
    if (lake) {
      const mesh = new THREE.Mesh(lake.geometry, lakeMat);
      mesh.position.copy(lake.position);
      mesh.position.y = 0.04;
      mesh.rotation.copy(lake.rotation);
      mesh.name = "lighting-lake-reflector";
      mesh.userData.kind = "water";
      mesh.userData.surface = "water";
      overlays.add(mesh);
    }
    let roads = ctx.city.getObjectByName("roads") as THREE.Mesh | undefined;
    if (!roads) {
      ctx.scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!roads && mesh.isMesh && (mesh.userData.kind === "road" || mesh.userData.surface === "asphalt") && mesh.name !== "lighting-road-reflector") {
          roads = mesh;
        }
      });
    }
    if (roads) {
      const mesh = new THREE.Mesh(roads.geometry, roadMat);
      mesh.position.y = 0.04;
      mesh.name = "lighting-road-reflector";
      mesh.userData.kind = "road";
      mesh.userData.surface = "asphalt";
      overlays.add(mesh);
    }
  };

  const visible = (state: LightingFrameState): boolean => {
    if (!enabled) return false;
    if (ctx.camera.position.y < 0.05) return false;
    const lakeRelevant = ctx.camera.position.z < -900 || ctx.camera.position.y > 40;
    if (state.wetness < 0.12 && !lakeRelevant) return false;
    return true;
  };

  return {
    setEnabled(on) {
      if (enabled !== on) heldFrames = Infinity;
      enabled = on;
      overlays.visible = on;
      if (!on) skipped = true;
    },
    setQuality(q) {
      quality = q;
      budget = lightingBudget(q);
      rebuildSize();
    },
    update(dt, state) {
      time += dt;
      wetness = state.wetness;
      skipped = !visible(state);
      ensureOverlays();
      const lakeMesh = overlays.getObjectByName("lighting-lake-reflector");
      overlays.visible = enabled;
      if (lakeMesh) lakeMesh.visible = enabled && Boolean(lakeMat.uniforms.tDiffuse!.value);
      lakeMat.uniforms.time!.value = time;
      roadMat.uniforms.time!.value = time;
      roadMat.uniforms.wetness!.value = state.wetness;
      lakeMat.uniforms.wetness!.value = Math.max(state.wetness, 0.55);
      const roadMesh = overlays.getObjectByName("lighting-road-reflector");
      if (roadMesh) roadMesh.visible = enabled && state.wetness > 0.12;
    },
    preRender(state) {
      skipped = !visible(state);
      const lakeMesh = overlays.getObjectByName("lighting-lake-reflector");
      if (skipped) {
        if (lakeMesh) lakeMesh.visible = false;
        return;
      }
      frame += 1;
      if (quality !== "high" && frame % 2 !== 0 && lakeMat.uniforms.tDiffuse!.value) return;
      ensureOverlays();
      rebuildSize();
      const planeY = 0.04;
      ctx.camera.updateMatrixWorld(true);
      const camPos = new THREE.Vector3();
      ctx.camera.getWorldPosition(camPos);
      reflectCam.position.set(camPos.x, 2 * planeY - camPos.y, camPos.z);
      const look = new THREE.Vector3();
      ctx.camera.getWorldDirection(look);
      const targetLook = camPos.clone().add(look);
      reflectCam.up.set(0, -1, 0);
      reflectCam.lookAt(targetLook.x, 2 * planeY - targetLook.y, targetLook.z);
      reflectCam.projectionMatrix.copy(ctx.camera.projectionMatrix);
      reflectCam.projectionMatrix.elements[8]! *= -1;
      reflectCam.projectionMatrix.elements[12]! *= -1;
      reflectCam.updateMatrixWorld(true);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
      plane.applyMatrix4(reflectCam.matrixWorldInverse);
      applyObliqueClip(reflectCam, plane, 0.003);
      textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      textureMatrix.multiply(reflectCam.projectionMatrix);
      textureMatrix.multiply(reflectCam.matrixWorldInverse);
      lakeMat.uniforms.textureMatrix!.value.copy(textureMatrix);
      roadMat.uniforms.textureMatrix!.value.copy(textureMatrix);
      syncReflectionHaze(ctx.scene);
      lakeMat.uniforms.tDepth!.value = target.depthTexture;
      roadMat.uniforms.tDepth!.value = target.depthTexture;
      lakeMat.uniforms.tDiffuse!.value = target.texture;
      roadMat.uniforms.tDiffuse!.value = target.texture;
      const mirror = overlays.getObjectByName("lighting-lake-reflector");
      if (mirror) mirror.visible = true;
      const look2 = `${state.timeOfDay}|${state.weather}`;
      heldFrames += 1;
      if (compact && heldFrames < 6 && heldLook === look2 &&
        textureMatrix.elements.every((value, i) => Math.abs(value - lastMatrix.elements[i]!) < 1e-3)) return;
      heldFrames = 0;
      heldLook = look2;
      lastMatrix.copy(textureMatrix);
      lakeMat.uniforms.mirrorInverse!.value.copy(reflectCam.projectionMatrix).invert();
      roadMat.uniforms.mirrorInverse!.value.copy(lakeMat.uniforms.mirrorInverse!.value);

      overlays.visible = false;
      const current = ctx.renderer.getRenderTarget();
      const xr = ctx.renderer.xr.enabled;
      const shadowAuto = ctx.renderer.shadowMap.autoUpdate;
      ctx.renderer.xr.enabled = false;
      ctx.renderer.shadowMap.autoUpdate = false;
      ctx.renderer.setRenderTarget(target);
      ctx.renderer.clear();
      ctx.renderer.render(ctx.scene, reflectCam);
      ctx.renderer.setRenderTarget(current);
      ctx.renderer.xr.enabled = xr;
      ctx.renderer.shadowMap.autoUpdate = shadowAuto;
      overlays.visible = enabled;
    },
    resize() {
      rebuildSize();
    },
    dispose() {
      ctx.scene.remove(overlays);
      target.dispose();
      lakeMat.dispose();
      roadMat.dispose();
    },
    stats() {
      return {
        enabled,
        resolution: width,
        skipped,
        wetness,
        targetCount: 1,
        lakeVisible: Boolean(overlays.getObjectByName("lighting-lake-reflector")?.visible),
        roadVisible: Boolean(overlays.getObjectByName("lighting-road-reflector")?.visible),
      };
    },
  };
}
