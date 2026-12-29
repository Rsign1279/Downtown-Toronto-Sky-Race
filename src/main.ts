import * as THREE from "three";
import { getCar } from "./sim/cars";
import { yawFromQuat } from "./sim/math";
import type { DriveInput, VehicleTelemetry } from "./sim/types";
import { bindControls, sampleControls, setControlSettings } from "./input/controls";
import { createCarView, type CarView } from "./render/carMesh";
import { applyGraphicsQuality, createScene, type SceneView } from "./render/scene";
import { RaceSession, type RaceMode, type RaceSnapshot } from "./game/race";
import {
  loadSave,
  writeSave,
  type GameSettings,
  type SaveData,
} from "./game/storage";
import {
  renderMenu,
  renderPause,
  renderRaceHud,
  renderResults,
  renderSettings,
  type MenuSelection,
  type Screen,
} from "./ui/hud";

const hudRoot = document.querySelector<HTMLElement>("#hud");
if (!hudRoot) throw new Error("Missing HUD");
const hud: HTMLElement = hudRoot;

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();

let save: SaveData = loadSave(storage);
let settings: GameSettings = save.settings;
setControlSettings(settings.controls);

let screen: Screen = "menu";
let selection: MenuSelection = {
  mode: "quick",
  carId: settings.carId,
  circuitId: settings.circuitId,
  laps: settings.laps,
  difficulty: settings.difficulty,
};

let session: RaceSession | null = null;
let view: SceneView;
let carViews: CarView[] = [];
let ghostView: CarView | null = null;
let cameraMode: "chase" | "hood" | "overhead" = "chase";
let cameraSnap = true;
let cameraLocked = false;
let last = performance.now();
let menuWorldReady = false;
let paintedScreen: Screen | null = null;

bindControls();

function persist(): void {
  save.settings = settings;
  writeSave(storage, save);
}

function clearCars(): void {
  if (!view) return;
  for (const car of carViews) view.scene.remove(car.group);
  carViews = [];
  if (ghostView) {
    view.scene.remove(ghostView.group);
    ghostView = null;
  }
}

function rebuildScene(next: RaceSession): void {
  clearCars();
  view.renderer.dispose();
  view = createScene(next.world, settings.graphics);
  for (const racer of next.allTelemetry()) {
    const carView = createCarView(getCar(racer.carId));
    view.scene.add(carView.group);
    carViews.push(carView);
  }
  if (next.mode === "time-trial") {
    ghostView = createCarView(getCar(next.snapshot().player.carId));
    ghostView.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        const material = mesh.material as THREE.MeshStandardMaterial;
        material.transparent = true;
        material.opacity = 0.38;
      }
    });
    view.scene.add(ghostView.group);
  }
  cameraSnap = true;
  cameraLocked = false;
}

function showMenuWorld(): void {
  if (menuWorldReady) return;
  const preview = new RaceSession({
    mode: "free-roam",
    circuitId: selection.circuitId,
    carId: selection.carId,
    laps: 1,
    difficulty: selection.difficulty,
  });
  clearCars();
  if (view) view.renderer.dispose();
  view = createScene(preview.world, settings.graphics);
  const carView = createCarView(getCar(selection.carId));
  view.scene.add(carView.group);
  carViews = [carView];
  carView.sync(preview.telemetry(), 0);
  view.camera.position.set(preview.telemetry().position.x - 8, 4, preview.telemetry().position.z - 10);
  view.camera.lookAt(preview.telemetry().position.x, 1, preview.telemetry().position.z);
  menuWorldReady = true;
}

function startRace(mode: RaceMode = selection.mode): void {
  settings.carId = selection.carId;
  settings.circuitId = selection.circuitId;
  settings.laps = selection.laps;
  settings.difficulty = selection.difficulty;
  persist();
  session = new RaceSession({
    mode,
    circuitId: selection.circuitId,
    carId: selection.carId,
    laps: selection.laps,
    difficulty: selection.difficulty,
    assists: {
      abs: settings.abs,
      tractionControl: settings.tractionControl,
      stabilityControl: settings.stabilityControl,
    },
    save,
  });
  rebuildScene(session);
  screen = "race";
  menuWorldReady = false;
}

function quitToMenu(): void {
  session = null;
  screen = "menu";
  menuWorldReady = false;
  showMenuWorld();
  paint();
}

function paint(): void {
  paintedScreen = screen;
  hud.classList.toggle("interactive", screen !== "race");
  if (screen === "menu") renderMenu(hud, selection, settings);
  else if (screen === "settings") renderSettings(hud, settings);
  else if (screen === "pause") renderPause(hud);
  else if (screen === "results" && session) renderResults(hud, session.snapshot());
  else if (session) renderRaceHud(hud, getCar(session.snapshot().player.carId), session.telemetry(), session.snapshot(), cameraMode);
}

