import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { getCar } from "../../../src/sim/cars";
import type { VehicleTelemetry, WheelTelemetry } from "../../../src/sim/types";
import { createCarView } from "../../../src/render/carMesh";
import {
  bindHeroCarRuntime,
  bindHeroWheels,
  classifyHeroMaterial,
  flushHeroCarLoad,
  heroCarStats,
  loadHeroCarEnabled,
  pickHeroLod,
  resetHeroCarRuntime,
  setHeroCarGltfLoader,
  applyHeroWheelPose,
  syncHeroWheels,
  toHeroPhysicalMaterial,
  wrapCreateCarView,
} from "../../../src/fx/herocar";
import { HEROCAR_STORAGE_KEY } from "../../../src/fx/herocar/persist";
import { upgradeHeroMaterials } from "../../../src/fx/herocar/materials";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = { ...initial };
  return {
    get length() {
      return Object.keys(data).length;
    },
    clear() {
      for (const key of Object.keys(data)) delete data[key];
    },
    getItem(key: string) {
      return data[key] ?? null;
    },
    key(index: number) {
      return Object.keys(data)[index] ?? null;
    },
    removeItem(key: string) {
      delete data[key];
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

function namedMesh(name: string, materialName: string, extras: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({ color: 0x888888, ...extras });
  material.name = materialName;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.4), material);
  mesh.name = name;
  return mesh;
}

function mockHeroScene(lod: number): THREE.Group {
  const root = new THREE.Group();
  root.name = `lod${lod}`;
  root.add(namedMesh("body", "paint", { color: 0x224466, metalness: 0.4, roughness: 0.3 }));
  root.add(namedMesh("glass", "glass", { color: 0x88aacc, transparent: true, opacity: 0.4 }));
  const glass = root.getObjectByName("glass") as THREE.Mesh;
  (glass.material as THREE.MeshPhysicalMaterial).transmission = 0.8;
  root.add(namedMesh("lamp", "headlight", { emissive: 0xf2e6b8, emissiveIntensity: 0.2 }));
  root.add(namedMesh("tail", "taillight", { emissive: 0x6a1016, emissiveIntensity: 0.2 }));
  for (const name of ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"]) {
    const wheel = new THREE.Group();
    wheel.name = name;
    wheel.add(namedMesh(`${name}-tire`, "rubber"));
    if (name === "wheel_FL" || name === "wheel_FR") {
      const steer = new THREE.Group();
      steer.name = name === "wheel_FL" ? "steer_FL" : "steer_FR";
      const caliper = namedMesh(`${name}-caliper`, "metal");
      steer.add(caliper);
      steer.add(wheel);
      root.add(steer);
    } else {
      root.add(wheel);
    }
  }
  return root;
}

function wheel(partial: Partial<WheelTelemetry> = {}): WheelTelemetry {
  return {
    contact: true,
    load: 1,
    compression: 0,
    omega: 0,
    slipRatio: 0,
    slipAngle: 0,
    fx: 0,
    fy: 0,
    steer: 0,
    surface: "asphalt",
    locked: false,
    worldPos: { x: 0, y: 0, z: 0 },
    ...partial,
  };
}

function telemetry(overrides: Partial<VehicleTelemetry> = {}): VehicleTelemetry {
  return {
    carId: "harbor-gt",
    position: { x: 0, y: 0.42, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    velocity: { x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    speedMs: 0,
    speedKmh: 0,
    rpm: 850,
    gear: 1,
    gearboxMode: "automatic",
    throttle: 0,
    brake: 0,
    steer: 0,
    steerAngle: 0,
    yawRate: 0,
    lateralG: 0,
    longitudinalG: 0,
    surface: "asphalt",
    assists: { abs: true, tractionControl: true, stabilityControl: true },
    absActive: false,
    tcActive: false,
    escActive: false,
    wheels: [
      wheel({ worldPos: { x: -0.8, y: 0.33, z: 1.2 } }),
      wheel({ worldPos: { x: 0.8, y: 0.33, z: 1.2 } }),
      wheel({ worldPos: { x: -0.8, y: 0.33, z: -1.2 } }),
      wheel({ worldPos: { x: 0.8, y: 0.33, z: -1.2 } }),
    ],
    airborne: false,
    flipped: false,
    colliding: false,
    finite: true,
    tireTempC: 40,
    tireWear: 0,
    fuelKg: 40,
    fuelCapacityKg: 50,
    massKg: 1480,
    damage: 0,
    draft: 0,
    wetness: 0,
    snowCover: 0,
    gripFactor: 1,
    headlights: true,
    brakeLights: false,
    ...overrides,
  };
}

function installMockLoader(fail = false): void {
  setHeroCarGltfLoader(async (url: string) => {
    if (fail) throw new Error(`missing ${url}`);
    const lod = url.includes("lod2") ? 2 : url.includes("lod1") ? 1 : 0;
    return { scene: mockHeroScene(lod) };
  });
}

async function readyView(player: boolean) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, -8);
  bindHeroCarRuntime({ camera });
  const view = wrapCreateCarView(createCarView)(getCar("harbor-gt"), player);
  view.group.userData.player = player;
  scene.add(view.group);
  await flushHeroCarLoad();
  view.sync(telemetry(), 1 / 60, 1);
  return { scene, camera, view };
}

