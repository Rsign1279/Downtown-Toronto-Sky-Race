import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { nearestHit } from "../../../src/fx/postfx/raycast";

function byThree(objects: THREE.Object3D[], raycaster: THREE.Raycaster, minimum: number): number {
  return raycaster.intersectObjects(objects, false).find((hit) => hit.distance > minimum)?.distance ?? Infinity;
}

describe("focus raycast", () => {
  it("returns the same distance as three for every kind of mesh", () => {
    const front = new THREE.MeshBasicMaterial();
    const back = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const both = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const objects: THREE.Object3D[] = [];
    [front, back, both].forEach((material, i) => {
      const indexed = new THREE.Mesh(new THREE.TorusKnotGeometry(6, 2, 120, 16), material);
      indexed.position.set(i * 14 - 14, 0, -30 - i * 9);
      indexed.rotation.set(i, 0.4, 0);
      const loose = new THREE.Mesh(new THREE.SphereGeometry(5, 40, 30).toNonIndexed(), material);
      loose.position.set(8 - i * 11, 6, -60);
      loose.scale.set(1.4, 0.7, 1);
      objects.push(indexed, loose);
    });
    const instances = new THREE.InstancedMesh(new THREE.BoxGeometry(4, 4, 4), front, 3);
    [-12, 0, 12].forEach((x, i) => instances.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, -8, -22)));
    objects.push(instances);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400, 60, 60), front);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -12;
    objects.push(ground);
    for (const object of objects) object.updateMatrixWorld();

    const camera = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
    camera.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    raycaster.near = 0.2;
    raycaster.far = 300;
    let hits = 0;
    for (let y = -0.95; y <= 0.95; y += 0.1) {
      for (let x = -0.95; x <= 0.95; x += 0.1) {
        raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
        for (const minimum of [0.45, 40]) {
          const expected = byThree(objects, raycaster, minimum);
          const actual = nearestHit(objects, raycaster, minimum);
          if (Number.isFinite(expected)) {
            hits += 1;
            expect(actual).toBeCloseTo(expected, 6);
          } else expect(actual).toBe(Infinity);
        }
      }
    }
    expect(hits).toBeGreaterThan(200);
  });

  it("notices when a geometry changes", () => {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
    const raycaster = new THREE.Raycaster(new THREE.Vector3(0.1, 0.2, 5), new THREE.Vector3(0, 0, -1));
    expect(nearestHit([wall], raycaster, 0)).toBeCloseTo(5);
    wall.geometry.translate(0, 0, -3);
    expect(nearestHit([wall], raycaster, 0)).toBeCloseTo(8);
  });
});
