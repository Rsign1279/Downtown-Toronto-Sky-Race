import { CARS, getCar } from "../sim/cars";
import { yawFromQuat } from "../sim/math";
import { Rng } from "../sim/rng";
import { emptyInput, type AssistSettings, type DriveInput } from "../sim/types";
import { Vehicle } from "../sim/vehicle";
import { SIM_DT, nearestRoad, type World } from "../sim/world";
import { CITY, circuitById, type CityCircuit } from "../world/cityData";
import { createTorontoWorld } from "../world/cityWorld";
import {
  FEATURES_ON,
  aiSpeedScale,
  defaultTrack,
  draftStrength,
  headlightsNeeded,
  stepTrack,
  type SimFeatures,
  type TimeOfDay,
  type TrackState,
  type Weather,
} from "../sim/conditions";
import { driveAi } from "./ai";
import {
  bestLapKey,
  type BestLap,
  type Difficulty,
  type GhostSample,
  type SaveData,
} from "./storage";
import { rankStandings, type Standing } from "./standings";
import { nearestForward } from "./ai";
import { gridSlot, linePoints, poseBefore, sampleTrack, sectorForCheckpoint, wrapAngle, type TrackPoint } from "./track";

export type RaceMode = "quick" | "time-trial" | "free-roam";
export type RacePhase = "countdown" | "racing" | "paused" | "finished";

export interface RaceOptions {
  mode: RaceMode;
  circuitId: string;
  carId: string;
  laps: number;
  difficulty: Difficulty;
  assists?: Partial<AssistSettings>;
  seed?: number;
  playerDriver?: "human" | "ai";
  save?: SaveData;
  weather?: Weather;
  timeOfDay?: TimeOfDay;
  features?: Partial<SimFeatures>;
}

export interface RacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  carId: string;
  x: number;
  z: number;
  yaw: number;
  speedKmh: number;
  rpm: number;
  gear: number;
  lap: number;
  nextCheckpoint: number;
  checkpointsHit: number;
  lapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  sector: number;
  sectorTimes: Array<number | null>;
  finished: boolean;
  finishTime: number | null;
  penalty: number;
  lapInvalid: boolean;
  wrongWay: boolean;
  progress: number;
  resets: number;
  skipped: boolean;
}

export interface RaceSnapshot {
  mode: RaceMode;
  phase: RacePhase;
  circuitId: string;
  circuitName: string;
  laps: number;
  difficulty: Difficulty;
  countdown: number;
  raceTime: number;
  player: RacerState;
  racers: RacerState[];
  standings: Standing[];
  ghost: GhostSample | null;
  bestLap: BestLap | null;
  street: string;
  warning: string;
  weather: Weather;
  timeOfDay: TimeOfDay;
  wetness: number;
  snowCover: number;
  features: SimFeatures;
  replayFrames: number;
}

const AI_NAMES = ["Northline", "Harbour Fox", "King Street", "Lakeshore", "Union Bell"];
const CHECKPOINT_RADIUS = 16;
const COUNTDOWN_SECONDS = 3;
const RESET_PENALTY = 3;
const CUT_PENALTY = 2;
const REPLAY_DT = 0.1;

export interface ReplayFrame {
  t: number;
  cars: Array<{ id: string; x: number; y: number; z: number; yaw: number; speedKmh: number }>;
}

interface Racer {
  id: string;
  name: string;
  isPlayer: boolean;
  vehicle: Vehicle;
  hint: number;
  nextCheckpoint: number;
  checkpointsHit: number;
  lapsDone: number;
  lapStart: number;
  lastLap: number | null;
  bestLap: number | null;
  sector: number;
  sectorTimes: Array<number | null>;
  sectorMark: number;
  finished: boolean;
  finishTime: number | null;
  penalty: number;
  lapInvalid: boolean;
  wrongWay: boolean;
  wrongWayTimer: number;
  offLineTimer: number;
  cutArmed: boolean;
  progress: number;
  stuckTimer: number;
  anchorX: number;
  anchorZ: number;
  reverseTimer: number;
  resets: number;
  skipped: boolean;
  lastCheckpoint: number;
  ghostClock: number;
  lapGhost: GhostSample[];
  rng: Rng;
}

