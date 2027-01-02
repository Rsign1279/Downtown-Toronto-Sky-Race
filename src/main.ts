import { createModule as createSkylineModule, type FxModule as SkylineModule } from "./fx/skyline";
import { createModule as createLighting, type LightingModule } from "./fx/lighting";
import type { LightingFrameState } from "./fx/lighting/types";
import * as THREE from "three";
import { getCar } from "./sim/cars";
import { yawFromQuat } from "./sim/math";
import type { DriveInput, VehicleTelemetry } from "./sim/types";
import { bindControls, sampleControls, setControlSettings } from "./input/controls";
import { createCarView as createBoxCarView, type CarView } from "./render/carMesh";
import { bindHeroCarRuntime, installHeroCarFactory, updateHeroCars } from "./fx/herocar";
import { CAMERA_FOLLOW_RATE, CHASE_FOLLOW_RATE, followBlend } from "./render/cameraFollow";
import { createScene, disposeObject, disposeScene, resizeScene, type SceneView } from "./render/scene";
import { createGpuTimer } from "./fx/postfx/gpuTimer";
import { finishDrawing, softwareRenderer } from "./render/software";
import { SIM_DT } from "./sim/world";
import { applyAtmosphere, type AtmosphereStats } from "./render/atmosphere";
import { createModule as createMaterialsModule, type MaterialsModule } from "./fx/materials";
import { RaceEffects } from "./render/effects";
import { qualityBudget } from "./render/quality";
import { createModule as createCrowd } from "./fx/crowd";
import { createModule as createDressing, type DressingModule } from "./fx/dressing";
import { createModule as createPostfx, type PostfxModule } from "./fx/postfx";
import { createModule as createSurfaces, vehicleToTrackData, type SurfacesModule } from "./fx/surfaces";
import { createModule as createParticles, type ParticlesModule } from "./fx/particles";
import type { FxState } from "./fx/postfx/types";
import { createModule as createCarsFx, type CarsModule } from "./fx/cars";
import { createModule as createStreetlampsFx } from "./fx/streetlamps";
import type { FxModule } from "./fx/streetlamps/types";
import { RaceAudio } from "./audio/raceAudio";
import { defaultTrack, lightingFor, type TimeOfDay, type Weather } from "./sim/conditions";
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
let lastSim = performance.now();
let simCarry = 0;
const MAX_CATCHUP_STEPS = Math.round(2 / SIM_DT);
let menuWorldReady = false;
let previewCarId = selection.carId;
let previewCircuitId = selection.circuitId;
let paintedScreen: Screen | null = null;
let webglFailed = false;
let replayTime = 0;
let atmosphere: AtmosphereStats | null = null;
let crowd: ReturnType<typeof createCrowd> | null = null;
let dressing: DressingModule | null = null;
let postfx: PostfxModule | null = null;
let carsFx: CarsModule | null = null;
let streetlampsFx: FxModule | null = null;
let materialsFx: MaterialsModule | null = null;
let lighting: LightingModule | null = null;
let surfacesFx: SurfacesModule | null = null;
let particlesFx: ParticlesModule | null = null;
let skyline: SkylineModule | null = null;
let cityQuality: GraphicsQuality | undefined;
let activeCircuit: string | null = null;
const audio = new RaceAudio();
const createCarView = createBoxCarView;
installHeroCarFactory();

function skylineState(inMenu: boolean) {
  return {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather: session?.weather ?? settings.weather,
    wetness: 0,
    cameraMode,
    speedKmh: session?.telemetry().speedKmh ?? 0,
    inReplay: screen === "replay",
    inMenu,
  };
}

function attachSkyline(): void {
  skyline?.dispose();
  skyline = null;
  if (!view) return;
  skyline = createSkylineModule({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  });
}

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
  carsFx?.dispose();
  carsFx = null;
  for (const car of carViews) {
    view.scene.remove(car.group);
    disposeObject(car.group);
  }
  carViews = [];
  if (ghostView) {
    view.scene.remove(ghostView.group);
    disposeObject(ghostView.group);
    ghostView = null;
  }
  if (effects) {
    view.scene.remove(effects.group);
    effects.dispose();
    effects = null;
  }
}

