import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CONTACT_MARGIN, createContactShadows } from "../../../src/fx/lighting/contact";
import { applyShadowFlags } from "../../../src/fx/lighting/scan";

function car(x: number, y: number, yaw: number): THREE.Group {
  const group = new THREE.Group();
  group.userData.kind = "car";
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.8, 4.4), new THREE.MeshStandardMaterial());
  body.position.y = 0.1;
  // Wheels hold stale positions until the car is first synced.
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.6)));
  wheel.position.set(-1230, 0, -340);
  group.add(body, wheel);
  group.position.set(x, y, 0);
  group.rotation.y = yaw;
  return group;
}

function read(mesh: THREE.InstancedMesh, index: number) {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  matrix.decompose(position, turn, size);
  return { position, size, forward: new THREE.Vector3(0, 0, 1).applyQuaternion(turn), strength: mesh.geometry.getAttribute("aStrength").getX(index) };
}

describe("contact shadows", () => {
  it("lies on the road under each visible car and follows its heading", () => {
    const scene = new THREE.Scene();
    const hidden = car(20, 0.3, 0);
    hidden.visible = false;
    scene.add(car(3, 0.3, 0.7), hidden, car(-6, 0.3, 0));
    const contact = createContactShadows(scene);
    contact.update(true);
    expect(contact.mesh.visible).toBe(true);
    expect(contact.mesh.count).toBe(2);
    const first = read(contact.mesh, 0);
    expect(first.position.x).toBeCloseTo(3);
    expect(first.position.y).toBeLessThan(0.05);
    expect(first.size.x).toBeCloseTo(1.8 + CONTACT_MARGIN * 2);
    expect(first.size.z).toBeCloseTo(4.4 + CONTACT_MARGIN * 2);
    expect(Math.atan2(first.forward.x, first.forward.z)).toBeCloseTo(0.7);
    expect(first.strength).toBe(1);
  });

  it("fades as a car leaves the ground and disappears when switched off", () => {
    const scene = new THREE.Scene();
    const jumper = car(0, 1.1, 0);
    scene.add(jumper);
    const contact = createContactShadows(scene);
    contact.update(true);
    expect(read(contact.mesh, 0).strength).toBeGreaterThan(0);
    expect(read(contact.mesh, 0).strength).toBeLessThan(1);
    jumper.position.y = 4;
    contact.update(true);
    expect(read(contact.mesh, 0).strength).toBe(0);
    contact.update(false);
    expect(contact.mesh.visible).toBe(false);
    contact.dispose();
    expect(scene.children).toEqual([jumper]);
  });

  it("never enters the shadow maps", () => {
    const scene = new THREE.Scene();
    const contact = createContactShadows(scene);
    contact.mesh.userData.surface = "concrete";
    applyShadowFlags(scene);
    expect(contact.mesh.castShadow).toBe(false);
    expect(contact.mesh.receiveShadow).toBe(false);
  });
});
