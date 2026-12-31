import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EmitterBoost } from "../../../src/fx/postfx/emitters";

function peak(color: THREE.Color): number {
  return Math.max(color.r, color.g, color.b);
}

describe("postfx emitters", () => {
  it("boosts signs, lamps, signals, cars, windows, and tower rings into HDR", () => {
    const scene = new THREE.Scene();
    const city = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 2, 8),
      new THREE.MeshStandardMaterial({ color: 0xd9dde2 }),
    );
    shaft.name = "cn-tower-shaft";
    shaft.position.set(4, 1, -3);
    city.add(shaft);

    const signs = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 0.4),
      new THREE.MeshStandardMaterial({ color: 0xffffff }),
    );
    signs.name = "street-signs";
    city.add(signs);

    const lamps = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 6, 6),
      new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffd27a, emissiveIntensity: 1 }),
    );
    lamps.name = "street-lamps";
    city.add(lamps);

    const signals = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 6, 6),
      new THREE.MeshStandardMaterial({ color: 0x3dcc6a, emissive: 0x1f8a3e, emissiveIntensity: 1 }),
    );
    signals.name = "traffic-lamps";
    city.add(signals);

    const windows = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffe2a8,
      emissiveIntensity: 0.85,
    });
    windows.userData.windows = true;
    city.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), windows));

    const head = new THREE.MeshStandardMaterial({ color: 0xf4f1de, emissive: 0xf2e6b8, emissiveIntensity: 1.65 });
    const tail = new THREE.MeshStandardMaterial({ color: 0x8d1d24, emissive: 0x6a1016, emissiveIntensity: 1.6 });
    const body = new THREE.MeshStandardMaterial({ color: 0x336699, metalness: 0.6, roughness: 0.3 });
    scene.add(city);
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.08), head));
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.08), tail));
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.4, 2), body));

    const boost = new EmitterBoost();
    boost.attach(scene, city);
    boost.update("night", "rain");

    const signMat = signs.material as THREE.MeshStandardMaterial;
    const lampMat = lamps.material as THREE.MeshStandardMaterial;
    const signalMat = signals.material as THREE.MeshStandardMaterial;
    expect(signMat.emissiveIntensity).toBeGreaterThan(2);
    expect(lampMat.emissiveIntensity).toBeGreaterThan(5);
    expect(signalMat.emissiveIntensity).toBeGreaterThan(4);
    expect(head.emissiveIntensity).toBeGreaterThan(5);
    expect(tail.emissiveIntensity).toBeGreaterThan(4);
    expect(windows.emissiveIntensity).toBeGreaterThan(1.8);
    expect(peak(body.emissive)).toBe(0);

    const glow = scene.getObjectByName("cn-tower-glow") as THREE.Mesh;
    const glowMat = glow.material as THREE.MeshBasicMaterial;
    expect(peak(glowMat.color)).toBeGreaterThan(4);

    boost.update("day", "dry");
    expect(lampMat.emissiveIntensity).toBeLessThan(1.3);
    expect((signs.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeLessThan(0.3);

    boost.dispose();
    expect(lampMat.emissiveIntensity).toBe(1);
    expect(scene.getObjectByName("postfx-emitters")).toBeUndefined();
  });

  it("writes depth for glowing lamps, so surfaces drawn later cannot cover them", () => {
    const scene = new THREE.Scene();
    const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 1);
    lamps.name = "street-lamps";
    scene.add(lamps);
    const boost = new EmitterBoost();
    boost.attach(scene, null);
    boost.update("night", "dry", new THREE.Vector3());
    const core = scene.getObjectByName("postfx-lamp-core") as THREE.Mesh;
    expect(core.visible).toBe(true);
    expect((core.material as THREE.Material).depthWrite).toBe(true);
    boost.dispose();
  });
});