// Lamps belong to the city, which the menu and the race share. Cars belong to the car views.
function bindCarsAndLamps(): void {
  const ctx = { THREE, ...view, quality: settings.graphics };
  streetlampsFx ??= createStreetlampsFx(ctx);
  carsFx?.dispose();
  carsFx = createCarsFx(ctx);
  carsFx.attach(carViews, ghostView);
}

function updateCarsAndLamps(dt: number): void {
  const state = {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather: session?.weather ?? settings.weather,
    wetness: session?.track.wetness ?? defaultTrack(settings.weather).wetness,
    cameraMode,
    speedKmh: session?.telemetry().speedKmh ?? 0,
    inReplay: screen === "replay",
    inMenu: screen === "menu" || screen === "settings",
    streetGlow: atmosphere?.streetGlow,
  };
  carsFx?.update(dt, state);
  streetlampsFx?.update(dt, state);
}

function dressingCircuit(world: RaceSession["world"]): string | null {
  if (world.kind !== "toronto" || !("circuitId" in world)) return null;
  const circuitId = (world as { circuitId?: string | null }).circuitId;
  return circuitId ?? null;
}

function attachDressing(world: RaceSession["world"]): void {
  dressing?.dispose();
  dressing = null;
  if (!view.city) return;
  dressing = createDressing({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  }, dressingCircuit(world));
  crowd = createCrowd(view.scene, dressing.plan().spectators);
}

function dressingState() {
  return {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather: session?.weather ?? settings.weather,
    wetness: session?.track.wetness ?? 0,
    cameraMode,
    speedKmh: session?.telemetry().speedKmh ?? 0,
    inReplay: screen === "replay",
    inMenu: screen === "menu" || screen === "settings",
  };
}

function currentFxState(speedKmh = 0): FxState {
  const timeOfDay = session?.timeOfDay ?? settings.timeOfDay;
  const weather = session?.weather ?? settings.weather;
  const wetness = session?.track.wetness ?? (weather === "rain" ? 0.42 : weather === "snow" ? 0.28 : 0);
  return {
    timeOfDay,
    weather,
    wetness,
    cameraMode,
    speedKmh,
    inReplay: screen === "replay",
    inMenu: screen === "menu" || screen === "settings" || screen === "results" || screen === "pause",
  };
}

function attachPostfx(): void {
  if (!view) return;
  const ctx = {
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  };
  if (postfx) postfx.rebind(ctx);
  else postfx = createPostfx(ctx);
  postfx.setQuality(settings.graphics);
}

// Viewpoints and flyover move the camera, so shadows and sky are fitted afterwards. Fitting them
// resets the projection, so the skyline mirrors it again before anything is drawn.
function updateView(dt: number, inMenu: boolean): void {
  crowd?.update(dt, view.camera, dressing?.detail());
  skyline?.update(dt, skylineState(inMenu));
  lighting?.update(dt, lightingState());
  skyline?.alignCamera();
}

// The benchmark advances the race once per presentation, independent of GPU speed.
const perfWindow = window as Window & { __PERF_GPU__?: boolean; __PERF_FIXED__?: boolean };
const emptyFrame = { calls: 0, triangles: 0, textures: 0, programs: 0, gpuMs: null as number | null, gpuPending: false };
let frameStats = emptyFrame;
let gpuTimer: ReturnType<typeof createGpuTimer> | null = null;

function presentScene(): void {
  const info = view.renderer.info;
  const autoReset = info.autoReset;
  info.autoReset = false;
  info.reset();
  const stats = { ...emptyFrame };
  if (gpuTimer === null && perfWindow.__PERF_GPU__) {
    gpuTimer = createGpuTimer(view.renderer.getContext() as WebGL2RenderingContext);
  }
  const endTimer = gpuTimer?.(stats);
  try {
    lighting?.preRender();
    if (postfx) postfx.render();
    else view.renderer.render(view.scene, view.camera);
    frameStats = Object.assign(stats, { calls: info.render.calls, triangles: info.render.triangles,
      textures: info.memory.textures, programs: info.programs?.length ?? 0 });
  } finally {
    endTimer?.();
    info.autoReset = autoReset;
  }
}

