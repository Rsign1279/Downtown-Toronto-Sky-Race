import * as THREE from "three";
import { getCar } from "./sim/cars";
import { yawFromQuat } from "./sim/math";
import type { DriveInput, VehicleTelemetry } from "./sim/types";
import { bindControls, sampleControls, setControlSettings } from "./input/controls";
import { createCarView, type CarView } from "./render/carMesh";
import { applyGraphicsQuality, createScene, type SceneView } from "./render/scene";
import { applyAtmosphere, type AtmosphereStats } from "./render/atmosphere";
import { RaceEffects } from "./render/effects";
import { qualityBudget } from "./render/quality";
import { RaceAudio } from "./audio/raceAudio";
import { lightingFor, type TimeOfDay, type Weather } from "./sim/conditions";
import { RaceSession, type RaceMode, type RaceSnapshot } from "./game/race";
import {
  loadSave,
  writeSave,
  type GameSettings,
  type GraphicsQuality,
  type SaveData,
} from "./game/storage";
import {
  renderMenu,
  renderPause,
  renderRaceHud,
  renderReplay,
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

type CameraMode = "chase" | "hood" | "cockpit" | "bumper" | "overhead";
const CAMERA_CYCLE: CameraMode[] = ["chase", "hood", "cockpit", "bumper"];

let session: RaceSession | null = null;
let view: SceneView;
let carViews: CarView[] = [];
let ghostView: CarView | null = null;
let effects: RaceEffects | null = null;
let cameraMode: CameraMode = "chase";
let cameraSnap = true;
let cameraLocked = false;
let last = performance.now();
let menuWorldReady = false;
let paintedScreen: Screen | null = null;
let replayTime = 0;
let atmosphere: AtmosphereStats | null = null;
const audio = new RaceAudio();

bindControls();

function persist(): void {
  save.settings = settings;
  writeSave(storage, save);
}

function featureFlags() {
  return {
    weather: settings.weatherEffects,
    tires: settings.tires,
    fuel: settings.fuel,
    drafting: settings.drafting,
    damage: settings.damage,
  };
}

function clearCars(): void {
  if (!view) return;
  for (const car of carViews) view.scene.remove(car.group);
  carViews = [];
  if (ghostView) {
    view.scene.remove(ghostView.group);
    ghostView = null;
  }
  if (effects) {
    view.scene.remove(effects.group);
    effects = null;
  }
}

function rebuildScene(next: RaceSession): void {
  clearCars();
  view.renderer.dispose();
  view = createScene(next.world, settings.graphics);
  effects = new RaceEffects(settings.graphics);
  view.scene.add(effects.group);
  for (const racer of next.allTelemetry()) {
    const carView = createCarView(getCar(racer.carId), carViews.length === 0);
    view.scene.add(carView.group);
    carViews.push(carView);
  }
  if (next.mode === "time-trial") {
    ghostView = createCarView(getCar(next.snapshot().player.carId), false);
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
    weather: settings.weather,
    timeOfDay: settings.timeOfDay,
    features: featureFlags(),
  });
  clearCars();
  if (view) view.renderer.dispose();
  view = createScene(preview.world, settings.graphics);
  effects = new RaceEffects(settings.graphics);
  view.scene.add(effects.group);
  const carView = createCarView(getCar(selection.carId), true);
  view.scene.add(carView.group);
  carViews = [carView];
  const light = lightingFor(settings.timeOfDay, settings.weather);
  carView.sync(preview.telemetry(), 0, light.headlight);
  atmosphere = applyAtmosphere(view, view.city, settings.timeOfDay, preview.track, settings.graphics, preview.telemetry().position);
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
  void audio.start();
  audio.setVolumes({ master: settings.masterVolume, engine: settings.engineVolume, effects: settings.effectsVolume });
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
    weather: settings.weather,
    timeOfDay: settings.timeOfDay,
    features: featureFlags(),
  });
  rebuildScene(session);
  screen = "race";
  menuWorldReady = false;
  replayTime = 0;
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
  hud.classList.toggle("interactive", screen !== "race" && screen !== "replay");
  if (screen === "replay") hud.classList.add("interactive");
  if (screen === "menu") renderMenu(hud, selection, settings);
  else if (screen === "settings") renderSettings(hud, settings);
  else if (screen === "pause") renderPause(hud);
  else if (screen === "results" && session) renderResults(hud, session.snapshot());
  else if (screen === "replay" && session) renderReplay(hud, session.snapshot(), replayTime, cameraMode);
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
  if (action === "replay" && session) {
    replayTime = 0;
    screen = "replay";
    cameraSnap = true;
  }
  if (action === "results") screen = "results";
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
    effects?.applyQuality(settings.graphics);
  } else if (setting === "weather" && (target.value === "dry" || target.value === "rain" || target.value === "snow")) {
    settings.weather = target.value;
    session?.setConditions(settings.weather, settings.timeOfDay, featureFlags());
    menuWorldReady = false;
  } else if (setting === "timeOfDay" && (target.value === "day" || target.value === "dusk" || target.value === "night")) {
    settings.timeOfDay = target.value;
    session?.setConditions(settings.weather, settings.timeOfDay, featureFlags());
    menuWorldReady = false;
  } else if (setting === "weatherEffects" || setting === "tires" || setting === "fuel" || setting === "drafting" || setting === "damage") {
    settings[setting] = (target as HTMLInputElement).checked;
    session?.setConditions(settings.weather, settings.timeOfDay, featureFlags());
  } else if (setting === "masterVolume" || setting === "engineVolume" || setting === "effectsVolume") {
    settings[setting] = Number(target.value);
    audio.setVolumes({ master: settings.masterVolume, engine: settings.engineVolume, effects: settings.effectsVolume });
  }
  persist();
  if (screen === "settings" || screen === "menu") paint();
});

