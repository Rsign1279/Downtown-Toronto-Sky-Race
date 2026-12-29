import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { lightingBudget } from "../../../src/fx/lighting/budgets";
import {
  chaseCameraNearPlayer,
  coverCascadeCamera,
  createSunCascades,
  maxFarFor,
  PLAYER_SPAWN,
  shadowCameraContainsPoint,
} from "../../../src/fx/lighting/cascades";
import { overcastSoftness, penumbraRadius, snapTexel } from "../../../src/fx/lighting/shadows";
import { sunDirectionFor } from "../../../src/fx/lighting/sun";

const here = dirname(fileURLToPath(import.meta.url));
const shadowsSource = readFileSync(resolve(here, "../../../src/fx/lighting/shadows.ts"), "utf8");

describe("soft shadow stress", () => {
  it("grows the penumbra as caster-to-receiver distance grows", () => {
    const lightSize = 0.04;
    const blockerDepth = 11.2;
    const samples = [11.2, 12, 14, 18, 24, 36].map((receiverDepth) =>
      penumbraRadius(lightSize, receiverDepth, blockerDepth),
    );
    expect(samples[0]).toBe(0);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!).toBeGreaterThan(samples[i - 1]!);
      expect(Number.isFinite(samples[i]!)).toBe(true);
    }
    const near = penumbraRadius(lightSize, 12, 11.2);
    const far = penumbraRadius(lightSize, 18, 11.2);
    expect(far / near).toBeGreaterThan(5);
  });

  it("keeps contact shadows sharp and distant shadows wide", () => {
    expect(penumbraRadius(0.05, 8, 8)).toBe(0);
    expect(penumbraRadius(0.05, 7.5, 8)).toBe(0);
    expect(penumbraRadius(0.05, 20, 8)).toBeGreaterThan(penumbraRadius(0.05, 10, 8));
  });

  it("scales penumbra with light size and stays finite for tiny blockers", () => {
    const small = penumbraRadius(0.02, 16, 10);
    const large = penumbraRadius(0.08, 16, 10);
    expect(large).toBeGreaterThan(small);
    expect(Number.isFinite(penumbraRadius(0.04, 12, 0))).toBe(true);
    expect(penumbraRadius(0.04, 12, 0)).toBeGreaterThan(0);
    expect(Number.isFinite(penumbraRadius(0.04, 12, -4))).toBe(true);
  });

  it("uses a PCSS penumbra that widens with receiver-minus-blocker gap", () => {
    expect(shadowsSource).toContain("shadowCoord.z - avgBlocker");
    expect(shadowsSource).toMatch(/penumbra\s*=\s*max\(\s*1\.0,\s*shadowRadius\s*\)/);
    expect(shadowsSource).toContain("blockerCount");
  });

  it("softens rain and snow without producing non-finite radii", () => {
    for (const weather of ["dry", "rain", "snow"] as const) {
      const softness = overcastSoftness(weather);
      expect(Number.isFinite(softness)).toBe(true);
      expect(softness).toBeGreaterThan(0);
    }
    expect(overcastSoftness("rain")).toBeGreaterThan(overcastSoftness("snow"));
    expect(overcastSoftness("snow")).toBeGreaterThan(overcastSoftness("dry"));
  });

  it("snaps stably so a still cascade origin does not shimmer", () => {
    const texel = (280 * 2) / 1024;
    const snapped = snapTexel(-1235.18, texel);
    expect(snapTexel(snapped, texel)).toBe(snapped);
    expect(snapTexel(snapped + texel * 0.2, texel)).toBe(snapped);
    expect(snapTexel(10.3, 0)).toBe(10.3);
  });

  it("builds real CSM splits for medium and high quality", () => {
    expect(lightingBudget("low").cascades).toBe(1);
    expect(lightingBudget("medium").cascades).toBe(2);
    expect(lightingBudget("high").cascades).toBe(3);
    expect(maxFarFor("high")).toBeGreaterThan(maxFarFor("medium"));
    expect(maxFarFor("medium")).toBeGreaterThan(maxFarFor("low"));

    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 4200);
    chaseCameraNearPlayer(camera);
    const scene = new THREE.Scene();
    scene.add(camera);
    const dir = sunDirectionFor("day");
    const sunDirection = new THREE.Vector3(dir.x, dir.y, dir.z);

    for (const quality of ["medium", "high"] as const) {
      const budget = lightingBudget(quality);
      const csm = createSunCascades(
        camera,
        scene,
        quality,
        budget.cascades,
        budget.shadowMapSize,
        sunDirection,
        1.75,
      );
      csm.update();
      expect(csm.lights.length).toBe(budget.cascades);
      expect(csm.fade).toBe(true);
      const near = csm.lights[0]!;
      coverCascadeCamera(near, camera.position);
      const player = new THREE.Vector3(PLAYER_SPAWN.x, PLAYER_SPAWN.y, PLAYER_SPAWN.z);
      coverCascadeCamera(near, player);
      expect(shadowCameraContainsPoint(near, camera.position)).toBe(true);
      expect(shadowCameraContainsPoint(near, player)).toBe(true);
      const far = csm.lights[csm.lights.length - 1]!;
      const nearWidth = near.shadow.camera.right - near.shadow.camera.left;
      const farWidth = far.shadow.camera.right - far.shadow.camera.left;
      expect(farWidth).toBeGreaterThan(nearWidth);
      csm.remove();
      csm.dispose();
    }
  });
});
