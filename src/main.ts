import * as THREE from "three";
import { CARS, getCar } from "./sim/cars";
import { Simulation } from "./sim/simulation";
import { bindControls, sampleControls } from "./input/controls";
import { createCarView, type CarView } from "./render/carMesh";
import { createScene } from "./render/scene";
import { renderHud } from "./ui/hud";
import { yawFromQuat } from "./sim/math";
import type { AssistSettings, DriveInput, VehicleTelemetry } from "./sim/types";

const canvasHud = document.querySelector<HTMLElement>("#hud");
if (!canvasHud) throw new Error("Missing HUD");
const hud: HTMLElement = canvasHud;

const sim = new Simulation({ carId: CARS[0]!.id });
let carIndex = 0;
let carView: CarView = createCarView(getCar(sim.vehicle.def.id));
const view = createScene(sim.world);
view.scene.add(carView.group);

let cameraMode: "chase" | "hood" = "chase";
let cameraSnap = true;
let last = performance.now();
const pending = {
  shiftUp: false,
  shiftDown: false,
  requestReverse: false,
  requestNeutral: false,
  gearboxMode: null as DriveInput["gearboxMode"],
};

bindControls();

function rebuildCar(): void {
  view.scene.remove(carView.group);
  carView = createCarView(sim.vehicle.def);
  view.scene.add(carView.group);
}

function applyAssists(toggle: { abs: boolean; tractionControl: boolean; stabilityControl: boolean }): void {
  const next: Partial<AssistSettings> = {};
  if (toggle.abs) next.abs = !sim.vehicle.assists.abs;
  if (toggle.tractionControl) next.tractionControl = !sim.vehicle.assists.tractionControl;
  if (toggle.stabilityControl) next.stabilityControl = !sim.vehicle.assists.stabilityControl;
  if (Object.keys(next).length > 0) sim.vehicle.setAssists(next);
}

function placeCamera(telemetry: VehicleTelemetry): void {
  const yaw = yawFromQuat(telemetry.orientation);
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const def = sim.vehicle.def;
  const hoodAhead = def.cgToFront * 0.35;
  const desired = cameraMode === "chase"
    ? new THREE.Vector3(
      telemetry.position.x - forwardX * 8.2,
      telemetry.position.y + 2.8,
      telemetry.position.z - forwardZ * 8.2,
    )
    : new THREE.Vector3(
      telemetry.position.x + forwardX * hoodAhead,
      telemetry.position.y - def.cgHeight + def.rideHeight + def.height * 0.62,
      telemetry.position.z + forwardZ * hoodAhead,
    );
  if (cameraSnap) {
    view.camera.position.copy(desired);
    cameraSnap = false;
  } else {
    view.camera.position.lerp(desired, cameraMode === "chase" ? 0.16 : 0.45);
  }
  const lookAhead = cameraMode === "chase" ? 7 : 14;
  view.camera.lookAt(
    telemetry.position.x + forwardX * lookAhead,
    telemetry.position.y + (cameraMode === "chase" ? 0.7 : 0.55),
    telemetry.position.z + forwardZ * lookAhead,
  );
}

function frame(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  const controls = sampleControls(sim.vehicle.gearboxMode);
  if (controls.reset) {
    sim.reset(sim.vehicle.def.id);
    cameraSnap = true;
  }
  if (controls.cycleCar !== 0) {
    carIndex = (carIndex + controls.cycleCar + CARS.length) % CARS.length;
    sim.setCar(CARS[carIndex]!.id);
    rebuildCar();
    cameraSnap = true;
  }
  if (controls.toggleCamera) {
    cameraMode = cameraMode === "chase" ? "hood" : "chase";
    cameraSnap = true;
  }
  applyAssists(controls.assistToggle);
  if (controls.input.shiftUp) pending.shiftUp = true;
  if (controls.input.shiftDown) pending.shiftDown = true;
  if (controls.input.requestReverse) pending.requestReverse = true;
  if (controls.input.requestNeutral) pending.requestNeutral = true;
  if (controls.input.gearboxMode) pending.gearboxMode = controls.input.gearboxMode;

  const stepsBefore = sim.stepCount;
  sim.setInput({
    ...controls.input,
    shiftUp: pending.shiftUp,
    shiftDown: pending.shiftDown,
    requestReverse: pending.requestReverse,
    requestNeutral: pending.requestNeutral,
    gearboxMode: pending.gearboxMode,
  });
  sim.advance(dt);
  if (sim.stepCount > stepsBefore) {
    pending.shiftUp = false;
    pending.shiftDown = false;
    pending.requestReverse = false;
    pending.requestNeutral = false;
    pending.gearboxMode = null;
  }
  const telemetry = sim.telemetry();
  carView.sync(telemetry, dt);
  placeCamera(telemetry);
  renderHud(hud, sim.vehicle.def, telemetry, cameraMode);
  view.renderer.render(view.scene, view.camera);
  requestAnimationFrame(frame);
}

export interface RaceTestHook {
  ready: boolean;
  getState: () => VehicleTelemetry;
  setInput: (input: Partial<DriveInput>) => void;
  step: (count?: number) => void;
  reset: () => void;
  setCar: (carId: string) => void;
  teleport: (x: number, z: number, yaw?: number) => void;
  setAssists: (assists: Partial<AssistSettings>) => void;
}

const hook: RaceTestHook = {
  ready: false,
  getState: () => sim.telemetry(),
  setInput: (input) => sim.setInput(input),
  step: (count = 1) => {
    for (let i = 0; i < count; i++) sim.step();
  },
  reset: () => sim.reset(sim.vehicle.def.id),
  setCar: (carId) => {
    sim.setCar(carId);
    carIndex = Math.max(0, CARS.findIndex((car) => car.id === carId));
    rebuildCar();
    cameraSnap = true;
  },
  teleport: (x, z, yaw = 0) => sim.teleport(x, z, yaw),
  setAssists: (assists) => sim.vehicle.setAssists(assists),
};

declare global {
  interface Window {
    __RACE_TEST__?: RaceTestHook;
  }
}

window.__RACE_TEST__ = hook;
requestAnimationFrame((now) => {
  last = now;
  hook.ready = true;
  frame(now);
});
