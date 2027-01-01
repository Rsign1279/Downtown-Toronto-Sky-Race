import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { createModule } from "../../../src/fx/cars";
import { lookFor, REFLECTION_SHADER } from "../../../src/fx/cars/env";
import { buildCar, LODS, type CarGeometry } from "../../../src/fx/cars/factory";
import { STYLES } from "../../../src/fx/cars/styles";
import type { FxContext, FxState } from "../../../src/fx/cars/types";
import { createCarView } from "../../../src/render/carMesh";
import { CAMERA_FOLLOW_RATE, followBlend } from "../../../src/render/cameraFollow";
import { CARS } from "../../../src/sim/cars";
import type { CarDefinition } from "../../../src/sim/types";
import { drawDriverView, driverCamera, holes, type DriverView } from "./driverView";

const build = (def: CarDefinition, lod: (typeof LODS)[number]): CarGeometry =>
  buildCar(STYLES[def.id as keyof typeof STYLES], lod, { radius: def.wheelRadius, width: def.wheelWidth });

/** Share of a screen rectangle, in clip units, that satisfies a test. */
function share(view: DriverView, x0: number, x1: number, y0: number, y1: number, test: (part: string | null) => boolean): number {
  let hit = 0;
  let all = 0;
  for (let column = 0; column < view.width; column++) {
    for (let row = 0; row < view.height; row++) {
      const { x, y, pixel } = view.spot(column, row);
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      all++;
      if (test(pixel.part)) hit++;
    }
  }
  return hit / all;
}

describe("view from the driver's seat", () => {
  for (const def of CARS) {
    for (const lod of LODS) {
      it(`${def.id} closes the gap between dash and hood at ${lod} detail`, () => {
        const view = drawDriverView(build(def, lod), def, 480);
        expect(holes(view)).toEqual([]);
        // The lowest line of the frame is inside the car from door to door.
        expect(share(view, -1, 1, -1, -0.97, (part) => part !== null)).toBe(1);
      });
    }

    it(`${def.id} frames the road with a cabin and leaves the middle clear`, () => {
      const car = build(def, "high");
      for (const part of ["cabinPillars", "cabinHeader", "cabinMirror"]) expect(car.parts).toContain(part);
      const view = drawDriverView(car, def, 480);
      const cabin = (part: string | null): boolean => part === "cockpit";
      // A header along the whole top edge, thin enough to keep the sky.
      expect(share(view, -0.75, 0.75, 0.965, 1, cabin)).toBe(1);
      expect(share(view, -0.7, -0.3, 0.6, 0.76, cabin)).toBe(0);
      expect(share(view, 0.3, 0.7, 0.6, 0.76, cabin)).toBe(0);
      for (const side of [-1, 1]) {
        // Pillars lean through the upper corners: at the frame edge lower down, further in at the top.
        const across = (y: number): number[] => {
          const out: number[] = [];
          for (let x = 0.45; x < 0.999; x += 0.004) if (cabin(view.at(side * x, y).part)) out.push(x);
          return out;
        };
        const low = across(0.5);
        const high = across(0.78);
        expect(low.length).toBeGreaterThan(4);
        expect(high.length).toBeGreaterThan(8);
        expect(Math.min(...high)).toBeLessThan(Math.min(...low) - 0.05);
        expect(Math.min(...high)).toBeGreaterThan(0.72);
        expect(share(view, side < 0 ? -1 : 0.9, side < 0 ? -0.9 : 1, 0, 0.25, cabin)).toBe(0);
      }
      // Small mirror at the top centre.
      expect(share(view, -0.1, 0.1, 0.74, 0.82, cabin)).toBe(1);
      expect(share(view, -1, 1, 0.3, 0.58, cabin)).toBeLessThan(0.12);
      // The road itself: nothing of the car from below the hood line up to the mirror.
      expect(share(view, -0.7, 0.7, -0.1, 0.6, (part) => part !== null)).toBe(0);
    });
  }

  it("keeps the cabin frame inside the view frustum of the real camera", () => {
    for (const def of CARS) {
      const position = build(def, "high").meshes.get("cockpit")!.getAttribute("position");
      const frustum = new THREE.Frustum();
      const camera = driverCamera(def);
      frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const seen = { left: 0, right: 0, top: 0 };
      const p = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i);
        if (!frustum.containsPoint(p)) continue;
        p.project(camera);
        if (p.y > 0.3 && p.x < -0.6) seen.left++;
        if (p.y > 0.3 && p.x > 0.6) seen.right++;
        if (p.y > 0.6 && Math.abs(p.x) < 0.25) seen.top++;
      }
      for (const [where, count] of Object.entries(seen)) expect(count, `${def.id} ${where}`).toBeGreaterThan(10);
    }
  });

  it("gives the race car a switch panel with coloured caps and the road cars a trimmed dash", () => {
    for (const def of CARS) {
      const car = build(def, "high");
      const race = def.id === "lakeshore-rs";
      expect(car.parts.includes("switchPanel")).toBe(race);
      expect(car.parts.includes("dashTrim") && car.parts.includes("glovebox")).toBe(!race);
      const color = car.meshes.get("cockpit")!.getAttribute("color");
      const hues = new Set<string>();
      for (let i = 0; i < color.count; i++) {
        const rgb = [color.getX(i), color.getY(i), color.getZ(i)];
        if (Math.max(...rgb) > 1.5 && Math.min(...rgb) < 0.6) hues.add(rgb.map((v) => v.toFixed(1)).join());
      }
      expect(hues.size).toBe(race ? 4 : 0);
    }
  });
});