hud.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const mode = target.closest("button")?.getAttribute("data-mode");
  if (mode === "quick" || mode === "time-trial" || mode === "free-roam") {
    selection.mode = mode;
    paint();
    return;
  }
  const action = target.closest("button")?.getAttribute("data-action");
  if (action === "start") startRace();
  if (action === "settings") {
    screen = "settings";
    paint();
  }
  if (action === "back") {
    screen = "menu";
    paint();
  }
  if (action === "resume" && session) {
    session.resume();
    screen = "race";
  }
  if (action === "restart" && session) {
    session.restart();
    screen = "race";
    cameraSnap = true;
  }
  if (action === "quit") quitToMenu();
  if (action === "again") startRace();
  paint();
});

hud.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  const field = target.getAttribute("data-field");
  if (field === "carId") selection.carId = target.value;
  if (field === "circuitId") selection.circuitId = target.value;
  if (field === "laps") selection.laps = Number(target.value);
  if (field === "difficulty" && (target.value === "easy" || target.value === "medium" || target.value === "hard")) {
    selection.difficulty = target.value;
  }
  const setting = target.getAttribute("data-setting");
  if (!setting) return;
  if (setting === "abs" || setting === "tractionControl" || setting === "stabilityControl") {
    settings[setting] = (target as HTMLInputElement).checked;
  } else if (setting === "steerSensitivity") {
    settings.controls.steerSensitivity = Number(target.value);
    setControlSettings(settings.controls);
  } else if (setting === "throttleKey" || setting === "brakeKey") {
    settings.controls[setting] = target.value;
    setControlSettings(settings.controls);
  } else if (setting === "graphics" && (target.value === "low" || target.value === "medium" || target.value === "high")) {
    settings.graphics = target.value;
    applyGraphicsQuality(view, settings.graphics, true);
  }
  persist();
  if (screen === "settings") paint();
});

function placeCamera(telemetry: VehicleTelemetry): void {
  const yaw = yawFromQuat(telemetry.orientation);
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const def = getCar(telemetry.carId);
  let desired: THREE.Vector3;
  if (cameraMode === "overhead") {
    desired = new THREE.Vector3(telemetry.position.x, telemetry.position.y + 420, telemetry.position.z + 40);
  } else if (cameraMode === "chase") {
    desired = new THREE.Vector3(
      telemetry.position.x - forwardX * 8.2,
      telemetry.position.y + 2.8,
      telemetry.position.z - forwardZ * 8.2,
    );
  } else {
    desired = new THREE.Vector3(
      telemetry.position.x + forwardX * def.cgToFront * 0.35,
      telemetry.position.y - def.cgHeight + def.rideHeight + def.height * 0.62,
      telemetry.position.z + forwardZ * def.cgToFront * 0.35,
    );
  }
  if (cameraSnap) {
    view.camera.position.copy(desired);
    cameraSnap = false;
  } else {
    view.camera.position.lerp(desired, cameraMode === "chase" ? 0.16 : 0.45);
  }
  if (cameraMode === "overhead") view.camera.lookAt(telemetry.position.x, 0, telemetry.position.z);
  else {
    const lookAhead = cameraMode === "chase" ? 7 : 14;
    view.camera.lookAt(
      telemetry.position.x + forwardX * lookAhead,
      telemetry.position.y + (cameraMode === "chase" ? 0.7 : 0.55),
      telemetry.position.z + forwardZ * lookAhead,
    );
  }
}

function syncViews(dt: number): void {
  if (!session) return;
  const cars = session.allTelemetry();
  cars.forEach((car, index) => carViews[index]?.sync(car.telemetry, dt));
  const ghost = session.snapshot().ghost;
  if (ghostView && ghost) {
    ghostView.group.visible = true;
    ghostView.group.position.set(ghost.x, 0.4, ghost.z);
    ghostView.group.rotation.set(0, ghost.yaw, 0);
  } else if (ghostView) {
    ghostView.group.visible = false;
  }
}

