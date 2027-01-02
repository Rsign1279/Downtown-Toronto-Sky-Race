import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  AO_BUDGETS,
  AO_CAR_CONTACT_SCALE,
  AO_CAR_STRENGTH,
  AO_MAX_DARKENING,
  aoDistanceFade,
  aoFalloff,
  collectAoPlacements,
  isWaterObject,
} from "../../../src/fx/surfaces/occlusion";
import { SURFACES_FEATURES } from "../../../src/fx/surfaces/types";

describe("AO falloff and fade", () => {
  it("is 1 at the contact centre and 0 at the radius", () => {
    expect(aoFalloff(0, 2)).toBeCloseTo(1, 5);
    expect(aoFalloff(2, 2)).toBeCloseTo(0, 5);
  });

  it("falls smoothly between centre and edge", () => {
    const mid = aoFalloff(1, 2);
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.9);
    expect(aoFalloff(0.4, 2)).toBeGreaterThan(aoFalloff(1.2, 2));
  });

  it("keeps full strength nearby and fades to zero at the preset distance", () => {
    expect(aoDistanceFade(10, 100)).toBe(1);
    expect(aoDistanceFade(100, 100)).toBe(0);
    expect(aoDistanceFade(90, 100)).toBeGreaterThan(0);
    expect(aoDistanceFade(90, 100)).toBeLessThan(1);
  });
});

describe("AO preset budgets", () => {
  it("raises instance count and distance with quality", () => {
    expect(AO_BUDGETS.low.instances).toBeLessThan(AO_BUDGETS.medium.instances);
    expect(AO_BUDGETS.medium.instances).toBeLessThan(AO_BUDGETS.high.instances);
    expect(AO_BUDGETS.low.distance).toBeLessThan(AO_BUDGETS.high.distance);
  });

  it("caps darkening and keeps car AO inside the contact budget", () => {
    expect(AO_MAX_DARKENING).toBeLessThanOrEqual(0.35);
    expect(AO_CAR_CONTACT_SCALE).toBeLessThanOrEqual(1);
    expect(AO_CAR_STRENGTH * AO_CAR_CONTACT_SCALE).toBeLessThanOrEqual(AO_MAX_DARKENING);
    expect(AO_CAR_STRENGTH * AO_CAR_CONTACT_SCALE + 0.12).toBeLessThanOrEqual(0.45);
  });
});

describe("AO placement", () => {
  it("places canopy and trunk shade under vegetation instances", () => {
    const scene = new THREE.Scene();
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 4, 1), new THREE.MeshBasicMaterial(), 2);
    mesh.userData.kind = "vegetation";
    const dummy = new THREE.Object3D();
    dummy.position.set(10, 0, 4);
    dummy.updateMatrix();
    mesh.setMatrixAt(0, dummy.matrix);
    dummy.position.set(18, 0, 6);
    dummy.updateMatrix();
    mesh.setMatrixAt(1, dummy.matrix);
    scene.add(mesh);

    const placements = collectAoPlacements(scene, AO_BUDGETS.high.instances);
    expect(placements.filter((item) => item.kind === "canopy").length).toBe(2);
    expect(placements.filter((item) => item.kind === "trunk").length).toBe(2);
  });

  it("does not place AO on water", () => {
    const scene = new THREE.Scene();
    const water = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial());
    water.userData.kind = "water";
    water.userData.surface = "water";
    water.name = "lake-ontario";
    scene.add(water);
    expect(isWaterObject(water)).toBe(true);
    const empty = collectAoPlacements(new THREE.Scene(), 100);
    const withWater = collectAoPlacements(scene, 100);
    expect(withWater).toEqual(empty);
    expect(withWater.every((item) => item.kind !== "canopy" || item.y > 0)).toBe(true);
  });

  it("places wall shade at building bases", () => {
    const scene = new THREE.Scene();
    const placements = collectAoPlacements(scene, 80);
    expect(placements.some((item) => item.kind === "wall")).toBe(true);
    expect(placements.filter((item) => item.kind === "wall").every((item) => item.radius <= 2)).toBe(true);
  });

  it("places curb shade along streets", () => {
    const scene = new THREE.Scene();
    const placements = collectAoPlacements(scene, 80);
    expect(placements.some((item) => item.kind === "curb")).toBe(true);
  });
});

describe("AO toggle contract", () => {
  it("registers the ao feature", () => {
    expect(SURFACES_FEATURES.some((feature) => feature.id === "ao")).toBe(true);
  });
});
