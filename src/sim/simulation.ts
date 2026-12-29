import { CARS, DEFAULT_CAR_ID, getCar } from "./cars";
import { cloneInput, emptyInput, type AssistSettings, type DriveInput, type GearboxMode, type VehicleTelemetry } from "./types";
import { Vehicle } from "./vehicle";
import { SIM_DT, createProvingGround, type World } from "./world";
import { createTorontoWorld } from "../world/cityWorld";
import { Rng } from "./rng";
import { defaultTrack, stepTrack, type SimFeatures, type TrackState, type Weather } from "./conditions";

export interface SimulationOptions {
  carId?: string;
  seed?: number;
  gearboxMode?: GearboxMode;
  assists?: Partial<AssistSettings>;
  world?: "proving-ground" | "toronto";
  circuitId?: string | null;
  features?: Partial<SimFeatures>;
  weather?: Weather;
}

export class Simulation {
  world: World;
  vehicle: Vehicle;
  time = 0;
  stepCount = 0;
  accumulator = 0;
  input: DriveInput = emptyInput();
  readonly seed: number;
  readonly rng: Rng;
  paused = false;
  track: TrackState;

  constructor(options: SimulationOptions = {}) {
    this.world = options.world === "toronto" ? createTorontoWorld(options.circuitId ?? null) : createProvingGround();
    this.seed = options.seed ?? 1;
    this.rng = new Rng(this.seed);
    const car = getCar(options.carId ?? DEFAULT_CAR_ID);
    this.vehicle = new Vehicle(car, this.world.spawn);
    if (options.gearboxMode) this.vehicle.gearboxMode = options.gearboxMode;
    if (options.assists) this.vehicle.setAssists(options.assists);
    this.track = defaultTrack(options.weather ?? "dry");
    if (options.features) this.vehicle.setFeatures(options.features);
    this.vehicle.setTrack(this.track);
  }

  setWeather(weather: Weather): void {
    this.track = defaultTrack(weather);
    this.vehicle.setTrack(this.track);
  }

  setInput(partial: Partial<DriveInput>): void {
    this.input = { ...this.input, ...partial };
  }

  clearPulses(): void {
    this.input.shiftUp = false;
    this.input.shiftDown = false;
    this.input.requestReverse = false;
    this.input.requestNeutral = false;
  }

  setCourse(circuitId: string | null): void {
    this.world = createTorontoWorld(circuitId);
    this.reset(this.vehicle.def.id);
  }

  setCar(carId: string): void {
    const assists = { ...this.vehicle.assists };
    const mode = this.vehicle.gearboxMode;
    const features = { ...this.vehicle.features };
    this.vehicle = new Vehicle(getCar(carId), this.world.spawn);
    this.vehicle.setAssists(assists);
    this.vehicle.gearboxMode = mode;
    this.vehicle.setFeatures(features);
    this.vehicle.setTrack(this.track);
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
  }

  reset(carId?: string): void {
    if (carId) this.setCar(carId);
    else this.vehicle.reset(this.world.spawn);
    this.vehicle.setTrack(this.track);
    this.time = 0;
    this.stepCount = 0;
    this.accumulator = 0;
    this.input = emptyInput();
  }

  teleport(x: number, z: number, yaw = 0): void {
    this.vehicle.reset({ x, y: 0.55, z, yaw });
  }

  step(dt = SIM_DT): void {
    if (this.paused) return;
    if (this.vehicle.features.weather) {
      this.track = stepTrack(this.track, dt);
      this.vehicle.setTrack(this.track);
    }
    this.vehicle.step(this.world, this.input, dt);
    this.clearPulses();
    this.time += dt;
    this.stepCount += 1;
  }

  /** Advance using a render frame duration. Physics stays on a fixed step. */
  advance(frameDt: number): void {
    if (this.paused) return;
    const clamped = Math.min(Math.max(frameDt, 0), 0.1);
    this.accumulator += clamped;
    let guard = 0;
    while (this.accumulator >= SIM_DT && guard < 16) {
      this.step(SIM_DT);
      this.accumulator -= SIM_DT;
      guard += 1;
    }
  }

  runSteps(count: number, input?: Partial<DriveInput>): void {
    if (input) this.setInput(input);
    for (let i = 0; i < count; i++) this.step(SIM_DT);
  }

  telemetry(): VehicleTelemetry {
    return this.vehicle.telemetry();
  }

  snapshot(): {
    time: number;
    stepCount: number;
    input: DriveInput;
    telemetry: VehicleTelemetry;
  } {
    return {
      time: this.time,
      stepCount: this.stepCount,
      input: cloneInput(this.input),
      telemetry: this.telemetry(),
    };
  }
}

export function listCars() {
  return CARS.map((c) => ({
    id: c.id,
    name: c.name,
    className: c.className,
    blurb: c.blurb,
    layout: c.layout,
    mass: c.mass,
  }));
}

export { SIM_DT, CARS, DEFAULT_CAR_ID };