describe("cabin at speed", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stays around the camera although that trails the car", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const view = createCarView(CARS[0]!, true);
    scene.add(view.group);
    const module = createModule({ THREE, scene, camera, renderer: null, sun: null, hemi: null, city: null, quality: "high" } as unknown as FxContext);
    module.attach([view], null);
    const state: FxState = { timeOfDay: "day", weather: "dry", wetness: 0, cameraMode: "cockpit", speedKmh: 250, inReplay: false, inMenu: false };
    const shell = view.group.getObjectByName("fx-car-high")!;
    const yaw = 0.8;
    view.group.rotation.y = yaw;
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const seat = forward.clone().multiplyScalar(0.15).setY(0.65);
    const settle = (speed: number): number => {
      // What the follow in main.ts settles at, 60 frames a second.
      const k = followBlend(1 / 60, CAMERA_FOLLOW_RATE);
      const trail = ((speed / 60) * (1 - k)) / k;
      camera.position.copy(seat).addScaledVector(forward, -trail);
      module.update(1 / 60, state);
      return trail;
    };
    settle(0);
    expect(shell.position.length()).toBeLessThan(1e-6);
    const trail = settle(70);
    expect(trail).toBeGreaterThan(0.8);
    expect(shell.position.z).toBeCloseTo(-trail, 5);
    expect(shell.position.x).toBeCloseTo(0, 5);
    // Outside views get the car back where physics has it.
    camera.position.set(0, 3, -8);
    module.update(1 / 60, { ...state, cameraMode: "chase" });
    expect(shell.position.length()).toBe(0);
    module.dispose();
  });
});

describe("street reflection after dark", () => {
  it("draws soft facades and lamp streaks instead of window grids and lamp dots", () => {
    for (const weather of ["dry", "rain", "snow"] as const) {
      for (const time of ["dusk", "night"] as const) {
        const look = lookFor(time, weather);
        expect(look.panes, `${time} ${weather}`).toBe(0);
        expect(look.windows).toBeGreaterThan(0);
        expect(look.lamps).toBeGreaterThan(0);
        expect(look.lamps).toBeLessThan(3);
      }
      expect(lookFor("day", weather).panes).toBe(1);
      expect(lookFor("day", weather).lamps).toBe(0);
    }
    // Window panes only count where `panes` lets them, and no lamp is a small disc.
    expect(REFLECTION_SHADER).toMatch(/pane \* lit \* panes/);
    expect(REFLECTION_SHADER).not.toMatch(/smoothstep\(0\.99\d+, 0\.999\d*, dot\(d, at\)\)/);
  });
});