function copyInput(input: DriveInput): DriveInput {
  return { ...input };
}

export class RaceSession {
  readonly mode: RaceMode;
  readonly circuitId: string;
  readonly laps: number;
  readonly difficulty: Difficulty;
  readonly world: World;
  readonly circuit: CityCircuit | null;
  phase: RacePhase;
  countdown = COUNTDOWN_SECONDS;
  raceTime = 0;
  playerInput: DriveInput = emptyInput();
  private readonly points: TrackPoint[];
  private readonly racers: Racer[];
  private playerDriver: "human" | "ai";
  private pausedFrom: RacePhase = "racing";
  private save: SaveData | null;
  private bestLap: BestLap | null;
  private ghostLap: GhostSample[] = [];
  private warning = "";
  weather: Weather;
  timeOfDay: TimeOfDay;
  features: SimFeatures;
  track: TrackState;
  private replay: ReplayFrame[] = [];
  private replayClock = 0;

  constructor(options: RaceOptions) {
    this.mode = options.mode;
    this.circuitId = options.circuitId;
    this.laps = Math.max(1, Math.round(options.laps));
    this.difficulty = options.difficulty;
    this.playerDriver = options.playerDriver ?? "human";
    this.save = options.save ?? null;
    const circuitMode = options.mode !== "free-roam";
    this.circuit = circuitMode ? circuitById(options.circuitId) : null;
    this.world = createTorontoWorld(circuitMode ? options.circuitId : null);
    this.points = this.circuit ? linePoints(this.circuit) : [];
    this.bestLap = this.save?.bestLaps[bestLapKey(options.circuitId, options.carId)] ?? null;
    this.ghostLap = this.bestLap?.ghost.slice() ?? [];
    this.weather = options.weather ?? "dry";
    this.timeOfDay = options.timeOfDay ?? "day";
    this.features = { ...FEATURES_ON, ...options.features };
    this.track = defaultTrack(this.weather);
    this.phase = circuitMode ? "countdown" : "racing";
    this.racers = this.spawnRacers(options);
    this.placeOnGrid();
  }

  setConditions(weather: Weather, timeOfDay: TimeOfDay, features?: Partial<SimFeatures>): void {
    this.weather = weather;
    this.timeOfDay = timeOfDay;
    if (features) this.features = { ...this.features, ...features };
    this.track = defaultTrack(weather);
    for (const racer of this.racers) {
      racer.vehicle.setFeatures(this.features);
      racer.vehicle.setTrack(this.track);
      racer.vehicle.headlightsOn = headlightsNeeded(timeOfDay, weather);
    }
  }

  replayFrames(): ReplayFrame[] {
    return this.replay;
  }

  racersGrip(): number {
    const grips = this.racers.map((racer) => racer.vehicle.gripFactor());
    return grips.reduce((sum, grip) => sum + grip, 0) / Math.max(1, grips.length);
  }

  replayPose(time: number): ReplayFrame | null {
    if (this.replay.length === 0) return null;
    let previous = this.replay[0]!;
    for (const frame of this.replay) {
      if (frame.t >= time) {
        const span = frame.t - previous.t || 1;
        const u = Math.max(0, Math.min(1, (time - previous.t) / span));
        return {
          t: time,
          cars: frame.cars.map((car, index) => {
            const before = previous.cars[index] ?? car;
            return {
              id: car.id,
              x: before.x + (car.x - before.x) * u,
              y: before.y + (car.y - before.y) * u,
              z: before.z + (car.z - before.z) * u,
              yaw: before.yaw + wrapAngle(car.yaw - before.yaw) * u,
              speedKmh: before.speedKmh + (car.speedKmh - before.speedKmh) * u,
            };
          }),
        };
      }
      previous = frame;
    }
    return previous;
  }

