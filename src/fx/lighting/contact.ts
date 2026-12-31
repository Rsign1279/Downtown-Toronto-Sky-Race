import * as THREE from "three";

const MAX_CARS = 12;
/** How far past the bodywork the darkening reaches, in metres. */
export const CONTACT_MARGIN = 1.6;

const VERT = /* glsl */ `
attribute float aStrength;
varying vec2 vPoint;
varying vec2 vHalf;
varying float vStrength;
void main() {
  vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
  vPoint = position.xz * size;
  vHalf = size * 0.5 - ${CONTACT_MARGIN.toFixed(1)};
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vStrength = aStrength * (1.0 - smoothstep(60.0, 120.0, distance(world.xyz, cameraPosition)));
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// Beside a wall of height h, the ground at distance d loses this share of its open sky.
const FRAG = /* glsl */ `
varying vec2 vPoint;
varying vec2 vHalf;
varying float vStrength;
void main() {
  vec2 q = abs(vPoint) - vHalf;
  float outside = length(max(q, 0.0));
  float inside = -min(max(q.x, q.y), 0.0);
  float sky = 0.5 * (1.0 - outside / sqrt(outside * outside + 0.81));
  float shade = sky + 0.4 * smoothstep(0.0, 0.4, inside);
  shade *= 1.0 - smoothstep(${(CONTACT_MARGIN * 0.5).toFixed(1)}, ${CONTACT_MARGIN.toFixed(1)}, outside);
  gl_FragColor = vec4(0.0, 0.0, 0.0, shade * vStrength);
}
`;

const part = new THREE.Box3();

/** Bounds of the body panels in the car's own axes. Wheels are placed later, by the first sync. */
function bodyBounds(car: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  for (const child of car.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    mesh.updateMatrix();
    box.union(part.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrix));
  }
  return box;
}

export interface ContactShadows {
  mesh: THREE.InstancedMesh;
  update(on: boolean): void;
  dispose(): void;
}

/** Soft darkening where cars meet the road, which shadow maps are too coarse to show. */
export function createContactShadows(scene: THREE.Scene): ContactShadows {
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const strength = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS), 1);
  geometry.setAttribute("aStrength", strength);
  const material = new THREE.ShaderMaterial({
    name: "car-contact-shadow",
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -40,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, MAX_CARS);
  mesh.name = "car-contact-shadows";
  mesh.userData.kind = "contact";
  mesh.frustumCulled = false;
  // Drawn before the wet road reflection, which lies on top of it.
  mesh.renderOrder = -1;
  mesh.count = 0;
  mesh.visible = false;
  scene.add(mesh);

  const bounds = new WeakMap<THREE.Object3D, THREE.Box3>();
  const center = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const turn = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  return {
    mesh,
    update(on) {
      let count = 0;
      if (on) {
        for (const car of scene.children) {
          if (car.userData.kind !== "car" || !car.visible || count >= MAX_CARS) continue;
          let box = bounds.get(car);
          if (!box) {
            box = bodyBounds(car);
            if (box.isEmpty()) continue;
            bounds.set(car, box);
          }
          const lift = car.position.y + box.min.y;
          box.getCenter(center).applyQuaternion(car.quaternion).add(car.position);
          forward.set(0, 0, 1).applyQuaternion(car.quaternion);
          turn.setFromAxisAngle(up, Math.atan2(forward.x, forward.z));
          center.y = 0.015;
          size.set(box.max.x - box.min.x + CONTACT_MARGIN * 2, 1, box.max.z - box.min.z + CONTACT_MARGIN * 2);
          mesh.setMatrixAt(count, matrix.compose(center, turn, size));
          strength.setX(count, 1 - THREE.MathUtils.smoothstep(lift, 0.3, 1.3));
          count += 1;
        }
      }
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        strength.needsUpdate = true;
      }
    },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