function frame(now: number): void {
  const dt = Math.min(1, Math.max(0, (now - last) / 1000));
  last = now;
  if (screen === "menu" || screen === "settings") {
    showMenuWorld();
    view.renderer.render(view.scene, view.camera);
    requestAnimationFrame(frame);
    return;
  }
  if (!session) {
    requestAnimationFrame(frame);
    return;
  }

  const controls = sampleControls(session.telemetry().gearboxMode);
  if (controls.pause) {
    if (screen === "race") {
      session.pause();
      screen = "pause";
    } else if (screen === "pause") {
      session.resume();
      screen = "race";
    }
  }
  if (controls.toggleCamera) {
    cameraMode = cameraMode === "chase" ? "hood" : "chase";
    cameraSnap = true;
  }
  if (controls.toggleOverhead) {
    cameraMode = cameraMode === "overhead" ? "chase" : "overhead";
    cameraSnap = true;
  }
  if (screen === "race") {
    if (controls.reset) session.resetToTrack();
    session.setPlayerInput(controls.input);
    const steps = Math.max(1, Math.round(dt / (1 / 120)));
    for (let i = 0; i < Math.min(steps, 120); i++) session.step();
    if (session.snapshot().player.finished && session.mode !== "free-roam" && session.allFinished()) {
      screen = "results";
      persist();
    }
  }

  const telemetry = session.telemetry();
  syncViews(dt);
  if (!cameraLocked) placeCamera(telemetry);
  if (screen === "race" || paintedScreen !== screen) paint();
  view.renderer.render(view.scene, view.camera);
  requestAnimationFrame(frame);
}

export interface RaceTestHook {
  ready: boolean;
  getState: () => VehicleTelemetry;
  getRace: () => RaceSnapshot | null;
  setInput: (input: Partial<DriveInput>) => void;
  step: (count?: number) => void;
  advanceRace: (seconds: number) => void;
  drivePlayer: (enabled: boolean) => void;
  reset: () => void;
  start: (mode: RaceMode) => void;
  quit: () => void;
  setAssists: (assists: { abs?: boolean; tractionControl?: boolean; stabilityControl?: boolean }) => void;
  setCamera: (mode: "chase" | "hood" | "overhead") => void;
  lookAt: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => void;
  renderStats: () => { calls: number; triangles: number };
  graphics: () => { quality: string; pixelRatio: number; fogFar: number };
}

const hook: RaceTestHook = {
  ready: false,
  getState: () => session?.telemetry() ?? showMenuTelemetry(),
  getRace: () => session?.snapshot() ?? null,
  setInput: (input) => session?.setPlayerInput(input),
  step: (count = 1) => {
    if (!session) return;
    for (let i = 0; i < count; i++) session.step();
  },
  advanceRace: (seconds) => {
    if (!session) return;
    const steps = Math.round(seconds * 120);
    for (let i = 0; i < steps; i++) {
      session.step();
      if (session.allFinished()) break;
    }
    if (session.snapshot().player.finished && session.mode !== "free-roam" && session.allFinished()) {
      screen = "results";
      persist();
    }
    syncViews(1 / 60);
    cameraSnap = true;
    if (!cameraLocked) placeCamera(session.telemetry());
    paint();
    view.renderer.render(view.scene, view.camera);
  },
  drivePlayer: (enabled) => session?.setPlayerDriver(enabled ? "ai" : "human"),
  reset: () => session?.resetToTrack(),
  start: (mode) => startRace(mode),
  quit: () => quitToMenu(),
  setAssists: (assists) => {
    settings.abs = assists.abs ?? settings.abs;
    settings.tractionControl = assists.tractionControl ?? settings.tractionControl;
    settings.stabilityControl = assists.stabilityControl ?? settings.stabilityControl;
    persist();
  },
  setCamera: (mode) => {
    cameraMode = mode;
    cameraSnap = true;
    cameraLocked = false;
  },
  lookAt: (x, y, z, tx, ty, tz) => {
    cameraLocked = true;
    view.camera.position.set(x, y, z);
    view.camera.lookAt(tx, ty, tz);
  },
  renderStats: () => ({
    calls: view.renderer.info.render.calls,
    triangles: view.renderer.info.render.triangles,
  }),
  graphics: () => ({
    quality: settings.graphics,
    pixelRatio: view.renderer.getPixelRatio(),
    fogFar: view.scene.fog && "far" in view.scene.fog ? view.scene.fog.far : 0,
  }),
};

function showMenuTelemetry(): VehicleTelemetry {
  const preview = new RaceSession({
    mode: "free-roam",
    circuitId: selection.circuitId,
    carId: selection.carId,
    laps: 1,
    difficulty: selection.difficulty,
  });
  return preview.telemetry();
}

declare global {
  interface Window {
    __RACE_TEST__?: RaceTestHook;
  }
}

window.__RACE_TEST__ = hook;
showMenuWorld();
paint();
requestAnimationFrame((now) => {
  last = now;
  hook.ready = true;
  frame(now);
});