  private spawnRacers(options: RaceOptions): Racer[] {
    const assists = options.assists ?? {};
    const playerCar = getCar(options.carId);
    const count = options.mode === "quick" ? 6 : 1;
    const racers: Racer[] = [];
    for (let i = 0; i < count; i++) {
      const isPlayer = i === 0;
      const car = isPlayer ? playerCar : CARS[i % CARS.length]!;
      const vehicle = new Vehicle(car, this.world.spawn);
      vehicle.setAssists(assists);
      vehicle.setFeatures(this.features);
      vehicle.setTrack(this.track);
      vehicle.headlightsOn = headlightsNeeded(this.timeOfDay, this.weather);
      racers.push({
        id: isPlayer ? "player" : `ai-${i}`,
        name: isPlayer ? "You" : AI_NAMES[i - 1] ?? `Rival ${i}`,
        isPlayer,
        vehicle,
        hint: 0,
        nextCheckpoint: 1,
        checkpointsHit: 0,
        lapsDone: 0,
        lapStart: 0,
        lastLap: null,
        bestLap: null,
        sector: 0,
        sectorTimes: [null, null, null],
        sectorMark: 0,
        finished: false,
        finishTime: null,
        penalty: 0,
        lapInvalid: false,
        wrongWay: false,
        wrongWayTimer: 0,
        offLineTimer: 0,
        cutArmed: true,
        progress: 0,
        stuckTimer: 0,
        anchorX: 0,
        anchorZ: 0,
        reverseTimer: 0,
        resets: 0,
        skipped: false,
        lastCheckpoint: 0,
        ghostClock: 0,
        lapGhost: [],
        rng: new Rng((options.seed ?? 7) + i * 17),
      });
    }
    return racers;
  }

  private placeOnGrid(): void {
    if (this.mode === "free-roam" || !this.circuit) {
      const spawn = this.world.spawn;
      this.racers[0]!.vehicle.reset(spawn);
      return;
    }
    const circuit = this.circuit;
    this.racers.forEach((racer, index) => {
      const slot = gridSlot(this.points, index);
      racer.vehicle.reset({ x: slot.x, y: 0.55, z: slot.z, yaw: slot.yaw });
      racer.hint = nearestForward(this.points, slot.x, slot.z, 0);
      racer.nextCheckpoint = 1;
      racer.checkpointsHit = 0;
      racer.lapsDone = 0;
      racer.lapStart = 0;
      racer.lastLap = null;
      racer.bestLap = null;
      racer.sector = 0;
      racer.sectorTimes = [null, null, null];
      racer.sectorMark = 0;
      racer.finished = false;
      racer.finishTime = null;
      racer.penalty = 0;
      racer.lapInvalid = false;
      racer.wrongWay = false;
      racer.wrongWayTimer = 0;
      racer.offLineTimer = 0;
      racer.cutArmed = true;
      const sample = sampleTrack(this.points, slot.x, slot.z, 0);
      racer.progress = sample.distance > circuit.length * 0.5 ? sample.distance - circuit.length : sample.distance;
      racer.stuckTimer = 0;
      racer.anchorX = slot.x;
      racer.anchorZ = slot.z;
      racer.reverseTimer = 0;
      racer.resets = 0;
      racer.skipped = false;
      racer.lastCheckpoint = 0;
      racer.ghostClock = 0;
      racer.lapGhost = [];
    });
  }

  setPlayerInput(input: Partial<DriveInput>): void {
    this.playerInput = { ...this.playerInput, ...input };
  }

  setPlayerDriver(driver: "human" | "ai"): void {
    this.playerDriver = driver;
  }

  setAssists(assists: Partial<AssistSettings>): void {
    for (const racer of this.racers) racer.vehicle.setAssists(assists);
  }

  pause(): void {
    if (this.phase === "paused" || this.phase === "finished") return;
    this.pausedFrom = this.phase;
    this.phase = "paused";
  }

  resume(): void {
    if (this.phase !== "paused") return;
    this.phase = this.pausedFrom;
  }

  restart(): void {
    this.raceTime = 0;
    this.countdown = COUNTDOWN_SECONDS;
    this.warning = "";
    this.playerInput = emptyInput();
    this.phase = this.mode === "free-roam" ? "racing" : "countdown";
    this.track = defaultTrack(this.weather);
    this.replay = [];
    this.replayClock = 0;
    this.placeOnGrid();
    for (const racer of this.racers) {
      racer.vehicle.setFeatures(this.features);
      racer.vehicle.setTrack(this.track);
    }
  }

