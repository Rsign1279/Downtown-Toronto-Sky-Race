import * as THREE from "three";

const BLOCK = 64;

interface BlockIndex {
  version: number;
  indexVersion: number;
  // Six numbers per block of consecutive triangles: min xyz, then max xyz.
  bounds: Float32Array;
}

const indexes = new WeakMap<THREE.BufferGeometry, BlockIndex>();

function plainAttribute(geometry: THREE.BufferGeometry): THREE.BufferAttribute | null {
  const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!position || !position.isBufferAttribute || position.normalized || !(position.array instanceof Float32Array)) return null;
  return position;
}

function blockIndexOf(geometry: THREE.BufferGeometry, position: THREE.BufferAttribute): BlockIndex {
  const index = geometry.index;
  const known = indexes.get(geometry);
  if (known && known.version === position.version && known.indexVersion === (index?.version ?? -1)) return known;
  const corners = index ? index.count : position.count;
  const bounds = new Float32Array(Math.ceil(corners / (BLOCK * 3)) * 6);
  const points = position.array;
  const stride = position.itemSize;
  for (let block = 0; block * 6 < bounds.length; block += 1) {
    const at = block * 6;
    bounds.fill(Infinity, at, at + 3);
    bounds.fill(-Infinity, at + 3, at + 6);
    const end = Math.min(corners, (block + 1) * BLOCK * 3);
    for (let corner = block * BLOCK * 3; corner < end; corner += 1) {
      const vertex = (index ? index.getX(corner) : corner) * stride;
      for (let axis = 0; axis < 3; axis += 1) {
        const value = points[vertex + axis]!;
        if (value < bounds[at + axis]!) bounds[at + axis] = value;
        if (value > bounds[at + 3 + axis]!) bounds[at + 3 + axis] = value;
      }
    }
  }
  const built = { version: position.version, indexVersion: index?.version ?? -1, bounds };
  indexes.set(geometry, built);
  return built;
}

const inverse = new THREE.Matrix4();
const localRay = new THREE.Ray();
const sphere = new THREE.Sphere();
const box = new THREE.Box3();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const hit = new THREE.Vector3();

/** Three's own test, for instances, skinned meshes and other special cases. */
function nearestByThree(object: THREE.Object3D, raycaster: THREE.Raycaster, minimum: number, best: number): number {
  for (const entry of raycaster.intersectObject(object, false)) {
    if (entry.distance > minimum && entry.distance < best) best = entry.distance;
  }
  return best;
}

/**
 * Distance to the closest surface past `minimum`, or Infinity. City meshes hold tens of thousands of
 * triangles, so whole blocks are skipped when the ray misses their bounds.
 */
export function nearestHit(objects: THREE.Object3D[], raycaster: THREE.Raycaster, minimum: number): number {
  let best = Infinity;
  for (const object of objects) {
    const mesh = object as THREE.Mesh;
    const geometry = mesh.geometry;
    const material = mesh.material;
    const position = geometry && plainAttribute(geometry);
    const special = mesh as unknown as { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean };
    if (
      !position || !material || Array.isArray(material) || special.isInstancedMesh || special.isSkinnedMesh || special.isBatchedMesh ||
      geometry.morphAttributes.position || geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity ||
      mesh.raycast !== THREE.Mesh.prototype.raycast
    ) {
      best = nearestByThree(object, raycaster, minimum, best);
      continue;
    }
    if (!mesh.layers.test(raycaster.layers)) continue;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    sphere.copy(geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
    if (!raycaster.ray.intersectsSphere(sphere)) continue;
    if (raycaster.ray.origin.distanceTo(sphere.center) - sphere.radius > Math.min(best, raycaster.far)) continue;

    localRay.copy(raycaster.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    const { bounds } = blockIndexOf(geometry, position);
    const index = geometry.index;
    const corners = index ? index.count : position.count;
    const cull = material.side !== THREE.DoubleSide;
    const flip = material.side === THREE.BackSide;
    for (let block = 0; block * 6 < bounds.length; block += 1) {
      const at = block * 6;
      box.min.set(bounds[at]!, bounds[at + 1]!, bounds[at + 2]!);
      box.max.set(bounds[at + 3]!, bounds[at + 4]!, bounds[at + 5]!);
      if (!localRay.intersectsBox(box)) continue;
      const end = Math.min(corners, (block + 1) * BLOCK * 3);
      for (let corner = block * BLOCK * 3; corner + 2 < end; corner += 3) {
        a.fromBufferAttribute(position, index ? index.getX(corner) : corner);
        b.fromBufferAttribute(position, index ? index.getX(corner + 1) : corner + 1);
        c.fromBufferAttribute(position, index ? index.getX(corner + 2) : corner + 2);
        const point = flip ? localRay.intersectTriangle(c, b, a, cull, hit) : localRay.intersectTriangle(a, b, c, cull, hit);
        if (!point) continue;
        const distance = raycaster.ray.origin.distanceTo(hit.applyMatrix4(mesh.matrixWorld));
        if (distance > minimum && distance >= raycaster.near && distance <= raycaster.far && distance < best) best = distance;
      }
    }
  }
  return best;
}
