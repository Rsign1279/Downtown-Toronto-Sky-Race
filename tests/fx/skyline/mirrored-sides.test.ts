import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShadows } from "../../../src/fx/lighting/shadows";
import { createSky } from "../../../src/fx/lighting/sky";
import type { LightingFrameState } from "../../../src/fx/lighting/types";
import { syncMirroredSides } from "../../../src/fx/skyline/viewpoints";
import { mockCanvas } from "../lighting/mock-gl";

const DAY: LightingFrameState = {
  timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false,
};

function world() {
  const renderer = new THREE.WebGLRenderer({ canvas: mockCanvas() });
  renderer.setSize(800, 450, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 4000);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  const hemi = new THREE.HemisphereLight();
  scene.add(sun, sun.target, hemi);
  const add = (side: THREE.Side): THREE.MeshStandardMaterial => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ side }));
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh.material;
  };
  const front = add(THREE.FrontSide);
  const back = add(THREE.BackSide);
  const both = add(THREE.DoubleSide);
  const draw = (): void => renderer.render(scene, camera);
  // What a time of day change does: a new sky map makes three look up every lit program again.
  const rebuild = (): void => {
    for (const material of [front, back, both]) material.needsUpdate = true;
    draw();
  };
  const normalsTurned = (material: THREE.Material): boolean => {
    const entry = (renderer as unknown as { properties: { get(m: unknown): { currentProgram: { program: { shaders: Array<{ source: string }> } } } } })
      .properties.get(material);
    return entry.currentProgram.program.shaders.some((shader) => shader.source.includes("#define FLIP_SIDED"));
  };
  const programs = (): number => renderer.info.programs?.length ?? 0;
  const ctx = { THREE, scene, camera, renderer, sun, hemi, city: new THREE.Group(), quality: "high" as const };
  return { renderer, scene, front, back, both, draw, rebuild, normalsTurned, programs, ctx };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mirrored reference views", () => {
  it("still sees the sky when the sky map is redrawn on entering, during and after a view", () => {
    const w = world();
    const sides: THREE.Side[] = [];
    const original = THREE.PMREMGenerator.prototype.fromScene;
    vi.spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(function (this: THREE.PMREMGenerator, scene, ...rest) {
      // The dome is a closed box around the camera, so only its inner faces can be seen.
      sides.push(((scene.children[0] as THREE.Mesh).material as THREE.Material).side);
      return original.call(this, scene, ...rest);
    });
    const sky = createSky(w.ctx);
    const sun = new THREE.Vector3(0.4, 0.8, -0.4).normalize();
    const dome = (w.scene.getObjectByName("lighting-sky") as THREE.Mesh).material as THREE.Material;
    sky.update(1 / 60, { ...DAY, timeOfDay: "morning" }, sun);
    syncMirroredSides(w.scene, true);
    sky.update(1 / 60, DAY, sun);
    sky.update(1 / 60, { ...DAY, timeOfDay: "dusk" }, sun);
    expect(dome.side).toBe(THREE.FrontSide);
    syncMirroredSides(w.scene, false);
    sky.update(1 / 60, DAY, sun);
    expect(dome.side).toBe(THREE.BackSide);
    expect(sides).toEqual([THREE.BackSide, THREE.BackSide, THREE.BackSide, THREE.BackSide]);
    sky.dispose();
  });

  it("keeps the sun on the right walls when shaders are rebuilt during and after a view", () => {
    const w = world();
    w.draw();
    const before = [w.front, w.back, w.both].map(w.normalsTurned);
    expect(before).toEqual([false, true, false]);
    syncMirroredSides(w.scene, true);
    w.rebuild();
    expect([w.front.side, w.back.side, w.both.side]).toEqual([THREE.BackSide, THREE.FrontSide, THREE.DoubleSide]);
    expect([w.front, w.back, w.both].map(w.normalsTurned)).toEqual(before);
    syncMirroredSides(w.scene, false);
    w.draw();
    expect([w.front, w.back, w.both].map(w.normalsTurned)).toEqual(before);
    w.rebuild();
    expect([w.front, w.back, w.both].map(w.normalsTurned)).toEqual(before);
  });

  it("does not add programs on repeated switches", () => {
    const w = world();
    const cycle = (): void => {
      for (const on of [true, false]) {
        syncMirroredSides(w.scene, on);
        w.rebuild();
      }
    };
    w.draw();
    cycle();
    const settled = w.programs();
    for (let i = 0; i < 6; i += 1) cycle();
    expect(w.programs()).toBe(settled);
  });

  it("chains patches made before and after it, including the sun cascades", () => {
    const w = world();
    const calls: string[] = [];
    w.front.onBeforeCompile = () => void calls.push("earlier");
    w.front.customProgramCacheKey = () => "earlier";
    syncMirroredSides(w.scene, true);
    const shadows = createShadows(w.ctx);
    shadows.setEnabled(true);
    shadows.update(1 / 60, DAY, new THREE.Vector3(0.4, 0.8, -0.4).normalize());
    const inner = w.front.onBeforeCompile;
    w.front.onBeforeCompile = (shader, renderer) => {
      inner.call(w.front, shader, renderer);
      calls.push("later");
    };
    w.rebuild();
    expect(calls).toContain("earlier");
    expect(calls.at(-1)).toBe("later");
    expect(w.front.customProgramCacheKey()).toMatch(/^earlier.*mirrored-view.*csm/);
    expect(w.front.defines?.USE_CSM).toBe(1);
    expect(w.normalsTurned(w.front)).toBe(false);
    shadows.dispose();
  });

  it("casts the same faces into shadow maps and gives everything back afterwards", () => {
    const w = world();
    w.back.shadowSide = THREE.DoubleSide;
    const stock = w.both.onBeforeCompile;
    const key = w.front.customProgramCacheKey();
    syncMirroredSides(w.scene, true);
    syncMirroredSides(w.scene, true);
    expect([w.front.shadowSide, w.back.shadowSide, w.both.shadowSide]).toEqual([THREE.BackSide, THREE.DoubleSide, null]);
    syncMirroredSides(w.scene, false);
    expect([w.front.shadowSide, w.back.shadowSide, w.both.shadowSide]).toEqual([null, THREE.DoubleSide, null]);
    expect([w.front.side, w.back.side, w.both.side]).toEqual([THREE.FrontSide, THREE.BackSide, THREE.DoubleSide]);
    expect(w.front.customProgramCacheKey()).toBe(key);
    expect(w.both.onBeforeCompile).toBe(stock);
    expect(w.front.userData).toEqual({});
  });
});
