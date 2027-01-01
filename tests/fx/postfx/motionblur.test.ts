import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { FullscreenPass, makeColorTarget } from "../../../src/fx/postfx/gpu";
import { MotionBlurPass, motionBudget, motionStrength } from "../../../src/fx/postfx/motionblur";
import { DEFAULT_TOGGLES, type FxState } from "../../../src/fx/postfx/types";

const driving: FxState = {
  speedKmh: 155, cameraMode: "chase", inMenu: false, inReplay: false,
  timeOfDay: "day", weather: "dry", wetness: 0,
};

describe("motion blur", () => {
  it("ramps from zero at 60 to full near top speed and reduces cockpit strength", () => {
    for (const speedKmh of [NaN, 0, 60]) expect(motionStrength({ ...driving, speedKmh })).toBe(0);
    expect(motionStrength(driving)).toBeCloseTo(0.5);
    expect(motionStrength({ ...driving, speedKmh: 250 })).toBe(1);
    expect(motionStrength({ ...driving, speedKmh: 320 })).toBe(1);
    expect(motionStrength({ ...driving, inMenu: true })).toBe(0);
    expect(motionStrength({ ...driving, cameraMode: "cockpit" })).toBeCloseTo(0.11);
  });

  it("grows the gather resolution and sample budget together", () => {
    const levels = (["low", "medium", "high"] as const).map(motionBudget);
    expect(levels.map(level => level.taps)).toEqual([8, 12, 16]);
    expect(levels.map(level => level.scale)).toEqual([0.5, 0.65, 0.8]);
  });

  it("reprojects into the last rendered view and bypasses cuts, pause and zero exposure", () => {
    const draw = vi.spyOn(FullscreenPass.prototype, "draw").mockImplementation(() => {});
    const pass = new MotionBlurPass();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
    const source = makeColorTarget(400, 225);
    const output = makeColorTarget(400, 225);
    const depth = new THREE.DepthTexture(400, 225);
    const settings = { ...DEFAULT_TOGGLES };
    function frame(z: number, state = driving, dt = 1 / 60) {
      camera.position.z = z;
      camera.updateMatrixWorld();
      return pass.apply({} as THREE.WebGLRenderer, source, depth, camera, output, "high", settings, state, dt);
    }
    try {
      expect(frame(0)).toBe(false);
      expect(frame(0)).toBe(false);
      settings.motionBlur = false;
      expect(frame(-1)).toBe(false);
      const point = new THREE.Vector3(3, 1, -12);
      const previous = point.clone().project(camera);
      settings.motionBlur = true;
      expect(frame(-2)).toBe(true);
      expect(draw).toHaveBeenCalledTimes(2);
      const [, gather, target] = draw.mock.calls[0]!;
      expect(target?.width).toBe(320);
      expect(draw.mock.calls[1]![2]).toBe(output);
      const uniforms = (gather as THREE.ShaderMaterial).uniforms;
      const projected = point.project(camera).applyMatrix4(uniforms.reprojection!.value);
      expect(projected.distanceTo(previous)).toBeLessThan(1e-6);
      expect(uniforms.taps!.value).toBe(16);
      const exposure = uniforms.exposure!.value;
      settings.shutterAngle = 90;
      expect(frame(-3)).toBe(true);
      expect(uniforms.exposure!.value).toBeCloseTo(exposure / 2);
      // A software-rendered frame can cover tens of metres without a camera cut.
      expect(frame(-33, driving, 0.75)).toBe(true);
      expect(uniforms.exposure!.value).toBeCloseTo(exposure / (2 * 45), 6);
      draw.mockClear();
      expect(frame(-34, driving, 0)).toBe(false);
      expect(frame(-35, { ...driving, inReplay: true })).toBe(false);
      expect(frame(-36)).toBe(false);
      camera.rotateY(Math.PI / 2);
      expect(frame(-37)).toBe(false);
      pass.reset();
      expect(frame(-3)).toBe(false);
      settings.shutterAngle = 0;
      expect(frame(-4)).toBe(false);
      settings.shutterAngle = 180;
      camera.aspect = 1.5;
      camera.updateProjectionMatrix();
      expect(frame(-4.5)).toBe(false);
      expect(frame(-5, { ...driving, inMenu: true })).toBe(false);
      expect(frame(-6)).toBe(false);
      expect(frame(-200)).toBe(false);
      expect(frame(-201, { ...driving, cameraMode: "hood" })).toBe(false);
      expect(frame(-202, { ...driving, cameraMode: "hood", speedKmh: 30 })).toBe(false);
      expect(draw).not.toHaveBeenCalled();
    } finally {
      draw.mockRestore();
      pass.dispose();
      source.dispose();
      output.dispose();
      depth.dispose();
    }
  });
});
