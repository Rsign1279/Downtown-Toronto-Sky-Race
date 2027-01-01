import * as THREE from "three";
import type { VehicleTelemetry } from "../../sim/types";

export const HERO_WHEEL_NAMES = ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"] as const;
export const HERO_STEER_NAMES = ["steer_FL", "steer_FR", "steer_RL", "steer_RR"] as const;

export interface HeroWheelBinding {
  wheel: THREE.Object3D | null;
  steer: THREE.Object3D | null;
  rest: THREE.Vector3;
  restPhysicsY: number | null;
}

export function findNamedNode(root: THREE.Object3D, name: string): THREE.Object3D | null {
  const exact = root.getObjectByName(name);
  if (exact) return exact;
  let found: THREE.Object3D | null = null;
  const needle = name.toLowerCase();
  root.traverse((node) => {
    if (found) return;
    if (node.name.toLowerCase() === needle) found = node;
  });
  return found;
}

export function bindHeroWheels(root: THREE.Object3D): HeroWheelBinding[] {
  return HERO_WHEEL_NAMES.map((wheelName, index) => {
    const steerName = HERO_STEER_NAMES[index];
    const wheel = findNamedNode(root, wheelName);
    const steer = steerName ? findNamedNode(root, steerName) : null;
    const pivot = steer ?? wheel;
    return {
      wheel,
      steer,
      rest: pivot ? pivot.position.clone() : new THREE.Vector3(),
      restPhysicsY: null,
    };
  });
}

export function advanceWheelSpin(telemetry: VehicleTelemetry, dt: number, spin: number[]): void {
  telemetry.wheels.forEach((wheel, index) => {
    spin[index] = (spin[index] ?? 0) + wheel.omega * dt;
  });
}

export function syncHeroWheels(
  carGroup: THREE.Group,
  bindings: HeroWheelBinding[],
  telemetry: VehicleTelemetry,
  dt: number,
  spin: number[],
): void {
  advanceWheelSpin(telemetry, dt, spin);
  applyHeroWheelPose(carGroup, bindings, telemetry, spin);
}

export function applyHeroWheelPose(
  carGroup: THREE.Group,
  bindings: HeroWheelBinding[],
  telemetry: VehicleTelemetry,
  spin: number[],
): void {
  carGroup.updateMatrixWorld(true);
  telemetry.wheels.forEach((wheel, index) => {
    const binding = bindings[index];
    if (!binding) return;
    const pivot = binding.steer ?? binding.wheel;
    if (!pivot) return;
    const local = new THREE.Vector3(wheel.worldPos.x, wheel.worldPos.y, wheel.worldPos.z);
    if (pivot.parent) pivot.parent.worldToLocal(local);
    else carGroup.worldToLocal(local);
    if (binding.restPhysicsY === null) binding.restPhysicsY = local.y;
    // Keep the authored track and wheelbase. Physics hubs sit on a narrower, shorter stance.
    pivot.position.set(binding.rest.x, binding.rest.y + (local.y - binding.restPhysicsY), binding.rest.z);
    const steerAngle = index < 2 ? wheel.steer : 0;
    if (binding.steer) {
      binding.steer.rotation.order = "YXZ";
      binding.steer.rotation.y = steerAngle;
      binding.steer.rotation.x = 0;
      binding.steer.rotation.z = 0;
      if (binding.wheel) {
        binding.wheel.rotation.order = "YXZ";
        binding.wheel.rotation.y = 0;
        binding.wheel.rotation.x = spin[index] ?? 0;
        binding.wheel.rotation.z = 0;
      }
      return;
    }
    if (!binding.wheel) return;
    binding.wheel.rotation.order = "YXZ";
    binding.wheel.rotation.y = steerAngle;
    binding.wheel.rotation.x = spin[index] ?? 0;
    binding.wheel.rotation.z = 0;
  });
}