  resetToTrack(racerId = "player"): void {
    const racer = this.racers.find((item) => item.id === racerId);
    if (!racer || this.phase === "finished") return;
    this.placeRacerOnTrack(racer, this.mode !== "free-roam");
  }

  teleport(racerId: string, x: number, z: number, yaw: number): void {
    const racer = this.racers.find((item) => item.id === racerId);
    if (!racer) return;
    racer.vehicle.reset({ x, y: 0.55, z, yaw });
    racer.hint = 0;
  }

  step(dt = SIM_DT): void {
    if (this.phase === "paused") return;
    if (this.phase === "finished" && this.allFinished()) return;
    if (this.features.weather) this.track = stepTrack(this.track, dt);
    for (const racer of this.racers) {
      racer.vehicle.setTrack(this.track);
      racer.vehicle.headlightsOn = headlightsNeeded(this.timeOfDay, this.weather);
    }
    this.applyDraft();

    if (this.phase === "countdown") {
      this.countdown -= dt;
      this.holdGrid();
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = "racing";
        this.raceTime = 0;
        for (const racer of this.racers) racer.lapStart = 0;
      }
      return;
    }

    for (const racer of this.racers) {
      if (racer.finished) {
        const coast = this.circuit
          ? driveAi(this.circuit, this.viewOf(racer), [], "easy", 1, racer.id === "player" ? -2.2 : 2.2)
          : { ...emptyInput(), brake: 0.2 };
        coast.throttle = Math.min(coast.throttle, 0.4);
        coast.brake = racer.vehicle.speedKmh > 36 ? 0.25 : coast.brake;
        racer.vehicle.step(this.world, coast, dt);
        continue;
      }
      const input = this.inputFor(racer);
      racer.vehicle.step(this.world, input, dt);
    }
    this.separateCars();
    this.raceTime += dt;
    this.recordReplay(dt);
    for (const racer of this.racers) this.updateRacer(racer, dt);
    this.playerInput.shiftUp = false;
    this.playerInput.shiftDown = false;
    this.playerInput.requestReverse = false;
    this.playerInput.requestNeutral = false;
    this.playerInput.gearboxMode = null;