beforeEach(() => {
  resetHeroCarRuntime();
  installMockLoader();
});

afterEach(() => {
  resetHeroCarRuntime();
  setHeroCarGltfLoader(null);
});

describe("herocar persist", () => {
  it("defaults the toronto-fx-herocar toggle to on", () => {
    expect(loadHeroCarEnabled(null)).toBe(true);
    expect(loadHeroCarEnabled(memoryStorage())).toBe(true);
    expect(loadHeroCarEnabled(memoryStorage({ [HEROCAR_STORAGE_KEY]: "false" }))).toBe(false);
  });
});

describe("herocar loader mapping", () => {
  it("maps paint, glass, and lamps onto MeshPhysicalMaterial", () => {
    expect(classifyHeroMaterial("paint")).toBe("paint");
    expect(classifyHeroMaterial("paint.001")).toBe("paint");
    expect(classifyHeroMaterial("paint_accent")).toBe("other");
    expect(classifyHeroMaterial("brake_disc")).toBe("metal");
    expect(classifyHeroMaterial("caliper")).toBe("metal");
    expect(classifyHeroMaterial("headlight")).toBe("headlight");
    expect(classifyHeroMaterial("light_front")).toBe("headlight");
    expect(classifyHeroMaterial("brakelight")).toBe("taillight");
    expect(classifyHeroMaterial("taillight")).toBe("taillight");

    const paint = new THREE.MeshStandardMaterial({ color: 0x224466 });
    paint.name = "paint";
    const mappedPaint = toHeroPhysicalMaterial(paint);
    expect(mappedPaint.isMeshPhysicalMaterial).toBe(true);
    expect(mappedPaint.clearcoat).toBeGreaterThan(0.5);
    expect(mappedPaint.iridescence).toBe(0);

    const glass = new THREE.MeshStandardMaterial({ color: 0x88aacc });
    glass.name = "glass";
    const mappedGlass = toHeroPhysicalMaterial(glass);
    expect(mappedGlass.transmission).toBeGreaterThan(0.5);
    expect(mappedGlass.ior).toBeGreaterThan(1.3);

    const lamp = new THREE.MeshStandardMaterial();
    lamp.name = "light_rear";
    expect(toHeroPhysicalMaterial(lamp).userData.herocarKind).toBe("taillight");
  });

  it("fails soft when lod0 is missing and keeps the box car", async () => {
    installMockLoader(true);
    const { view } = await readyView(true);
    const stats = heroCarStats();
    expect(stats.ready).toBe(false);
    expect(stats.usingFallback).toBe(true);
    let heroMeshes = 0;
    let fallbackMeshes = 0;
    view.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.userData.herocar) heroMeshes += 1;
      else if (mesh.visible) fallbackMeshes += 1;
    });
    expect(heroMeshes).toBe(0);
    expect(fallbackMeshes).toBeGreaterThan(0);
  });
});

