import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGi } from "../../../src/fx/lighting/gi";
import { createModule } from "../../../src/fx/lighting/index";
import { createShadows } from "../../../src/fx/lighting/shadows";
import type { LightingFrameState, LightingQuality } from "../../../src/fx/lighting/types";
import { mockCanvas, type CascadeUpload } from "./mock-gl";

const SUN = new THREE.Vector3(0.4, 0.8, -0.4).normalize();
const DAY: LightingFrameState = {
  timeOfDay: "day",
  weather: "dry",
  wetness: 0,
  cameraMode: "chase",
  speedKmh: 0,
  inReplay: false,
  inMenu: false,
};

function makeWorld() {
  const uploads: CascadeUpload[] = [];
  const renderer = new THREE.WebGLRenderer({ canvas: mockCanvas(uploads) });
  renderer.setSize(800, 450, false);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0, 1, 100);
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
  camera.position.set(0, 3, 10);
  camera.lookAt(0, 0, 0);
  const sun = new THREE.DirectionalLight(0xffffff, 1.35);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  mesh.frustumCulled = false;
  scene.add(sun, sun.target, hemi, mesh);
  const ctx = { THREE, scene, camera, renderer, sun, hemi, city: new THREE.Group(), quality: "high" as LightingQuality };
  return { ctx, mesh, uploads };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("switching lighting on a live scene", () => {
  it.each([
    ["high", "medium", "high"],
    ["medium", "high", "medium"],
    ["high", "off", "high"],
  ])("uploads the active cascade splits after %s, %s, %s", (...steps) => {
    const { ctx, uploads } = makeWorld();
    const shadows = createShadows(ctx);
    const gi = createGi(ctx);
    for (const step of steps) {
      shadows.setEnabled(step !== "off");
      if (step !== "off") shadows.setQuality(step as LightingQuality);
      const before = uploads.length;
      for (let i = 0; i < 3; i += 1) {
        shadows.update(1 / 60, DAY, SUN);
        gi.update(1 / 60, DAY, SUN);
        shadows.preRender?.(DAY);
        ctx.renderer.render(ctx.scene, ctx.camera);
      }
      if (step === "off") {
        expect(uploads.slice(before).filter((item) => item.cascades > 0)).toEqual([]);
        continue;
      }
      const cascades = step === "high" ? 3 : 2;
      // Three skips scalars that have not changed, so read the last value each program received.
      const latest = (name: string) => uploads.filter((item) => item.name.startsWith(name) && item.cascades === cascades).at(-1);
      const splits = uploads.slice(before).filter((item) => item.name.startsWith("CSM_cascades")).at(-1);
      expect(splits?.cascades).toBe(cascades);
      const values = splits?.value as number[];
      expect(values).toHaveLength(cascades * 2);
      expect(values[0]).toBe(0);
      expect(values.at(-1)).toBe(1);
      expect(latest("shadowFar")?.value).toBe(step === "high" ? 780 : 520);
    }
  });

  it("lights the mirror with the same ambient level as the main view", () => {
    const element = () => ({
      style: {},
      dataset: {},
      append() {},
      appendChild() {},
      remove() {},
      addEventListener() {},
      querySelector: () => null,
    });
    vi.stubGlobal("document", { getElementById: () => null, createElement: element, body: element() });
    vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem() {} } });
    const { ctx } = makeWorld();
    const lighting = createModule(ctx);
    ctx.camera.position.set(0, 50, 10);
    const seen: Array<{ view: string; hemi: number; environment: number }> = [];
    const render = ctx.renderer.render.bind(ctx.renderer);
    ctx.renderer.render = (scene, camera) => {
      if (scene === ctx.scene) {
        seen.push({
          view: camera === ctx.camera ? "main" : "mirror",
          hemi: ctx.hemi.intensity,
          environment: ctx.scene.environmentIntensity,
        });
      }
      render(scene, camera);
    };
    for (let i = 0; i < 2; i += 1) {
      ctx.hemi.intensity = 1.05;
      lighting.update(1 / 60, DAY);
      lighting.preRender();
      ctx.renderer.render(ctx.scene, ctx.camera);
    }
    expect(seen.map((item) => item.view)).toContain("mirror");
    expect(seen.map((item) => item.view)).toContain("main");
    for (const item of seen) {
      expect(item.hemi).toBeCloseTo(0.26);
      expect(item.environment).toBeLessThanOrEqual(0.16);
    }
    lighting.dispose();
  });

  it.each(["day", "dusk"] as const)("switches the sky off at %s without rebuilding shaders, then restores it", (timeOfDay) => {
    const element = () => ({
      style: {},
      dataset: {},
      append() {},
      appendChild() {},
      remove() {},
      addEventListener() {},
      querySelector: () => null,
    });
    vi.stubGlobal("document", { getElementById: () => null, createElement: element, body: element() });
    vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem() {} } });
    const { ctx } = makeWorld();
    const lighting = createModule(ctx);
    const frame = () => {
      for (let i = 0; i < 3; i += 1) {
        lighting.update(1 / 60, { ...DAY, timeOfDay });
        lighting.preRender();
        ctx.renderer.render(ctx.scene, ctx.camera);
      }
      return { level: ctx.scene.environmentIntensity, map: ctx.scene.environment };
    };
    const on = frame();
    expect(on.level).toBeGreaterThan(0);
    expect(on.map).toBeTruthy();
    lighting.setEnabled("sky", false);
    const off = frame();
    expect(off.level).toBe(0);
    expect(off.map).toBe(on.map);
    lighting.setEnabled("sky", true);
    expect(frame()).toEqual(on);
    lighting.dispose();
  });

  it("keeps global illumination on for materials that outlive a scene rebuild", () => {
    const { ctx, mesh } = makeWorld();
    const first = createGi(ctx);
    first.update(1 / 60, DAY, SUN);
    first.dispose();
    createGi(ctx).update(1 / 60, DAY, SUN);
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: "", fragmentShader: "" };
    mesh.material.onBeforeCompile(shader as never, ctx.renderer);
    expect(shader.uniforms.giEnabled?.value).toBe(1);
  });
});
