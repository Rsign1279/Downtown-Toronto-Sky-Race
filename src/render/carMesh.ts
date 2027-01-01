import * as THREE from "three";
import type { CarDefinition } from "../sim/types";
import type { VehicleTelemetry } from "../sim/types";

export interface CarRig {
  def: CarDefinition;
  wheels: THREE.Group[];
  paint: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  damagePanel: THREE.Mesh;
  cabinParts: THREE.Object3D[];
  /**
   * Plain lamp state from the last sync, null before the first one. Post-processing scales the emissive
   * intensities above every frame, so they cannot be read back as "headlights on" or "braking".
   */
  lights: { headlight: number; braking: boolean } | null;
  /** Recorded speed in metres per second while a replay places the car. */
  replaySpeed: number;
}

export interface CarView {
  group: THREE.Group;
  rig: CarRig;
  sync(telemetry: VehicleTelemetry, dt: number, headlight: number): void;
  setCabinVisible(visible: boolean): void;
}

function addBox(
  group: THREE.Group,
  material: THREE.Material,
  size: [number, number, number],
  position: [number, number, number],
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

export function createCarView(def: CarDefinition, withBeam = false): CarView {
  const group = new THREE.Group();
  group.userData.kind = "car";
  const paint = new THREE.MeshStandardMaterial({ color: def.paint, metalness: 0.62, roughness: 0.28 });
  const accent = new THREE.MeshStandardMaterial({ color: def.accent, metalness: 0.25, roughness: 0.42 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x9ec4d8,
    metalness: 0.15,
    roughness: 0.12,
    transparent: true,
    opacity: 0.78,
  });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.92 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xd5dbe2, metalness: 0.75, roughness: 0.28 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.55 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xf4f1de, emissive: 0xf2e6b8, emissiveIntensity: 0.35 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x8d1d24, emissive: 0x6a1016, emissiveIntensity: 0.4 });
  const dent = new THREE.MeshStandardMaterial({ color: 0x3a332c, metalness: 0.2, roughness: 0.7 });

  const floor = -def.cgHeight + def.rideHeight;
  const bodyH = def.height * 0.28;
  const bodyY = floor + bodyH * 0.55;
  const nose = def.length * 0.46;
  const tailZ = -def.length * 0.46;
  const hatch = def.id === "queen-compact";
  const winged = def.id === "lakeshore-rs" || def.id === "don-valley-v8";

  const cabinParts: THREE.Object3D[] = [];
  addBox(group, paint, [def.width * 0.9, bodyH, def.length * 0.78], [0, bodyY, -def.length * 0.02]);
  addBox(group, paint, [def.width * 0.78, bodyH * 0.55, def.length * 0.28], [0, bodyY + bodyH * 0.18, nose - def.length * 0.2]);
  addBox(group, dark, [def.width * 0.92, 0.12, 0.22], [0, floor + 0.1, nose - 0.04]);
  addBox(group, dark, [def.width * 0.92, 0.12, 0.2], [0, floor + 0.1, tailZ + 0.04]);
  addBox(group, dark, [def.width * 0.86, 0.08, def.length * 0.7], [0, floor + 0.06, 0]);
  addBox(group, dark, [0.12, 0.08, 0.18], [-def.width * 0.48, bodyY + 0.08, def.length * 0.08]);
  addBox(group, dark, [0.12, 0.08, 0.18], [def.width * 0.48, bodyY + 0.08, def.length * 0.08]);

  const cabinLen = hatch ? def.length * 0.4 : def.length * 0.32;
  const cabinZ = hatch ? -def.length * 0.06 : -def.length * 0.08;
  cabinParts.push(addBox(group, glass, [def.width * 0.68, def.height * 0.26, cabinLen], [0, bodyY + bodyH * 0.72, cabinZ]));
  cabinParts.push(addBox(group, paint, [def.width * 0.7, 0.06, cabinLen * 0.92], [0, bodyY + bodyH * 0.72 + def.height * 0.14, cabinZ]));

  addBox(group, accent, [def.width * 0.16, 0.025, def.length * 0.62], [0, bodyY + bodyH * 0.52, 0.02]);
  addBox(group, lamp, [0.28, 0.1, 0.08], [-def.width * 0.28, bodyY + 0.02, nose + 0.02]);
  addBox(group, lamp, [0.28, 0.1, 0.08], [def.width * 0.28, bodyY + 0.02, nose + 0.02]);
  addBox(group, tail, [0.3, 0.09, 0.06], [-def.width * 0.28, bodyY + 0.04, tailZ - 0.02]);
  addBox(group, tail, [0.3, 0.09, 0.06], [def.width * 0.28, bodyY + 0.04, tailZ - 0.02]);
  const damagePanel = addBox(group, dent, [def.width * 0.22, 0.08, 0.18], [def.width * 0.28, bodyY + 0.12, nose - 0.2]);
  damagePanel.visible = false;

  if (winged) {
    addBox(group, dark, [0.08, 0.16, 0.08], [-def.width * 0.28, bodyY + bodyH * 0.7, tailZ + 0.18]);
    addBox(group, dark, [0.08, 0.16, 0.08], [def.width * 0.28, bodyY + bodyH * 0.7, tailZ + 0.18]);
    addBox(group, accent, [def.width * 0.78, 0.05, 0.28], [0, bodyY + bodyH * 0.95, tailZ + 0.16]);
  }

  const beam = withBeam ? new THREE.SpotLight(0xfff1cc, 0, 70, 0.55, 0.38, 1.15) : null;
  if (beam) {
    beam.position.set(0, bodyY + 0.1, nose);
    beam.target.position.set(0, bodyY - 0.4, nose + 18);
    group.add(beam, beam.target);
  }

  const wheels: THREE.Group[] = [];
  const spin = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const wheel = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(def.wheelRadius, def.wheelRadius, def.wheelWidth, 20), rubber);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(def.wheelRadius * 0.58, def.wheelRadius * 0.58, def.wheelWidth + 0.02, 14),
      rim,
    );
    hub.rotation.z = Math.PI / 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(def.wheelWidth + 0.03, def.wheelRadius * 0.9, 0.05), dark);
    wheel.add(tire, hub, spoke);
    group.add(wheel);
    wheels.push(wheel);
  }

  const rig: CarRig = { def, wheels, paint, lamp, tail, damagePanel, cabinParts, lights: null, replaySpeed: 0 };
  const sync = (telemetry: VehicleTelemetry, dt: number, headlight: number) => {
    group.position.set(telemetry.position.x, telemetry.position.y, telemetry.position.z);
    group.quaternion.set(telemetry.orientation.x, telemetry.orientation.y, telemetry.orientation.z, telemetry.orientation.w);
    lamp.emissiveIntensity = 0.25 + headlight * 1.4;
    tail.emissiveIntensity = telemetry.brakeLights ? 1.6 : 0.35;
    rig.lights = { headlight, braking: telemetry.brakeLights };
    if (beam) beam.intensity = telemetry.headlights ? headlight * 160 : 0;
    damagePanel.visible = telemetry.damage > 0.08;
    paint.color.setHex(def.paint);
    if (telemetry.damage > 0) paint.color.offsetHSL(0, -0.08 * telemetry.damage, -0.12 * telemetry.damage);
    telemetry.wheels.forEach((wheel, index) => {
      const view = wheels[index];
      if (!view) return;
      const local = new THREE.Vector3(wheel.worldPos.x, wheel.worldPos.y, wheel.worldPos.z);
      group.worldToLocal(local);
      view.position.copy(local);
      spin[index] = (spin[index] ?? 0) + wheel.omega * dt;
      view.rotation.order = "YXZ";
      view.rotation.y = wheel.steer;
      view.rotation.x = spin[index] ?? 0;
    });
  };

  return {
    group,
    rig,
    sync,
    setCabinVisible(visible: boolean) {
      for (const part of cabinParts) part.visible = visible;
    },
  };
}