describe("herocar wheels", () => {
  it("steers and spins named wheel pivots with YXZ order", () => {
    const root = mockHeroScene(0);
    const group = new THREE.Group();
    group.add(root);
    group.position.set(0, 0.42, 0);
    root.getObjectByName("steer_FL")!.position.set(-1.03, 0.15, 1.48);
    root.getObjectByName("steer_FR")!.position.set(1.03, 0.15, 1.48);
    root.getObjectByName("wheel_RL")!.position.set(-1.03, 0.15, -1.48);
    root.getObjectByName("wheel_RR")!.position.set(1.03, 0.15, -1.48);
    group.updateMatrixWorld(true);
    const bindings = bindHeroWheels(root);
    expect(bindings[0]?.wheel?.name).toBe("wheel_FL");
    expect(bindings[0]?.steer?.name).toBe("steer_FL");
    expect(bindings[1]?.steer?.name).toBe("steer_FR");
    expect(bindings[2]?.steer).toBeNull();
    expect(bindings[2]?.wheel?.name).toBe("wheel_RL");

    const pose = telemetry({
      wheels: [
        wheel({ worldPos: { x: -0.8, y: 0.33, z: 1.2 }, steer: 0.3, omega: 10 }),
        wheel({ worldPos: { x: 0.8, y: 0.33, z: 1.2 }, steer: 0.3, omega: 10 }),
        wheel({ worldPos: { x: -0.81, y: 0.33, z: -1.2 }, steer: 0, omega: 8 }),
        wheel({ worldPos: { x: 0.81, y: 0.33, z: -1.2 }, steer: 0, omega: 8 }),
      ],
    });
    const spin = [0, 0, 0, 0];
    syncHeroWheels(group, bindings, pose, 0.1, spin);

    const steerFL = bindings[0]!.steer!;
    const wheelFL = bindings[0]!.wheel!;
    const wheelRL = bindings[2]!.wheel!;
    expect(steerFL.rotation.order).toBe("YXZ");
    expect(steerFL.rotation.y).toBeCloseTo(0.3);
    expect(wheelFL.rotation.order).toBe("YXZ");
    expect(wheelFL.rotation.x).toBeCloseTo(1);
    expect(wheelFL.rotation.y).toBeCloseTo(0);
    expect(wheelRL.rotation.y).toBeCloseTo(0);
    expect(wheelRL.rotation.x).toBeCloseTo(0.8);
    expect(steerFL.position.x).toBeCloseTo(-0.8);
    expect(steerFL.position.z).toBeCloseTo(1.2);
    expect(steerFL.position.y).toBeCloseTo(-0.09);
    expect(wheelRL.position.x).toBeCloseTo(-0.81);
    expect(wheelRL.position.z).toBeCloseTo(-1.2);

    const compressed = telemetry({
      wheels: [
        wheel({ worldPos: { x: -0.8, y: 0.28, z: 1.2 }, steer: 0.3, omega: 10 }),
        wheel({ worldPos: { x: 0.8, y: 0.28, z: 1.2 }, steer: 0.3, omega: 10 }),
        wheel({ worldPos: { x: -0.81, y: 0.28, z: -1.2 }, steer: 0, omega: 8 }),
        wheel({ worldPos: { x: 0.81, y: 0.28, z: -1.2 }, steer: 0, omega: 8 }),
      ],
    });
    applyHeroWheelPose(group, bindings, compressed, spin);
    expect(steerFL.position.x).toBeCloseTo(-0.8);
    expect(steerFL.position.y).toBeCloseTo(-0.14);
  });
});

describe("herocar lod and toggle", () => {
  it("keeps the player on lod0 and drops distant AI to lod2", () => {
    expect(pickHeroLod(true, 200)).toBe(0);
    expect(pickHeroLod(false, 10)).toBe(1);
    expect(pickHeroLod(false, 120)).toBe(2);
  });

  it("swaps the hero mesh on, then restores the box car when toggled off", async () => {
    const { view, camera } = await readyView(true);
    expect(heroCarStats().ready).toBe(true);
    expect(heroCarStats().usingFallback).toBe(false);
    expect(heroCarStats().lod).toBe(0);

    const hero = view.group.getObjectByName("herocar-lod0");
    expect(hero).toBeTruthy();
    expect(hero?.position.y).toBeCloseTo(-getCar("harbor-gt").cgHeight);

    const paint = (hero?.getObjectByName("body") as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(paint.color.getHex()).toBe(getCar("harbor-gt").paint);
    const lamp = (hero?.getObjectByName("lamp") as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(lamp.emissiveIntensity).toBeCloseTo(0.25 + 1 * 1.4);
    view.sync(telemetry({ brakeLights: true }), 1 / 60, 0.5);
    const tail = (hero?.getObjectByName("tail") as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(tail.emissiveIntensity).toBeCloseTo(1.6);

    view.group.userData.player = false;
    camera.position.set(0, 2, 200);
    view.sync(telemetry(), 1 / 60, 1);
    expect(heroCarStats().lod).toBe(2);
    expect(view.group.getObjectByName("herocar-lod2")?.visible).toBe(true);
    expect(view.group.getObjectByName("herocar-lod0")?.visible).toBe(false);

    const api = (globalThis as unknown as { __fx: { herocar: { setEnabled: (on: boolean) => void } } }).__fx.herocar;
    api.setEnabled(false);
    expect(heroCarStats().usingFallback).toBe(true);
    let fallbackVisible = 0;
    view.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.herocar && mesh.visible) fallbackVisible += 1;
    });
    expect(fallbackVisible).toBeGreaterThan(0);
    expect(view.group.getObjectByName("herocar-lod0")?.visible).toBe(false);
  });

  it("reapplies MeshPhysicalMaterial after a materials refresh swap", async () => {
    const { view } = await readyView(true);
    const body = view.group.getObjectByName("body") as THREE.Mesh;
    const original = body.material;
    body.material = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    view.sync(telemetry(), 1 / 60, 1);
    expect(body.material).toBe(original);
    expect((body.material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial).toBe(true);
  });
});

describe("herocar software glass", () => {
  it("tags hero meshes so a later apply pass can find them", () => {
    const root = mockHeroScene(0);
    upgradeHeroMaterials(root, false);
    const glass = root.getObjectByName("glass") as THREE.Mesh;
    expect(glass.userData.herocar).toBe(true);
    expect((glass.material as THREE.MeshPhysicalMaterial).transmission).toBeGreaterThan(0);
    const body = root.getObjectByName("body") as THREE.Mesh;
    expect((body.material as THREE.MeshPhysicalMaterial).clearcoat).toBe(1);
    expect(body.layers.mask).toBe(1 << 1);
  });
});
