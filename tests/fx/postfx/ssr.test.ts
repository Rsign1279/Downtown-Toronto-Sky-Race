import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FullscreenPass, makeColorTarget, makeHdrTarget } from "../../../src/fx/postfx/gpu";
import { createModule, STORAGE_KEY } from "../../../src/fx/postfx";
import { SsrPass, ssrStrength } from "../../../src/fx/postfx/ssr";
import { qualityBudget, type FxContext } from "../../../src/fx/postfx/types";

vi.mock("../../../src/fx/postfx/panel", () => ({
  mountPanel: () => ({ sync() {}, dispose() {} }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("screen space reflections", () => {
  it("migrates old preferences, rejects invalid SSR values and restores an explicit opt-out", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    } });
    const ctx: FxContext = {
      THREE, quality: "high", scene: new THREE.Scene(), city: null,
      camera: new THREE.PerspectiveCamera(), sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(),
      renderer: {
        capabilities: { maxSamples: 0 },
        getDrawingBufferSize: (size: THREE.Vector2) => size.set(320, 180),
        getContext: () => ({ getContextAttributes: () => ({ antialias: false }) }),
      } as unknown as THREE.WebGLRenderer,
    };
    for (const value of [undefined, "false"]) {
      storage.set(STORAGE_KEY, JSON.stringify({ look: "natural", bloom: false, ssr: value }));
      const fx = createModule(ctx);
      expect(fx.getToggles()).toMatchObject({ ssr: true, bloom: false, look: "natural" });
      fx.setEnabled("ssr", false);
      fx.dispose();
      const restored = createModule(ctx);
      expect(restored.stats()).toMatchObject({ ssr: false, bloom: false, look: "natural" });
      restored.dispose();
    }
  });

  it("fades with wetness and rejects snow, dry roads, aerial views and invalid inputs", () => {
    expect(ssrStrength(0, 3, "dry")).toBe(0);
    expect(ssrStrength(0.42, 3, "snow")).toBe(0);
    expect(ssrStrength(0.42, 420, "rain")).toBe(0);
    expect(ssrStrength(NaN, 3, "rain")).toBe(0);
    expect(ssrStrength(0.42, NaN, "rain")).toBe(0);
    const rain = ssrStrength(0.42, 3, "rain");
    expect(rain).toBeGreaterThan(ssrStrength(0.1, 3, "rain"));
    expect(rain).toBeLessThanOrEqual(ssrStrength(1, 3, "rain"));
    expect(ssrStrength(2, 3, "rain")).toBeLessThanOrEqual(1);
  });

  it.each([
    ["low", 0.25, 8],
    ["medium", 0.375, 14],
    ["high", 0.5, 22],
  ] as const)("binds %s ray budgets and reconstructs a pitched camera's world-space road hit", (quality, scale, steps) => {
    expect(qualityBudget(quality)).toMatchObject({ ssrScale: scale, ssrSteps: steps });
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.12, 2100);
    camera.position.set(17, 3, 22);
    camera.lookAt(12, 0, 0);
    camera.updateMatrixWorld();
    const hdr = makeHdrTarget(640, 360, { depth: true });
    const output = makeColorTarget(640, 360);
    const draw = vi.spyOn(FullscreenPass.prototype, "draw").mockImplementation(() => {});
    const pass = new SsrPass();
    pass.apply({} as THREE.WebGLRenderer, hdr.texture, hdr.depthTexture!, camera, output, quality, 0.42);
    const [, material, target] = draw.mock.calls[0]!;
    expect([target?.width, target?.height]).toEqual([640 * scale, 360 * scale]);
    const u = (material as THREE.ShaderMaterial).uniforms;
    expect(u.uSteps!.value).toBe(steps);
    expect(u.tDepth!.value).toBe(hdr.depthTexture);
    const road = new THREE.Vector3(13, 0, 5);
    const view = road.clone().project(camera).applyMatrix4(u.uInverseProjection!.value);
    const hit = view.clone().applyMatrix4(u.uCameraWorld!.value);
    expect(hit.distanceTo(road)).toBeLessThan(1e-6);
    // A road mirror projects a reflected point onto the pixel of its virtual image.
    const lamp = hit.clone().add(hit.clone().sub(camera.position).reflect(new THREE.Vector3(0, 1, 0)));
    const clip = lamp.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(u.uProjection!.value);
    expect(clip.distanceTo(lamp.clone().project(camera))).toBeLessThan(1e-6);
    lamp.y *= -1;
    expect(lamp.project(camera).x).toBeCloseTo(road.clone().project(camera).x, 6);
    expect(lamp.y).toBeCloseTo(road.clone().project(camera).y, 6);
    pass.dispose();
    hdr.dispose();
    output.dispose();
  });
});