function lightingState(): LightingFrameState {
  const race = session?.snapshot();
  return {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather: session?.weather ?? settings.weather,
    wetness: race?.wetness ?? defaultTrack(settings.weather).wetness,
    cameraMode,
    speedKmh: session?.telemetry().speedKmh ?? 0,
    inReplay: screen === "replay",
    inMenu: screen === "menu" || screen === "settings",
  };
}

function bindLighting(): void {
  if (lighting) return;
  lighting = createLighting({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  });
}

function replaceView(world: RaceSession["world"]): void {
  const circuit = dressingCircuit(world);
  clearCars();
  if (view?.city && world.kind === "toronto" && cityQuality === settings.graphics && circuit === activeCircuit) {
    // The menu preview and the race share static geometry, textures and GPU programs.
    view.camera.fov = 62;
    view.camera.updateProjectionMatrix();
    bindHeroCarRuntime({ renderer: view.renderer, camera: view.camera });
    return;
  }
  activeCircuit = circuit;
  cityQuality = settings.graphics;
  const renderer = view?.renderer;
  materialsFx?.dispose();
  materialsFx = null;
  streetlampsFx?.dispose();
  streetlampsFx = null;
  crowd?.dispose();
  crowd = null;
  dressing?.dispose();
  lighting?.dispose();
  lighting = null;
  surfacesFx?.dispose();
  surfacesFx = null;
  particlesFx?.dispose();
  particlesFx = null;
  skyline?.dispose();
  skyline = null;
  dressing = null;
  if (view) disposeScene(view);
  view = createScene(world, settings.graphics, renderer);
  bindHeroCarRuntime({ renderer: view.renderer, camera: view.camera });
  attachDressing(world);
  attachSkyline();
}

function surfacesState(speedKmh: number, inMenu: boolean) {
  const weather = session?.weather ?? settings.weather;
  const track = session?.track ?? defaultTrack(weather);
  return {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather,
    wetness: track.wetness,
    snowCover: track.snowCover,
    cameraMode,
    speedKmh,
    inReplay: screen === "replay",
    inMenu,
  };
}

function bindParticles(): void {
  if (particlesFx || !view) return;
  particlesFx = createParticles({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  });
}

function bindSurfaces(): void {
  if (surfacesFx || !view) return;
  surfacesFx = createSurfaces({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  });
}

function stampSurfaceWheels(): void {
  if (!surfacesFx || !session) return;
  surfacesFx.stampWheels(session.allTelemetry().map((car) => vehicleToTrackData(
    car.telemetry.wheels,
    yawFromQuat(car.telemetry.orientation),
  )));
}

function bindMaterials(): void {
  if (materialsFx) {
    materialsFx.refresh();
    return;
  }
  materialsFx = createMaterialsModule({
    THREE,
    scene: view.scene,
    camera: view.camera,
    renderer: view.renderer,
    sun: view.sun,
    hemi: view.hemi,
    city: view.city,
    quality: settings.graphics,
  });
}

function materialsState(speedKmh: number, wetness: number, inMenu: boolean, inReplay: boolean) {
  return {
    timeOfDay: session?.timeOfDay ?? settings.timeOfDay,
    weather: session?.weather ?? settings.weather,
    wetness,
    cameraMode,
    speedKmh,
    inReplay,
    inMenu,
  };
}

