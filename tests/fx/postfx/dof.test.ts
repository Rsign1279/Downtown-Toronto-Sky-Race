import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { carLikeScore, estimateFocusDistance } from "../../../src/fx/postfx/focus";

function addCarLike(scene: THREE.Scene, position: THREE.Vector3, tagged = false, player = false): THREE.Group {
  const group = new THREE.Group();
  group.position.copy(position);
  const paint = new THREE.MeshStandardMaterial({ color: 0x336699, metalness: 0.62, roughness: 0.28 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x9ec4d8,
    metalness: 0.15,
    roughness: 0.12,
    transparent: true,
    opacity: 0.78,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.55 });
  for (let i = 0; i < 8; i++) {
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 1.6), i === 3 ? glass : i < 2 ? paint : dark));
  }
  for (let i = 0; i < 4; i++) {
    const wheel = new THREE.Group();
    wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 8), dark));
    wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 8), paint));
    group.add(wheel);
  }
  if (tagged) group.userData.kind = "car";
  if (player) group.userData.player = true;
  scene.add(group);
  return group;
}

function addDecoyBuilding(scene: THREE.Scene): THREE.Group {
  const group = new THREE.Group();
  group.position.set(0, 0, -30);
  const metal = new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.7, roughness: 0.3 });
  for (let i = 0; i < 6; i++) {
    group.add(new THREE.Mesh(new THREE.BoxGeometry(8, 20, 8), metal));
  }
  scene.add(group);
  return group;
}

describe("postfx autofocus", () => {
  it("prefers a tagged player car over a nearer decoy building", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 2.8, 8.2);
    addDecoyBuilding(scene);
    addCarLike(scene, new THREE.Vector3(0, 0.4, 0), true, true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: false });
    expect(focus).toBeGreaterThan(7.5);
    expect(focus).toBeLessThan(10.5);
    expect(carLikeScore(scene.children.find((child) => child.userData.kind === "car")!)).toBeGreaterThanOrEqual(2);
  });

  it("falls back to the nearest car-like group when tags are missing", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 2.8, 8.2);
    addDecoyBuilding(scene);
    addCarLike(scene, new THREE.Vector3(0, 0.4, 0));
    addCarLike(scene, new THREE.Vector3(0, 0.4, -18));
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: false });
    expect(focus).toBeGreaterThan(7.5);
    expect(focus).toBeLessThan(10.5);
  });

  it("uses chase and cockpit defaults when no car is present", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 2.8, 8.2);
    const chase = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: false });
    const cockpit = estimateFocusDistance(scene, camera, { cameraMode: "cockpit", inMenu: false, inReplay: false });
    expect(chase).toBeGreaterThan(8);
    expect(chase).toBeLessThan(9.2);
    expect(cockpit).toBeGreaterThanOrEqual(12);
  });

  it("focuses a locked chase view on the facade ahead when no car is in frame", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 8, 36);
    camera.lookAt(0, 10, 0);
    camera.updateMatrixWorld();
    addCarLike(scene, new THREE.Vector3(0, 0.4, 48), true, true);
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(24, 20, 1),
      new THREE.MeshStandardMaterial({ color: 0x778899 }),
    );
    wall.position.set(0, 10, 6);
    scene.add(wall);
    scene.updateMatrixWorld(true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: false });
    expect(focus).toBeGreaterThan(24);
    expect(focus).toBeLessThan(36);
  });

  it("ignores a car behind the camera and focuses the view ahead", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 18, 40);
    camera.lookAt(0, 18, 0);
    camera.updateMatrixWorld();
    addCarLike(scene, new THREE.Vector3(0, 0.4, 52), true, true);
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(30, 24, 1),
      new THREE.MeshStandardMaterial({ color: 0x8899aa }),
    );
    wall.position.set(0, 18, 8);
    scene.add(wall);
    scene.updateMatrixWorld(true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "look", inMenu: true, inReplay: false });
    expect(focus).toBeGreaterThan(20);
    expect(focus).toBeLessThan(40);
  });

  it("focuses a locked skyline view on the facade instead of a distant car", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(-180, 42, 80);
    camera.lookAt(-260, 70, -40);
    camera.updateMatrixWorld();
    addCarLike(scene, new THREE.Vector3(-1235, 0.4, -345), true, true);
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(80, 60, 2),
      new THREE.MeshStandardMaterial({ color: 0x6688aa }),
    );
    wall.position.set(-230, 56, -10);
    wall.lookAt(-180, 42, 80);
    scene.add(wall);
    scene.updateMatrixWorld(true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: false });
    expect(focus).toBeGreaterThan(20);
    expect(focus).toBeLessThan(140);
  });

  it("keeps skyline focus on nearby facades when the center ray slips through a gap", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 18, 40);
    camera.lookAt(0, 18, 0);
    camera.updateMatrixWorld();
    const near = new THREE.MeshStandardMaterial({ color: 0x6688aa });
    const left = new THREE.Mesh(new THREE.BoxGeometry(16, 28, 2), near);
    left.position.set(-8, 18, 8);
    const right = new THREE.Mesh(new THREE.BoxGeometry(16, 28, 2), near);
    right.position.set(8, 18, 8);
    const far = new THREE.Mesh(new THREE.BoxGeometry(8, 20, 2), near);
    far.position.set(0, 18, -80);
    scene.add(left, right, far);
    scene.updateMatrixWorld(true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "look", inMenu: false, inReplay: false });
    expect(focus).toBeGreaterThan(20);
    expect(focus).toBeLessThan(50);
  });

  it("focuses overhead cameras on the city below", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 420, 40);
    camera.lookAt(0, 0, 0);
    addCarLike(scene, new THREE.Vector3(0, 0.4, 0), true, true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "overhead", inMenu: false, inReplay: true });
    expect(focus).toBeGreaterThan(300);
  });

  it("ignores instanced traffic and hidden ghosts when picking a car to focus", () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4200);
    camera.position.set(0, 2.8, 20);
    const traffic = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshStandardMaterial(), 1);
    traffic.userData.kind = "car";
    traffic.setMatrixAt(0, new THREE.Matrix4().makeTranslation(400, 0, 400));
    scene.add(traffic);
    addCarLike(scene, new THREE.Vector3(0, 0.4, 10), true).visible = false;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(200, 80, 1), new THREE.MeshStandardMaterial());
    wall.position.set(0, 0, -60);
    scene.add(wall);
    scene.updateMatrixWorld(true);
    const focus = estimateFocusDistance(scene, camera, { cameraMode: "chase", inMenu: false, inReplay: true });
    expect(focus).toBeGreaterThan(70);
    expect(focus).toBeLessThan(90);
  });
});
