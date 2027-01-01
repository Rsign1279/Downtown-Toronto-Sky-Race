import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { cityRelief, measureBounce, type BounceLight, type Relief } from "../../../src/fx/lighting/bounce";
import { createGi, skyLight, WALL_GAIN } from "../../../src/fx/lighting/gi";
import { skyLookFor } from "../../../src/fx/lighting/look";
import { sunDirectionFor } from "../../../src/fx/lighting/sun";
import type { LightingContext, LightingFrameState, LightingTimeOfDay } from "../../../src/fx/lighting/types";

type Triple = [number, number, number];
const SUN: Record<LightingTimeOfDay, Triple> = {
  day: [1.75, 1.58, 1.3], morning: [1.72, 1.08, 0.56], dusk: [1.2, 0.62, 0.3], night: [0.1, 0.12, 0.16],
};
const lightFor = (time: LightingTimeOfDay): BounceLight => ({
  sun: SUN[time], toSun: sunDirectionFor(time), sky: skyLight(skyLookFor(time, "dry")),
});
const sum = (v: Triple): number => v[0] + v[1] + v[2];

/** One long wall with a warm face at the given distance to the west, and optionally a block to the east. */
const wall = (west: number, east = Infinity, deck = false): Relief => ({
  height: (x) => (x < -west ? 30 : x > east ? 60 : 0),
  albedo: () => [0.58, 0.45, 0.33],
  covered: () => deck,
});
const fromEast = (sky: Triple = [0.5, 0.53, 0.6]): BounceLight => ({ sun: [1.7, 1.5, 1.2], toSun: { x: 0.77, y: 0.64, z: 0 }, sky });

describe("light bounced between the street and the walls", () => {
  it("is warm beside a sunlit wall, lands on the side that faces it, and is gone in the open", () => {
    const near = measureBounce(wall(10), 0, 0, fromEast());
    expect(near.up[0] / near.up[2]).toBeGreaterThan(1.5);
    expect(near.west[0]).toBeGreaterThan(near.east[0] * 4);
    const open = measureBounce(wall(400), 0, 0, fromEast());
    expect(sum(open.up) + sum(open.west)).toBe(0);
    expect(open.openUp).toBeCloseTo(1, 5);
  });

  it("needs the sun to reach the wall", () => {
    const lit = measureBounce(wall(10), 0, 0, fromEast());
    const behind = measureBounce(wall(10), 0, 0, { ...fromEast(), toSun: { x: -0.77, y: 0.64, z: 0 } });
    const blocked = measureBounce(wall(10, 14), 0, 0, { ...fromEast(), toSun: { x: 0.95, y: 0.3, z: 0 } });
    expect(sum(behind.west)).toBeLessThan(sum(lit.west) * 0.4);
    expect(sum(blocked.west)).toBeLessThan(sum(lit.west) * 0.4);
  });

  it("warms real shaded pavement beside sunlit walls by at least 0.05 and keeps it darker than sun", () => {
    const light = lightFor("day");
    const ground = (x: number, z: number): Triple => {
      const probe = measureBounce(cityRelief(), x, z, light);
      expect(probe.litGround).toBeLessThan(0.3);
      return light.sky.map((v, c) => v * (0.42 + 0.58 * probe.openUp) + probe.up[c]! * WALL_GAIN) as Triple;
    };
    const shade = ground(-1355, 120);
    expect(shade[0] / shade[2]).toBeGreaterThan(light.sky[0] / light.sky[2] + 0.05);
    const inSun = light.sky.map((v, c) => v + light.sun[c]! * light.toSun.y);
    expect(shade[1]).toBeLessThan(inSun[1]! * 0.6);
  });

  it("fades to almost nothing at night and stays grey under rain", () => {
    const day = measureBounce(cityRelief(), -1355, 120, lightFor("day"));
    const night = measureBounce(cityRelief(), -1355, 120, lightFor("night"));
    expect(sum(night.up)).toBeLessThan(sum(day.up) * 0.12);
    const sky = skyLight(skyLookFor("day", "rain"));
    expect(Math.abs(sky[0] / sky[2] - 1)).toBeLessThan(0.15);
  });

  it("darkens the space under the expressway", () => {
    const open = measureBounce(wall(60), 0, 0, fromEast());
    const under = measureBounce(wall(60, Infinity, true), 0, 0, fromEast());
    expect(under.openUp).toBeLessThan(open.openUp * 0.3);
    expect(under.litGround).toBe(0);
    expect(sum(under.floor)).toBeLessThan(sum(open.floor) * 0.4);
  });
});

describe("the bounce in the running scene", () => {
  const state = (timeOfDay: LightingTimeOfDay): LightingFrameState => ({
    timeOfDay, weather: "dry", wetness: 0, cameraMode: "chase", speedKmh: 0, inReplay: false, inMenu: false,
  });
  const setup = () => {
    const scene = new THREE.Scene();
    const material = new THREE.MeshStandardMaterial();
    const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.9, 0.74), 1.75);
    const hemi = new THREE.HemisphereLight();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), material), sun, sun.target, hemi);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-1365, 2.8, 117);
    camera.lookAt(-1345, 2.8, 122);
    camera.updateMatrixWorld();
    const gi = createGi({ scene, camera, sun, hemi, quality: "high" } as unknown as LightingContext);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    const step = (time: LightingTimeOfDay = "day", dt = 1 / 60): void => {
      const dir = sunDirectionFor(time);
      gi.update(dt, state(time), new THREE.Vector3(dir.x, dir.y, dir.z));
    };
    step();
    material.onBeforeCompile(shader as never, null as never);
    return { gi, camera, shader, step, sun, hemi };
  };

  it("adds no texture, follows instanced and batched meshes, and switches off cleanly", () => {
    const { gi, shader } = setup();
    const samplers = (text: string): number => (text.match(/sampler2D|samplerCube/g) ?? []).length;
    expect(samplers(shader.fragmentShader)).toBe(samplers(THREE.ShaderLib.physical.fragmentShader));
    expect(shader.vertexShader).toMatch(/giWorld = instanceMatrix \* giWorld/);
    expect(shader.vertexShader).toMatch(/giWorld = batchingMatrix \* giWorld/);
    expect(shader.uniforms.giEnabled!.value).toBe(1);
    gi.setEnabled(false);
    expect(shader.uniforms.giEnabled!.value).toBe(0);
    gi.dispose();
  });

  it("never pops while driving and only measures a few spots a frame", () => {
    const { gi, camera, shader, step } = setup();
    let measured = Number(gi.stats().measured);
    for (let i = 0; i < 240; i++) {
      const before = (shader.uniforms.giWest!.value as THREE.Vector3).clone();
      camera.position.x += 0.9;
      camera.position.z += 0.26;
      camera.updateMatrixWorld();
      step();
      const after = shader.uniforms.giWest!.value as THREE.Vector3;
      expect(after.distanceTo(before)).toBeLessThan(0.05);
      const now = Number(gi.stats().measured);
      expect(now - measured).toBeLessThanOrEqual(3);
      measured = now;
    }
    gi.dispose();
  });

  it("takes the new light at once when the time of day changes and leaves the flat fill alone", () => {
    const { gi, shader, step, sun, hemi } = setup();
    const day = (shader.uniforms.giUp!.value as THREE.Vector4).x;
    const fill = hemi.color.getHex();
    sun.intensity = 0.16;
    step("night");
    expect((shader.uniforms.giUp!.value as THREE.Vector4).x).toBeLessThan(day * 0.15);
    expect(hemi.color.getHex()).toBe(fill);
    gi.dispose();
  });
});