function rebuildScene(next: RaceSession): void {
  replaceView(next.world);
  effects = new RaceEffects(settings.graphics);
  view.scene.add(effects.group);
  for (const racer of next.allTelemetry()) {
    const carView = createCarView(getCar(racer.carId), carViews.length === 0);
    carView.group.userData.player = carViews.length === 0;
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
  bindCarsAndLamps();
  cameraSnap = true;
  cameraLocked = false;
  attachPostfx();
  bindMaterials();
  bindLighting();
  bindSurfaces();
  bindParticles();
}

function showMenuWorld(): void {
  if (menuWorldReady) return;
  const preview = new RaceSession({
    mode: selection.mode === "free-roam" ? "free-roam" : "time-trial",
    circuitId: selection.circuitId,
    carId: selection.carId,
    laps: 1,
    difficulty: selection.difficulty,
    weather: settings.weather,
    timeOfDay: settings.timeOfDay,
    features: featureFlags(),
  });
  replaceView(preview.world);
  previewCarId = selection.carId;
  previewCircuitId = selection.circuitId;
  effects = new RaceEffects(settings.graphics);
  view.scene.add(effects.group);
  const carView = createCarView(getCar(selection.carId), true);
  view.scene.add(carView.group);
  carView.group.userData.player = true;
  carViews = [carView];
  const light = lightingFor(settings.timeOfDay, settings.weather);
  const pose = preview.telemetry();
  carView.sync(pose, 0, light.headlight);
  atmosphere = applyAtmosphere(view, view.city, settings.timeOfDay, preview.track, settings.graphics, pose.position);
  const yaw = yawFromQuat(pose.orientation);
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  view.camera.position.set(pose.position.x - forwardX * 9, 3.6, pose.position.z - forwardZ * 9);
  view.camera.lookAt(pose.position.x + rightX * 7, 1.1, pose.position.z + rightZ * 7);
  bindCarsAndLamps();
  bindMaterials();
  bindLighting();
  bindSurfaces();
  bindParticles();
  menuWorldReady = true;
  attachPostfx();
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
  lastSim = performance.now();
  simCarry = 0;
  screen = "race";
  menuWorldReady = false;
  replayTime = 0;
}

function quitToMenu(): void {
  session = null;
  screen = "menu";
  menuWorldReady = false;
  audio.silence();
  showMenuWorld();
  paint();
}

function showWebglError(): void {
  webglFailed = true;
  hud.classList.add("interactive");
  hud.innerHTML = `
    <section class="menu" data-testid="webgl-error">
      <h1>WebGL unavailable</h1>
      <p>This browser could not start WebGL, so the 3D race cannot run. Try a browser with WebGL enabled.</p>
    </section>
  `;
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
    if ((selection.mode === "free-roam") !== (mode === "free-roam")) menuWorldReady = false;
    selection.mode = mode;
    paint();
    return;
  }
  const action = target.closest("button")?.getAttribute("data-action");
  if (!action) return;
  if (action === "start") startRace();
  if (action === "settings") {
    screen = "settings";
  }
  if (action === "back") {
    screen = "menu";
  }
  if (action === "resume" && session) {
    session.resume();
    screen = "race";
  }
  if (action === "restart" && session) {
    session.restart();
    carsFx?.restart();
    screen = "race";
    cameraSnap = true;
  }
  if (action === "quit") {
    quitToMenu();
    return;
  }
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
  if (field === "carId") {
    selection.carId = target.value;
    menuWorldReady = false;
  }
  if (field === "circuitId") {
    selection.circuitId = target.value;
    menuWorldReady = false;
  }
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
    applyGraphicsChoice(settings.graphics);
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

function applyGraphicsChoice(quality: GraphicsQuality): void {
  settings.graphics = quality;
  if (session) rebuildScene(session);
  else {
    menuWorldReady = false;
    showMenuWorld();
  }
}

function placeCamera(telemetry: VehicleTelemetry, dt: number): void {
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
    const rate = cameraMode === "chase" ? CHASE_FOLLOW_RATE : CAMERA_FOLLOW_RATE;
    view.camera.position.lerp(desired, followBlend(dt, rate));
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
      viewCar.rig.replaySpeed = car.speedKmh / 3.6;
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
  materialsFx?.update(dt, materialsState(telemetry.speedKmh, session.track.wetness, false, screen === "replay"));
  surfacesFx?.update(dt, surfacesState(telemetry.speedKmh, false));
  stampSurfaceWheels();
  particlesFx?.update(dt, surfacesState(telemetry.speedKmh, false), session.allTelemetry().map((car) => car.telemetry));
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
      paint();
    } else if (screen === "pause") {
      session.resume();
      screen = "race";
    } else if (screen === "replay") {
      screen = "results";
    }
  }
  if (screen === "race" || screen === "replay") {
    if (controls.cycleCamera) nextCamera();
    if (controls.toggleOverhead) {
      cameraMode = cameraMode === "overhead" ? "chase" : "overhead";
      cameraSnap = true;
    }
  }
  if (screen === "pause") simCarry = 0;
  if (screen === "race") {
    if (controls.reset) session.resetToTrack();
    session.setPlayerInput(controls.input);
    simCarry += dt;
    let steps = 0;
    while (simCarry >= SIM_DT && steps < MAX_CATCHUP_STEPS) {
      session.step();
      simCarry -= SIM_DT;
      steps += 1;
    }
    if (steps === MAX_CATCHUP_STEPS) simCarry = 0;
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

// A CPU rasterizer can take half a second per draw. Leaving the next animation frame free costs the
// view 16 ms and lets input, menus, and the browser's own compositing through in between.
let resting = false;

function frame(now: number): void {
  if (webglFailed) return;
  if (resting) {
    resting = false;
    requestAnimationFrame(frame);
    return;
  }
  try {
    drawFrame(now);
    resting = softwareRenderer(view.renderer);
    if (resting) {
      // The browser would otherwise wait for a CPU rasterizer after this callback, with the simulation
      // timer held up. Wait here instead, then make up the time before anything reads the race.
      finishDrawing(view.renderer);
      catchUp(performance.now());
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/webgl|context/i.test(message)) {
      showWebglError();
      return;
    }
    throw error;
  }
}

function drawFrame(now: number): void {
  const dt = perfWindow.__PERF_FIXED__ ? 1 / 30 : Math.min(1, Math.max(0, (now - last) / 1000));
  if (perfWindow.__PERF_FIXED__) simulate(dt);
  last = now;
  if (screen === "menu" || screen === "settings") {
    showMenuWorld();
    effects?.update([], defaultTrack(settings.weather), view.camera.position, dt);
    dressing?.update(dt, dressingState());
    updateCarsAndLamps(dt);
    materialsFx?.update(dt, materialsState(0, defaultTrack(settings.weather).wetness, true, false));
    surfacesFx?.update(dt, surfacesState(0, true));
    particlesFx?.update(dt, surfacesState(0, true), []);
    updateHeroCars();
    updateView(dt, true);
    postfx?.update(dt, currentFxState());
    presentScene();
    requestAnimationFrame(frame);
    return;
  }
  if (!session) {
    requestAnimationFrame(frame);
    return;
  }

  const telemetry = screen === "replay" ? replayTelemetry() ?? session.telemetry() : session.telemetry();
  syncViews(dt);
  if (!cameraLocked) placeCamera(telemetry, dt);
  updatePresentation(dt, telemetry);
  updateHeroCars();
  dressing?.update(dt, dressingState());
  updateCarsAndLamps(dt);
  updateView(dt, false);
  postfx?.update(dt, currentFxState(telemetry.speedKmh));
  if (screen === "replay" && paintedScreen === "replay") {
    const clock = hud.querySelector("[data-replay-time]");
    if (clock) clock.textContent = `${replayTime.toFixed(1)} s · ${cameraMode}`;
  } else if (screen === "race" || paintedScreen !== screen) paint();
  presentScene();
  requestAnimationFrame(frame);
}

// Moves the race up to the present, and the camera with it.
function catchUp(now: number): void {
  if (perfWindow.__PERF_FIXED__) return;
  const elapsed = Math.min(MAX_CATCHUP_STEPS * SIM_DT, Math.max(0, (now - lastSim) / 1000));
  lastSim = now;
  simulate(elapsed);
  // Keep the chase camera following the car between slow GPU frames.
  if (session && screen === "race" && !cameraLocked && cameraMode === "chase" && now - last > 100) {
    placeCamera(session.telemetry(), elapsed);
  }
}

function simLoop(): void {
  if (webglFailed) return;
  try {
    catchUp(performance.now());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/webgl|context/i.test(message)) {
      showWebglError();
      return;
    }
    throw error;
  }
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
  renderStats: () => typeof frameStats;
  graphics: () => { quality: string; pixelRatio: number; fogFar: number; shadows: boolean; particles: number; streetLights: number };
  setWeather: (weather: Weather) => void;
  setTimeOfDay: (time: TimeOfDay) => void;
  setGraphics: (quality: GraphicsQuality) => void;
  camera: () => CameraMode;
  cameraPose: () => { x: number; y: number; z: number };
  atmosphere: () => AtmosphereStats | null;
  audio: () => { started: boolean; muted: boolean; master: number; engine: number; effects: number };
  preview: () => { carId: string; circuitId: string };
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
    if (!cameraLocked) placeCamera(session.telemetry(), 1 / 60);
    updateHeroCars();
    paint();
    updateCarsAndLamps(1 / 60);
    updateView(1 / 60, !session);
    postfx?.update(1 / 60, currentFxState(session.telemetry().speedKmh));
    presentScene();
  },
  drivePlayer: (enabled) => session?.setPlayerDriver(enabled ? "ai" : "human"),
  reset: () => session?.resetToTrack(),
  start: (mode) => startRace(mode),
  quit: () => quitToMenu(),
  setAssists: (assists) => {
    settings.abs = assists.abs ?? settings.abs;
    settings.tractionControl = assists.tractionControl ?? settings.tractionControl;
    settings.stabilityControl = assists.stabilityControl ?? settings.stabilityControl;
    session?.setAssists({
      abs: settings.abs,
      tractionControl: settings.tractionControl,
      stabilityControl: settings.stabilityControl,
    });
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
  renderStats: () => frameStats,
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
    if (!session) menuWorldReady = false;
    persist();
  },
  setTimeOfDay: (time) => {
    settings.timeOfDay = time;
    session?.setConditions(settings.weather, time, featureFlags());
    if (!session) menuWorldReady = false;
    persist();
  },
  setGraphics: (quality) => {
    applyGraphicsChoice(quality);
    persist();
  },
  camera: () => cameraMode,
  cameraPose: () => ({ x: view.camera.position.x, y: view.camera.position.y, z: view.camera.position.z }),
  atmosphere: () => atmosphere,
  audio: () => ({ started: audio.started, muted: audio.muted, ...audio.volumesNow() }),
  preview: () => ({ carId: previewCarId, circuitId: previewCircuitId }),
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
    mode: selection.mode === "free-roam" ? "free-roam" : "time-trial",
    circuitId: selection.circuitId,
    carId: selection.carId,
    laps: 1,
    difficulty: selection.difficulty,
    weather: settings.weather,
    timeOfDay: settings.timeOfDay,
    features: featureFlags(),
    assists: {
      abs: settings.abs,
      tractionControl: settings.tractionControl,
      stabilityControl: settings.stabilityControl,
    },
  });
  return preview.telemetry();
}

declare global {
  interface Window {
    __RACE_TEST__?: RaceTestHook;
  }
}

window.__RACE_TEST__ = hook;
window.addEventListener("resize", () => {
  if (view) resizeScene(view);
  skyline?.resize(window.innerWidth, window.innerHeight);
  lighting?.resize(window.innerWidth, window.innerHeight);
  dressing?.resize(window.innerWidth, window.innerHeight);
  postfx?.resize(window.innerWidth, window.innerHeight);
  carsFx?.resize(window.innerWidth, window.innerHeight);
  streetlampsFx?.resize(window.innerWidth, window.innerHeight);
  materialsFx?.resize(window.innerWidth, window.innerHeight);
  surfacesFx?.resize(window.innerWidth, window.innerHeight);
  particlesFx?.resize(window.innerWidth, window.innerHeight);
});
try {
  showMenuWorld();
  paint();
  requestAnimationFrame((now) => {
    last = now;
    hook.ready = true;
    frame(now);
  });
  simLoop();
} catch {
  showWebglError();
}