function nextCamera(): void {
  const index = CAMERA_CYCLE.indexOf(cameraMode);
  cameraMode = CAMERA_CYCLE[(index + 1) % CAMERA_CYCLE.length] ?? "chase";
  cameraSnap = true;
}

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
  } else if (cameraMode === "cockpit") {
    desired = new THREE.Vector3(
      telemetry.position.x + forwardX * 0.15,
      telemetry.position.y - def.cgHeight + def.rideHeight + def.height * 0.72,
      telemetry.position.z + forwardZ * 0.15,
    );
  } else if (cameraMode === "bumper") {
    desired = new THREE.Vector3(
      telemetry.position.x + forwardX * def.length * 0.48,
      telemetry.position.y - def.cgHeight + def.rideHeight + 0.42,
      telemetry.position.z + forwardZ * def.length * 0.48,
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
    view.camera.position.lerp(desired, cameraMode === "chase" ? 0.16 : 0.55);
  }
  if (cameraMode === "overhead") view.camera.lookAt(telemetry.position.x, 0, telemetry.position.z);
  else {
    const lookAhead = cameraMode === "chase" ? 7 : cameraMode === "bumper" ? 16 : 14;
    view.camera.lookAt(
      telemetry.position.x + forwardX * lookAhead,
      telemetry.position.y + (cameraMode === "chase" ? 0.7 : 0.45),
      telemetry.position.z + forwardZ * lookAhead,
    );
  }
}

function replayTelemetry(): VehicleTelemetry | null {
  if (!session) return null;
  const pose = session.replayPose(replayTime);
  const base = session.telemetry();
  const car = pose?.cars[0];
  if (!car) return base;
  const half = car.yaw * 0.5;
  return {
    ...base,
    position: { x: car.x, y: car.y, z: car.z },
    orientation: { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) },
    speedKmh: car.speedKmh,
    speedMs: car.speedKmh / 3.6,
  };
}

function syncViews(dt: number): void {
  if (!session) return;
  const light = lightingFor(session.timeOfDay, session.weather).headlight;
  if (screen === "replay") {
    const pose = session.replayPose(replayTime);
    pose?.cars.forEach((car, index) => {
      const viewCar = carViews[index];
      if (!viewCar) return;
      viewCar.group.position.set(car.x, car.y, car.z);
      viewCar.group.rotation.set(0, car.yaw, 0);
    });
    return;
  }
  const cars = session.allTelemetry();
  cars.forEach((car, index) => {
    const carView = carViews[index];
    if (!carView) return;
    carView.sync(car.telemetry, dt, light);
    carView.setCabinVisible(!(index === 0 && cameraMode === "cockpit"));
  });
  const ghost = session.snapshot().ghost;
  if (ghostView && ghost) {
    ghostView.group.visible = true;
    ghostView.group.position.set(ghost.x, 0.4, ghost.z);
    ghostView.group.rotation.set(0, ghost.yaw, 0);
  } else if (ghostView) {
    ghostView.group.visible = false;
  }
}