    const player = this.racers[0]!;
    if (this.mode !== "free-roam" && player.finished) this.phase = "finished";
  }

  run(seconds: number): void {
    const steps = Math.round(seconds / SIM_DT);
    for (let i = 0; i < steps; i++) this.step(SIM_DT);
  }

  runUntilFinished(maxSeconds: number): boolean {
    const steps = Math.round(maxSeconds / SIM_DT);
    for (let i = 0; i < steps; i++) {
      this.step(SIM_DT);
      if (this.racers.every((racer) => racer.finished || this.mode === "free-roam")) return true;
      if (this.mode !== "free-roam" && this.racers[0]!.finished && this.racers.every((racer) => racer.finished)) return true;
    }
    return this.racers.every((racer) => racer.finished);
  }

  allFinished(): boolean {
    return this.mode !== "free-roam" && this.racers.every((racer) => racer.finished);
  }

  snapshot(): RaceSnapshot {
    const racers = this.racers.map((racer) => this.stateOf(racer));
    const player = racers[0]!;
    const telemetry = this.racers[0]!.vehicle.telemetry();
    const road = nearestRoad(this.world, telemetry.position.x, telemetry.position.z, 36);
    return {
      mode: this.mode,
      phase: this.phase,
      circuitId: this.circuitId,
      circuitName: this.circuit?.name ?? "Free roam, downtown Toronto",
      laps: this.laps,
      difficulty: this.difficulty,
      countdown: this.countdown,
      raceTime: this.raceTime,
      player,
      racers,
      standings: rankStandings(
        this.racers.map((racer) => ({
          id: racer.id,
          name: racer.name,
          finished: racer.finished,
          finishTime: racer.finishTime,
          progress: racer.progress,
          penalty: racer.penalty,
        })),
      ),
      ghost: this.ghostPose(),
      bestLap: this.bestLap,
      street: road?.road.name || "Downtown Toronto",
      warning: this.warning,
      weather: this.weather,
      timeOfDay: this.timeOfDay,
      wetness: this.track.wetness,
      snowCover: this.track.snowCover,
      features: { ...this.features },
      replayFrames: this.replay.length,
    };
  }

  telemetry() {
    return this.racers[0]!.vehicle.telemetry();
  }

  racerTelemetry(id: string) {
    return this.racers.find((racer) => racer.id === id)?.vehicle.telemetry() ?? this.telemetry();
  }

  allTelemetry() {
    return this.racers.map((racer) => ({ id: racer.id, carId: racer.vehicle.def.id, telemetry: racer.vehicle.telemetry() }));
  }

  recordedBest(): BestLap | null {
    return this.bestLap;
  }

  private applyDraft(): void {
    for (const racer of this.racers) {
      if (!this.features.drafting) {
        racer.vehicle.setDraft(0);
        continue;
      }
      const yaw = yawFromQuat(racer.vehicle.orientation);
      let best = 0;
      for (const other of this.racers) {
        if (other === racer) continue;
        best = Math.max(
          best,
          draftStrength(
            racer.vehicle.position.x,
            racer.vehicle.position.z,
            yaw,
            other.vehicle.position.x,
            other.vehicle.position.z,
          ),
        );
      }
      racer.vehicle.setDraft(best);
    }
  }

  private recordReplay(dt: number): void {
    if (this.phase !== "racing" && this.phase !== "finished") return;
    this.replayClock += dt;
    if (this.replay.length > 0 && this.replayClock < REPLAY_DT) return;
    this.replayClock = 0;
    this.replay.push({
      t: this.raceTime,
      cars: this.racers.map((racer) => ({
        id: racer.id,
        x: racer.vehicle.position.x,
        y: racer.vehicle.position.y,
        z: racer.vehicle.position.z,
        yaw: yawFromQuat(racer.vehicle.orientation),
        speedKmh: racer.vehicle.speedKmh,
      })),
    });
    if (this.replay.length > 2400) this.replay.shift();
  }

  private holdGrid(): void {
    this.racers.forEach((racer, index) => {
      if (this.mode === "free-roam" || !this.circuit) return;
      const slot = gridSlot(this.points, index);
      racer.vehicle.reset({ x: slot.x, y: 0.55, z: slot.z, yaw: slot.yaw });
    });
  }

  private viewOf(racer: Racer) {
    const yaw = yawFromQuat(racer.vehicle.orientation);
    return {
      x: racer.vehicle.position.x,
      z: racer.vehicle.position.z,
      yaw,
      speedKmh: racer.vehicle.speedKmh,
      hint: racer.hint,
    };
  }

  private inputFor(racer: Racer): DriveInput {
    if (racer.reverseTimer > 0) {
      const input = emptyInput();
      input.requestReverse = racer.vehicle.gear >= 0;
      input.throttle = racer.vehicle.gear < 0 ? 0.55 : 0;
      input.brake = racer.vehicle.gear >= 0 && racer.vehicle.speedKmh > 4 ? 0.8 : 0;
      input.steer = 0.15;
      return input;
    }
    if (racer.isPlayer && this.playerDriver === "human") return copyInput(this.playerInput);
    if (!this.circuit) return copyInput(this.playerInput);
    const others = this.racers.filter((other) => other !== racer && !other.finished).map((other) => this.viewOf(other));
    const skill = racer.isPlayer ? "hard" : this.difficulty;
    const slot = this.racers.indexOf(racer);
    const laneBias = slot % 2 === 0 ? -1.15 : 1.15;
    const grip = this.features.weather ? aiSpeedScale(this.track) : 1;
    return driveAi(this.circuit, this.viewOf(racer), others, skill, racer.rng.next(), laneBias, grip);
  }

  private separateCars(): void {
    for (let i = 0; i < this.racers.length; i++) {
      for (let j = i + 1; j < this.racers.length; j++) {
        if (this.racers[i]!.finished || this.racers[j]!.finished) continue;
        const a = this.racers[i]!.vehicle;
        const b = this.racers[j]!.vehicle;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= 5.2 || dist < 1e-4) continue;
        const yaw = yawFromQuat(a.orientation);
        const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        const lateral = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const overlapForward = 4.7 - Math.abs(forward);
        const overlapLateral = 2.15 - Math.abs(lateral);
        if (overlapForward <= 0 || overlapLateral <= 0) continue;
        let nx = dx / dist;
        let nz = dz / dist;
        let push = Math.min(overlapForward, overlapLateral) * 0.5;
        if (overlapLateral < overlapForward) {
          nx = Math.cos(yaw) * Math.sign(lateral || 1);
          nz = -Math.sin(yaw) * Math.sign(lateral || 1);
          push = overlapLateral * 0.5;
        } else {
          nx = Math.sin(yaw) * Math.sign(forward || 1);
          nz = Math.cos(yaw) * Math.sign(forward || 1);
          push = overlapForward * 0.5;
        }
        a.position.x -= nx * push;
        a.position.z -= nz * push;
        b.position.x += nx * push;
        b.position.z += nz * push;
        const closing = (b.velocity.x - a.velocity.x) * nx + (b.velocity.z - a.velocity.z) * nz;
        if (closing < 0) {
          a.applyImpact(-closing);
          b.applyImpact(-closing);
          a.velocity.x += nx * closing * 0.45;
          a.velocity.z += nz * closing * 0.45;
          b.velocity.x -= nx * closing * 0.45;
          b.velocity.z -= nz * closing * 0.45;
        }
      }
    }
  }

  private updateRacer(racer: Racer, dt: number): void {
    if (this.mode === "free-roam" || !this.circuit) {
      racer.progress = 0;
      return;
    }
    const x = racer.vehicle.position.x;
    const z = racer.vehicle.position.z;
    const yaw = yawFromQuat(racer.vehicle.orientation);
    const sample = sampleTrack(this.points, x, z, racer.hint);
    racer.hint = nearestForward(this.points, x, z, racer.hint);
    const lapBase = racer.lapsDone * this.circuit.length;
    let along = sample.distance;
    if (racer.lapsDone === 0 && racer.checkpointsHit === 0 && along > this.circuit.length * 0.5) {
      along -= this.circuit.length;
    }
    racer.progress = lapBase + along;

    const headingError = Math.abs(wrapAngle(yaw - sample.heading));
    if (headingError > 2.15 && racer.vehicle.speedKmh > 12) racer.wrongWayTimer += dt;
    else racer.wrongWayTimer = Math.max(0, racer.wrongWayTimer - dt * 2);
    racer.wrongWay = racer.wrongWayTimer > 0.55;

    const limit = this.circuit.width * 0.5 + 1.6;
    if (Math.abs(sample.lateral) > limit) racer.offLineTimer += dt;
    else {
      racer.offLineTimer = 0;
      racer.cutArmed = true;
    }
    if (racer.cutArmed && racer.offLineTimer > 0.45) {
      racer.penalty += CUT_PENALTY;
      racer.lapInvalid = true;
      racer.cutArmed = false;
      if (racer.isPlayer) this.warning = "Track limits. Lap invalidated, 2 s penalty.";
    }

    this.hitCheckpoints(racer, x, z);
    this.recordGhost(racer, dt, yaw);

    const racingAi = !racer.isPlayer || this.playerDriver === "ai";
    const moved = Math.hypot(x - racer.anchorX, z - racer.anchorZ);
    const queued = this.racers.some((other) => {
      if (other === racer || other.finished) return false;
      const dx = other.vehicle.position.x - x;
      const dz = other.vehicle.position.z - z;
      const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      const lateral = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      return forward > 0.5 && forward < 9 && Math.abs(lateral) < 2.8;
    });
    if (racingAi && !racer.finished && this.raceTime > 3.5 && moved < 4 && !queued) racer.stuckTimer += dt;
    else {
      racer.stuckTimer = 0;
      racer.anchorX = x;
      racer.anchorZ = z;
      if (racer.vehicle.speedKmh > 12) racer.reverseTimer = 0;
    }
    if (racer.reverseTimer > 0) racer.reverseTimer -= dt;
    if (racingAi && racer.stuckTimer > 2.2 && racer.reverseTimer <= 0 && racer.stuckTimer < 4.2) racer.reverseTimer = 1;
    const stuckLimit = this.features.weather && this.track.snowCover > 0.4 ? 3.2 : 4.4;
    if (racingAi && racer.stuckTimer > stuckLimit) {
      this.placeRacerOnTrack(racer, false);
      racer.stuckTimer = 0;
    }

    if (racer.isPlayer) {
      if (racer.wrongWay) this.warning = "Wrong way";
      else if (this.warning === "Wrong way") this.warning = "";
    }
  }

  private hitCheckpoints(racer: Racer, x: number, z: number): void {
    if (!this.circuit || racer.finished || racer.wrongWay) return;
    const checkpoints = this.circuit.checkpoints;
    const total = checkpoints.length;
    for (let index = 0; index < total; index++) {
      const checkpoint = checkpoints[index]!;
      if (Math.hypot(checkpoint.x - x, checkpoint.z - z) > CHECKPOINT_RADIUS) continue;
      if (index === racer.nextCheckpoint) {
        this.passCheckpoint(racer, index);
        return;
      }
      if (racer.nextCheckpoint === 0 && index === 0 && racer.checkpointsHit >= total - 1) {
        this.passCheckpoint(racer, 0);
        return;
      }
      const ahead = (index - racer.nextCheckpoint + total) % total;
      if (ahead >= 2 && ahead <= 4) {
        racer.skipped = true;
        racer.lapInvalid = true;
        if (racer.isPlayer) this.warning = "Missed checkpoint. Lap invalidated.";
      }
    }
  }

  private passCheckpoint(racer: Racer, index: number): void {
    if (!this.circuit) return;
    const total = this.circuit.checkpoints.length;
    racer.checkpointsHit += 1;
    racer.lastCheckpoint = index;
    const sector = sectorForCheckpoint(index === 0 ? total : index, total);
    if (sector !== racer.sector && index !== 0) {
      racer.sectorTimes[racer.sector] = this.raceTime - racer.sectorMark;
      racer.sectorMark = this.raceTime;
      racer.sector = sector;
    }
    if (index === 0) {
      this.completeLap(racer);
      racer.nextCheckpoint = 1;
      return;
    }
    racer.nextCheckpoint = index + 1 >= total ? 0 : index + 1;
  }

  private completeLap(racer: Racer): void {
    const lapTime = this.raceTime - racer.lapStart;
    racer.lastLap = lapTime;
    racer.sectorTimes[2] = this.raceTime - racer.sectorMark;
    racer.lapsDone += 1;
    racer.lapStart = this.raceTime;
    racer.sector = 0;
    racer.sectorMark = this.raceTime;
    racer.sectorTimes = [null, null, null];
    if (!racer.lapInvalid && lapTime > 8) {
      if (racer.bestLap === null || lapTime < racer.bestLap) racer.bestLap = lapTime;
      if (racer.isPlayer) this.storeBestLap(lapTime, racer.lapGhost);
    }
    racer.lapInvalid = false;
    racer.skipped = false;
    racer.lapGhost = [];
    racer.ghostClock = 0;
    if (racer.lapsDone >= this.laps) {
      racer.finished = true;
      racer.finishTime = this.raceTime;
    }
  }

  private storeBestLap(time: number, ghost: GhostSample[]): void {
    if (this.bestLap && time >= this.bestLap.time) return;
    this.bestLap = { time, carId: this.racers[0]!.vehicle.def.id, ghost: ghost.slice() };
    this.ghostLap = ghost.slice();
    if (this.save) this.save.bestLaps[bestLapKey(this.circuitId, this.bestLap.carId)] = this.bestLap;
  }

  private recordGhost(racer: Racer, dt: number, yaw: number): void {
    if (!racer.isPlayer || this.mode === "free-roam") return;
    racer.ghostClock += dt;
    if (racer.ghostClock < 0.05) return;
    racer.ghostClock = 0;
    racer.lapGhost.push({
      t: this.raceTime - racer.lapStart,
      x: racer.vehicle.position.x,
      z: racer.vehicle.position.z,
      yaw,
    });
  }

  private ghostPose(): GhostSample | null {
    if (this.mode !== "time-trial" || this.ghostLap.length === 0 || this.phase === "countdown") return null;
    const player = this.racers[0]!;
    const t = Math.max(0, this.raceTime - player.lapStart);
    let previous = this.ghostLap[0]!;
    for (const sample of this.ghostLap) {
      if (sample.t >= t) {
        const span = sample.t - previous.t || 1;
        const u = Math.max(0, Math.min(1, (t - previous.t) / span));
        return {
          t,
          x: previous.x + (sample.x - previous.x) * u,
          z: previous.z + (sample.z - previous.z) * u,
          yaw: previous.yaw + wrapAngle(sample.yaw - previous.yaw) * u,
        };
      }
      previous = sample;
    }
    return previous;
  }

  private placeRacerOnTrack(racer: Racer, applyPenalty: boolean): void {
    if (this.mode === "free-roam" || !this.circuit) {
      racer.vehicle.relocate(this.world.spawn);
      racer.resets += 1;
      return;
    }
    const next = this.circuit.checkpoints[racer.nextCheckpoint] ?? this.circuit.checkpoints[0]!;
    const last = this.circuit.checkpoints[racer.lastCheckpoint] ?? this.circuit.checkpoints[0]!;
    let pose = { x: last.x, z: last.z, yaw: last.heading };
    if (!racer.isPlayer || this.playerDriver === "ai") {
      for (let back = 14; back <= 62; back += 8) {
        const candidate = poseBefore(this.points, next.index, back);
        const blocked = this.racers.some((other) => other !== racer && Math.hypot(other.vehicle.position.x - candidate.x, other.vehicle.position.z - candidate.z) < 7);
        pose = candidate;
        if (!blocked) break;
      }
    }
    racer.vehicle.relocate({ x: pose.x, y: 0.55, z: pose.z, yaw: pose.yaw });
    racer.hint = next.index;
    racer.anchorX = pose.x;
    racer.anchorZ = pose.z;
    racer.wrongWay = false;
    racer.wrongWayTimer = 0;
    racer.reverseTimer = 0;
    racer.stuckTimer = 0;
    racer.resets += 1;
    if (applyPenalty) {
      racer.penalty += RESET_PENALTY;
      if (racer.isPlayer) this.warning = "Reset to track. 3 s penalty.";
    }
  }

  private stateOf(racer: Racer): RacerState {
    const telemetry = racer.vehicle.telemetry();
    return {
      id: racer.id,
      name: racer.name,
      isPlayer: racer.isPlayer,
      carId: racer.vehicle.def.id,
      x: telemetry.position.x,
      z: telemetry.position.z,
      yaw: yawFromQuat(telemetry.orientation),
      speedKmh: telemetry.speedKmh,
      rpm: telemetry.rpm,
      gear: telemetry.gear,
      lap: Math.min(this.laps, racer.lapsDone + 1),
      nextCheckpoint: racer.nextCheckpoint,
      checkpointsHit: racer.checkpointsHit,
      lapTime: racer.finished ? racer.lastLap ?? 0 : Math.max(0, this.raceTime - racer.lapStart),
      lastLap: racer.lastLap,
      bestLap: racer.bestLap,
      sector: racer.sector,
      sectorTimes: racer.sectorTimes.slice(),
      finished: racer.finished,
      finishTime: racer.finishTime,
      penalty: racer.penalty,
      lapInvalid: racer.lapInvalid,
      wrongWay: racer.wrongWay,
      progress: racer.progress,
      resets: racer.resets,
      skipped: racer.skipped,
    };
  }
}

export function circuitChoices(): Array<{ id: string; name: string }> {
  return CITY.circuits.map((circuit) => ({ id: circuit.id, name: circuit.name }));
}