function updatePresentation(dt: number, telemetry: VehicleTelemetry): void {
  if (!session || !view) return;
  atmosphere = applyAtmosphere(
    view,
    view.city,
    session.timeOfDay,
    session.track,
    settings.graphics,
    telemetry.position,
  );
  effects?.update(
    session.allTelemetry().map((car) => car.telemetry),
    session.track,
    view.camera.position,
    dt,
  );
  const slip = telemetry.wheels.reduce((sum, wheel) => sum + Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle)), 0) / 4;
  audio.update({
    rpm: telemetry.rpm,
    redline: getCar(telemetry.carId).redlineRpm,
    throttle: telemetry.throttle,
    gear: telemetry.gear,
    speedMs: telemetry.speedMs,
    slip,
    colliding: telemetry.colliding,
    weather: session.weather,
    listener: { x: telemetry.position.x, z: telemetry.position.z, yaw: yawFromQuat(telemetry.orientation) },
    opponents: session.allTelemetry().slice(1).map((car) => ({
      id: car.id,
      x: car.telemetry.position.x,
      z: car.telemetry.position.z,
      rpm: car.telemetry.rpm,
      speedMs: car.telemetry.speedMs,
    })),
  });
}

function simulate(dt: number): void {
  if (!session || screen === "menu" || screen === "settings") return;
  const controls = sampleControls(session.telemetry().gearboxMode);
  if (controls.pause) {
    if (screen === "race") {
      session.pause();
      screen = "pause";
    } else if (screen === "pause") {
      session.resume();
      screen = "race";
    } else if (screen === "replay") {
      screen = "results";
    }
  }
  if (controls.cycleCamera) nextCamera();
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
  } else if (screen === "replay") {
    replayTime += dt;
    const lastFrame = session.replayFrames().at(-1);
    if (lastFrame && replayTime > lastFrame.t) replayTime = 0;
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

  const telemetry = screen === "replay" ? replayTelemetry() ?? session.telemetry() : session.telemetry();
  syncViews(dt);
  if (!cameraLocked) placeCamera(telemetry);
  updatePresentation(dt, telemetry);
  if (screen === "race" || screen === "replay" || paintedScreen !== screen) paint();
  view.renderer.render(view.scene, view.camera);
  requestAnimationFrame(frame);
}

function simLoop(): void {
  simulate(1 / 30);
  window.setTimeout(simLoop, 1000 / 30);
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
  setCamera: (mode: CameraMode) => void;
  lookAt: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => void;
  renderStats: () => { calls: number; triangles: number };
  graphics: () => { quality: string; pixelRatio: number; fogFar: number; shadows: boolean; particles: number; streetLights: number };
  setWeather: (weather: Weather) => void;
  setTimeOfDay: (time: TimeOfDay) => void;
  setGraphics: (quality: GraphicsQuality) => void;
  camera: () => CameraMode;
  atmosphere: () => AtmosphereStats | null;
  audio: () => { started: boolean; master: number; engine: number; effects: number };
  startReplay: () => void;
  effects: () => { particles: number; skidMarks: number; smoke: number; spray: number } | null;
  lights: () => {
    street: Array<{ x: number; y: number; z: number; intensity: number; visible: boolean }>;
    beams: Array<{ intensity: number; x: number; y: number; z: number; tx: number; ty: number; tz: number }>;
  };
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
    shadows: view.renderer.shadowMap.enabled,
    particles: qualityBudget(settings.graphics).particles,
    streetLights: qualityBudget(settings.graphics).streetLights,
  }),
  setWeather: (weather) => {
    settings.weather = weather;
    session?.setConditions(weather, settings.timeOfDay, featureFlags());
    persist();
  },
  setTimeOfDay: (time) => {
    settings.timeOfDay = time;
    session?.setConditions(settings.weather, time, featureFlags());
    persist();
  },
  setGraphics: (quality) => {
    settings.graphics = quality;
    applyGraphicsQuality(view, quality, true);
    effects?.applyQuality(quality);
    persist();
  },
  camera: () => cameraMode,
  atmosphere: () => atmosphere,
  audio: () => ({ started: audio.started, ...audio.volumesNow() }),
  effects: () => effects?.stats() ?? null,
  startReplay: () => {
    if (!session) return;
    replayTime = 0;
    screen = "replay";
    cameraSnap = true;
    paint();
  },
  lights: () => {
    const group = view.scene.getObjectByName("local-streetlights");
    const street = (group?.children ?? []).map((child) => {
      const light = child as THREE.PointLight;
      return { x: light.position.x, y: light.position.y, z: light.position.z, intensity: light.intensity, visible: light.visible };
    });
    const beams: Array<{ intensity: number; x: number; y: number; z: number; tx: number; ty: number; tz: number }> = [];
    view.scene.traverse((object) => {
      const light = object as THREE.SpotLight;
      if (!light.isSpotLight) return;
      const origin = new THREE.Vector3();
      const target = new THREE.Vector3();
      light.getWorldPosition(origin);
      light.target.getWorldPosition(target);
      beams.push({ intensity: light.intensity, x: origin.x, y: origin.y, z: origin.z, tx: target.x, ty: target.y, tz: target.z });
    });
    return { street, beams };
  },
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
simLoop();
