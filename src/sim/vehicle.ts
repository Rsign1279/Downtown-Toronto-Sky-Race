import {
  AIR_DENSITY,
  G,
  add3,
  addScaled3,
  clamp,
  copy3,
  cross3,
  dot3,
  interpolateCurve,
  isFiniteNumber,
  isFiniteQuat,
  isFiniteVec3,
  kmhToMs,
  length3,
  lerp,
  moveTowards,
  msToKmh,
  quatFromAxisAngle,
  quatIdentity,
  quatIntegrate,
  quatRotate,
  radToRpm,
  rpmToRad,
  saturate,
  scale3,
  set3,
  sign,
  sub3,
  vec3,
  yawFromQuat,
  type Quat,
  type Vec3,
} from "./math";
import { surfaceMu, SURFACES } from "./surfaces";
import {
  COLD_TIRE_C,
  FEATURES_OFF,
  OPTIMAL_TIRE_C,
  damageGrip,
  damagePower,
  damageSteer,
  defaultTrack,
  draftDragScale,
  fuelCapacityKg,
  fuelPower,
  impactDamage,
  tireGripFactor,
  weatherGrip,
  weatherRolling,
  type SimFeatures,
  type TrackState,
} from "./conditions";
import {
  collideObbWalls,
  groundHeight,
  raycastGround,
  surfaceAt,
  sweepObbWalls,
  type Obb,
  type World,
} from "./world";
import {
  emptyInput,
  type AssistSettings,
  type CarDefinition,
  type DriveInput,
  type GearboxMode,
  type SurfaceId,
  type VehicleTelemetry,
  type WheelTelemetry,
} from "./types";

const WHEEL_COUNT = 4;
const SLIP_RATIO_PEAK = 0.12;
const SLIP_ANGLE_PEAK = 0.14;
const PACEJKA_B = 1.8;
const PACEJKA_C = 1.5;
const PACEJKA_E = 0.1;

interface WheelSim {
  localHub: Vec3;
  driven: boolean;
  steered: boolean;
  omega: number;
  compression: number;
  prevCompression: number;
  load: number;
  contact: boolean;
  slipRatio: number;
  slipAngle: number;
  fx: number;
  fy: number;
  steer: number;
  surface: SurfaceId;
  locked: boolean;
  absScale: number;
  worldPos: Vec3;
  contactPoint: Vec3;
}

export class Vehicle {
  readonly def: CarDefinition;
  position: Vec3;
  orientation: Quat;
  velocity: Vec3;
  angularVelocity: Vec3;
  rpm: number;
  gear: number;
  gearboxMode: GearboxMode;
  steerAngle: number;
  throttle: number;
  brake: number;
  clutch: number;
  shiftTimer: number;
  shiftCooldown: number;
  pendingGear: number | null;
  assists: AssistSettings;
  absActive: boolean;
  tcActive: boolean;
  escActive: boolean;
  colliding: boolean;
  wheels: WheelSim[];
  lastInput: DriveInput;
  invMass: number;
  inertia: Vec3;
  invInertia: Vec3;
  halfExtents: Vec3;
  features: SimFeatures;
  track: TrackState;
  tireTempC: number;
  tireWear: number;
  fuelKg: number;
  fuelCapacity: number;
  damage: number;
  draft: number;
  massKg: number;
  lastImpact: number;
  headlightsOn: boolean;

  constructor(def: CarDefinition, spawn: { x: number; y: number; z: number; yaw: number }) {
    this.def = def;
    this.position = vec3();
    this.orientation = quatIdentity();
    this.velocity = vec3();
    this.angularVelocity = vec3();
    this.rpm = def.idleRpm;
    this.gear = 1;
    this.gearboxMode = "automatic";
    this.steerAngle = 0;
    this.throttle = 0;
    this.brake = 0;
    this.clutch = 1;
    this.shiftTimer = 0;
    this.shiftCooldown = 0;
    this.pendingGear = null;
    this.assists = { abs: true, tractionControl: true, stabilityControl: true };
    this.absActive = false;
    this.tcActive = false;
    this.escActive = false;
    this.colliding = false;
    this.lastInput = emptyInput();
    this.invMass = 1 / def.mass;
    const hx = def.width * 0.5;
    const hz = def.length * 0.5;
    this.inertia = vec3(
      (def.mass / 12) * (def.height * def.height + def.length * def.length) * 0.9,
      (def.mass / 12) * (def.width * def.width + def.length * def.length) * 0.82,
      (def.mass / 12) * (def.width * def.width + def.height * def.height) * 0.95,
    );
    this.invInertia = vec3(1 / this.inertia.x, 1 / this.inertia.y, 1 / this.inertia.z);
    this.halfExtents = vec3(hx * 0.9, Math.max(0.22, def.cgHeight - def.rideHeight - 0.06), hz * 0.92);
    this.wheels = this.buildWheels();
    this.features = { ...FEATURES_OFF };
    this.track = defaultTrack("dry");
    this.fuelCapacity = fuelCapacityKg(def.mass);
    this.tireTempC = OPTIMAL_TIRE_C;
    this.tireWear = 0;
    this.fuelKg = this.fuelCapacity;
    this.damage = 0;
    this.draft = 0;
    this.massKg = def.mass;
    this.lastImpact = 0;
    this.headlightsOn = false;
    this.reset(spawn);
  }

  setFeatures(partial: Partial<SimFeatures>): void {
    this.features = { ...this.features, ...partial };
    if (!this.features.tires) {
      this.tireTempC = OPTIMAL_TIRE_C;
      this.tireWear = 0;
    } else if (this.tireTempC === OPTIMAL_TIRE_C && this.tireWear === 0) {
      this.tireTempC = COLD_TIRE_C;
    }
    if (!this.features.fuel) this.fuelKg = this.fuelCapacity;
    if (!this.features.damage) this.damage = 0;
    if (!this.features.drafting) this.draft = 0;
    this.refreshMass();
  }

  setTrack(track: TrackState): void {
    this.track = { ...track };
  }

  setDraft(draft: number): void {
    this.draft = this.features.drafting ? Math.min(1, Math.max(0, draft)) : 0;
  }

  applyImpact(closingSpeed: number): void {
    this.lastImpact = Math.max(this.lastImpact, closingSpeed);
    if (!this.features.damage) return;
    this.damage = Math.min(1, this.damage + impactDamage(closingSpeed));
  }

  gripFactor(): number {
    let grip = 1;
    if (this.features.weather) grip *= weatherGrip(this.track);
    if (this.features.tires) grip *= tireGripFactor(this.tireTempC, this.tireWear);
    if (this.features.damage) grip *= damageGrip(this.damage);
    return grip;
  }

  private powerFactor(): number {
    let power = 1;
    if (this.features.fuel) power *= fuelPower(this.fuelKg);
    if (this.features.damage) power *= damagePower(this.damage);
    return power;
  }

  private refreshMass(): void {
    const fuel = this.features.fuel ? this.fuelKg : 0;
    this.massKg = this.def.mass + fuel;
    this.invMass = 1 / this.massKg;
    const d = this.def;
    this.inertia = {
      x: (this.massKg / 12) * (d.height * d.height + d.length * d.length) * 0.9,
      y: (this.massKg / 12) * (d.width * d.width + d.length * d.length) * 0.82,
      z: (this.massKg / 12) * (d.width * d.width + d.height * d.height) * 0.95,
    };
    this.invInertia = { x: 1 / this.inertia.x, y: 1 / this.inertia.y, z: 1 / this.inertia.z };
  }

  private updateRealism(dt: number): void {
    if (this.features.tires) {
      let slip = 0;
      let load = 0;
      for (const wheel of this.wheels) {
        if (!wheel.contact) continue;
        slip += Math.hypot(wheel.slipRatio, Math.tan(wheel.slipAngle));
        load += wheel.load;
      }
      const work = slip * Math.min(1.4, load / Math.max(1, this.def.mass * 9.81)) * Math.min(1.6, this.speedMs / 18);
      const rollingHeat = Math.min(1, this.speedMs / 30) * 0.28;
      this.tireTempC += ((work * 18 + rollingHeat * 11) - (this.tireTempC - 26) * 0.042) * dt;
      this.tireTempC = Math.min(140, Math.max(8, this.tireTempC));
      this.tireWear = Math.min(1, this.tireWear + work * 0.00028 * dt * 60);
    }
    if (this.features.fuel && this.fuelKg > 0) {
      const burn = (0.00055 + this.throttle * 0.0034) * (0.45 + this.rpm / Math.max(1, this.def.redlineRpm)) * dt * 18;
      this.fuelKg = Math.max(0, this.fuelKg - burn);
      this.refreshMass();
    }
    this.lastImpact *= Math.max(0, 1 - dt * 4);
  }

  private buildWheels(): WheelSim[] {
    const d = this.def;
    const frontZ = d.cgToFront;
    const rearZ = d.cgToFront - d.wheelbase;
    const hubY = d.wheelRadius - d.cgHeight;
    const mk = (x: number, z: number, driven: boolean, steered: boolean): WheelSim => ({
      localHub: vec3(x, hubY, z),
      driven,
      steered,
      omega: 0,
      compression: 0,
      prevCompression: 0,
      load: 0,
      contact: false,
      slipRatio: 0,
      slipAngle: 0,
      fx: 0,
      fy: 0,
      steer: 0,
      surface: "asphalt",
      locked: false,
      absScale: 1,
      worldPos: vec3(),
      contactPoint: vec3(),
    });
    const frontDriven = d.layout !== "rwd";
    const rearDriven = d.layout !== "fwd";
    return [
      mk(-d.trackFront * 0.5, frontZ, frontDriven, true),
      mk(d.trackFront * 0.5, frontZ, frontDriven, true),
      mk(-d.trackRear * 0.5, rearZ, rearDriven, false),
      mk(d.trackRear * 0.5, rearZ, rearDriven, false),
    ];
  }

  relocate(spawn: { x: number; y: number; z: number; yaw: number }): void {
    const tireTempC = this.tireTempC;
    const tireWear = this.tireWear;
    const fuelKg = this.fuelKg;
    const damage = this.damage;
    const track = { ...this.track };
    this.reset(spawn);
    this.tireTempC = tireTempC;
    this.tireWear = tireWear;
    this.fuelKg = fuelKg;
    this.damage = damage;
    this.track = track;
    this.refreshMass();
  }

  reset(spawn: { x: number; y: number; z: number; yaw: number }): void {
    const frontShare = (this.def.wheelbase - this.def.cgToFront) / this.def.wheelbase;
    const rearShare = this.def.cgToFront / this.def.wheelbase;
    const sagF = ((this.def.mass * G * frontShare) / 2) / this.def.springFront;
    const sagR = ((this.def.mass * G * rearShare) / 2) / this.def.springRear;
    const restY = this.def.cgHeight - (sagF + sagR) * 0.5;
    set3(this.position, spawn.x, restY, spawn.z);
    quatFromAxisAngle(this.orientation, vec3(0, 1, 0), spawn.yaw);
    set3(this.velocity, 0, 0, 0);
    set3(this.angularVelocity, 0, 0, 0);
    this.rpm = this.def.idleRpm;
    this.gear = 1;
    this.steerAngle = 0;
    this.throttle = 0;
    this.brake = 0;
    this.clutch = 1;
    this.shiftTimer = 0;
    this.shiftCooldown = 0;
    this.pendingGear = null;
    this.absActive = false;
    this.tcActive = false;
    this.escActive = false;
    this.colliding = false;
    this.tireTempC = this.features.tires ? COLD_TIRE_C : OPTIMAL_TIRE_C;
    this.tireWear = 0;
    this.fuelKg = this.fuelCapacity;
    this.damage = 0;
    this.draft = 0;
    this.lastImpact = 0;
    this.refreshMass();
    for (const w of this.wheels) {
      w.omega = 0;
      const sag = w.steered ? sagF : sagR;
      w.compression = sag;
      w.prevCompression = sag;
      w.load = (this.def.mass * G) / 4;
      w.contact = true;
      w.slipRatio = 0;
      w.slipAngle = 0;
      w.fx = 0;
      w.fy = 0;
      w.steer = 0;
      w.locked = false;
      w.absScale = 1;
    }
  }

  setAssists(partial: Partial<AssistSettings>): void {
    this.assists = { ...this.assists, ...partial };
  }

  get speedMs(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get speedKmh(): number {
    return msToKmh(this.speedMs);
  }

  bodyAxes(): { right: Vec3; up: Vec3; forward: Vec3 } {
    return {
      right: quatRotate(vec3(), this.orientation, vec3(1, 0, 0)),
      up: quatRotate(vec3(), this.orientation, vec3(0, 1, 0)),
      forward: quatRotate(vec3(), this.orientation, vec3(0, 0, 1)),
    };
  }

  obb(): Obb {
    const axes = this.bodyAxes();
    return {
      center: copy3(vec3(), this.position),
      axisX: axes.right,
      axisY: axes.up,
      axisZ: axes.forward,
      half: copy3(vec3(), this.halfExtents),
    };
  }

  finite(): boolean {
    if (!isFiniteVec3(this.position) || !isFiniteVec3(this.velocity) || !isFiniteVec3(this.angularVelocity)) {
      return false;
    }
    if (!isFiniteQuat(this.orientation) || !isFiniteNumber(this.rpm) || !isFiniteNumber(this.steerAngle)) {
      return false;
    }
    for (const w of this.wheels) {
      if (
        !isFiniteNumber(w.omega) ||
        !isFiniteNumber(w.load) ||
        !isFiniteNumber(w.fx) ||
        !isFiniteNumber(w.fy) ||
        !isFiniteNumber(w.compression)
      ) {
        return false;
      }
    }
    return true;
  }

  telemetry(): VehicleTelemetry {
    const axes = this.bodyAxes();
    const localVel = vec3(
      dot3(this.velocity, axes.right),
      dot3(this.velocity, axes.up),
      dot3(this.velocity, axes.forward),
    );
    const yawRate = dot3(this.angularVelocity, axes.up);
    const speed = this.speedMs;
    const latG = speed > 0.5 ? (localVel.z * yawRate) / G : 0;
    const longG = this.longitudinalAccel / G;
    const wheels: WheelTelemetry[] = this.wheels.map((w) => ({
      contact: w.contact,
      load: w.load,
      compression: w.compression,
      omega: w.omega,
      slipRatio: w.slipRatio,
      slipAngle: w.slipAngle,
      fx: w.fx,
      fy: w.fy,
      steer: w.steer,
      surface: w.surface,
      locked: w.locked,
      worldPos: copy3(vec3(), w.worldPos),
    }));
    const surfaces = this.wheels.filter((w) => w.contact).map((w) => w.surface);
    const surface = surfaces[0] ?? "asphalt";
    const upY = axes.up.y;
    return {
      carId: this.def.id,
      position: copy3(vec3(), this.position),
      orientation: { ...this.orientation },
      velocity: copy3(vec3(), this.velocity),
      angularVelocity: copy3(vec3(), this.angularVelocity),
      speedMs: speed,
      speedKmh: this.speedKmh,
      rpm: this.rpm,
      gear: this.gear,
      gearboxMode: this.gearboxMode,
      throttle: this.throttle,
      brake: this.brake,
      steer: this.lastInput.steer,
      steerAngle: this.steerAngle,
      yawRate,
      lateralG: latG,
      longitudinalG: longG,
      surface,
      assists: { ...this.assists },
      absActive: this.absActive,
      tcActive: this.tcActive,
      escActive: this.escActive,
      wheels,
      airborne: this.wheels.every((w) => !w.contact),
      flipped: upY < 0.15,
      colliding: this.colliding,
      finite: this.finite(),
      tireTempC: this.tireTempC,
      tireWear: this.tireWear,
      fuelKg: this.fuelKg,
      fuelCapacityKg: this.fuelCapacity,
      massKg: this.massKg,
      damage: this.damage,
      draft: this.draft,
      wetness: this.track.wetness,
      snowCover: this.track.snowCover,
      gripFactor: this.gripFactor(),
      headlights: this.headlightsOn,
      brakeLights: this.brake > 0.08,
    };
  }

  longitudinalAccel = 0;
  lastDriveTorque = 0;
  private prevForwardSpeed = 0;

  step(world: World, input: DriveInput, dt: number): void {
    this.lastInput = { ...input };
    this.updateRealism(dt);
    if (input.gearboxMode) this.gearboxMode = input.gearboxMode;
    this.applyGearRequests(input);
    this.updateSteering(input, dt);
    this.updateGearbox(input, dt);

    const force = vec3(0, -this.massKg * G, 0);
    const torque = vec3();
    this.suspensionAndTires(world, input, dt, force, torque);
    this.applyAero(force, torque);
    this.integrate(force, torque, dt);
    this.resolveGroundAndChassis(world);
    this.resolveWalls(world, dt);
    this.recoverIfStranded(dt);
    this.holdStillIfParked();
    this.sanitize();

    const axes = this.bodyAxes();
    const fwdSpeed = dot3(this.velocity, axes.forward);
    this.longitudinalAccel = (fwdSpeed - this.prevForwardSpeed) / Math.max(dt, 1e-6);
    this.prevForwardSpeed = fwdSpeed;
  }

  private applyGearRequests(input: DriveInput): void {
    if (input.requestNeutral) {
      this.gear = 0;
      this.pendingGear = null;
      this.shiftTimer = 0;
    }
    if (input.requestReverse && this.speedMs < 1.2) {
      this.gear = -1;
      this.pendingGear = null;
      this.shiftTimer = 0;
    }
    if (this.gearboxMode === "manual") {
      if (input.shiftUp) this.beginShift(this.gear < 0 ? 1 : Math.min(this.def.gearRatios.length, this.gear + 1));
      if (input.shiftDown) this.beginShift(this.gear <= 1 ? -1 : this.gear - 1);
    }
  }

  private beginShift(next: number): void {
    if (this.shiftTimer > 0) return;
    if (next === this.gear) return;
    this.pendingGear = next;
    this.shiftTimer = this.def.shiftTime;
  }

  private updateSteering(input: DriveInput, dt: number): void {
    const speed = this.speedKmh;
    const steerScale = this.features.damage ? damageSteer(this.damage) : 1;
    const maxSteer = ((this.def.maxSteerDeg * Math.PI) / 180 / (1 + this.def.steerSpeedFalloff * speed)) * steerScale;
    const target = clamp(input.steer, -1, 1) * maxSteer;
    const rate = lerp(3.8, 1.6, saturate(speed / 180));
    this.steerAngle = moveTowards(this.steerAngle, target, rate * dt);
    this.wheels[0]!.steer = this.steerAngle;
    this.wheels[1]!.steer = this.steerAngle;
  }

  private updateGearbox(input: DriveInput, dt: number): void {
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0 && this.pendingGear !== null) {
        this.gear = this.pendingGear;
        this.pendingGear = null;
        this.shiftTimer = 0;
        this.shiftCooldown = 0.45;
      }
    }

    const drivenOmega = this.drivenWheelOmega();
    const ratio = this.currentRatio();
    const gearedRpm = Math.abs(drivenOmega * ratio * this.def.finalDrive) * (30 / Math.PI);
    const clutchPedal = saturate(input.clutch);
    const shifting = this.shiftTimer > 0;
    const throttleNow = saturate(input.throttle);
    const launchRpm = Math.min(this.def.redlineRpm - 600, this.def.idleRpm + 2200 + throttleNow * 900);
    const launching =
      this.gearboxMode === "automatic" &&
      this.gear === 1 &&
      throttleNow > 0.12 &&
      this.speedMs < 22 &&
      gearedRpm < launchRpm - 120;
    if (shifting || this.gear === 0) this.clutch = 0;
    else if (clutchPedal > 0.05) this.clutch = 1 - clutchPedal;
    else if (launching) this.clutch = 0.82;
    else this.clutch = 1;

    const throttle = saturate(input.throttle);
    this.throttle = throttle;
    this.brake = saturate(input.brake);

    let engineTorque = this.engineTorque(this.rpm, throttle) * this.powerFactor();
    if (this.rpm >= this.def.limiterRpm) engineTorque = 0;
    if (throttle < 0.08) {
      const coast = 1 - throttle / 0.08;
      engineTorque -= this.def.engineBrake * (this.rpm / this.def.redlineRpm) * coast;
    }

    if (launching) {
      this.rpm = lerp(this.rpm, launchRpm, 0.22);
    } else if (this.clutch > 0.9 && this.gear !== 0 && gearedRpm >= this.def.idleRpm) {
      this.rpm = clamp(gearedRpm, this.def.idleRpm, this.def.limiterRpm);
    } else {
      const idleAssist = this.rpm < this.def.idleRpm + 80 ? 28 : 0;
      const omega = rpmToRad(this.rpm);
      const clutchLoad = this.clutch * Math.max(0, this.rpm - gearedRpm) * 0.045;
      const nextOmega = omega + ((engineTorque + idleAssist - clutchLoad) / this.def.engineInertia) * dt;
      this.rpm = clamp(radToRpm(nextOmega), this.def.idleRpm, this.def.limiterRpm);
      if (this.gear !== 0 && this.clutch > 0.2) {
        this.rpm = lerp(this.rpm, clamp(Math.max(this.def.idleRpm, gearedRpm), this.def.idleRpm, this.def.limiterRpm), 0.18);
      }
    }

    if (this.gearboxMode === "automatic" && this.shiftTimer <= 0 && this.shiftCooldown <= 0) {
      if (this.gear >= 1) {
        if (
          this.rpm > this.def.autoUpRpm &&
          this.gear < this.def.gearRatios.length &&
          throttle > 0.15 &&
          this.clutch > 0.95 &&
          this.speedMs > 8
        ) {
          this.beginShift(this.gear + 1);
        } else if (this.rpm < this.def.autoDownRpm && this.gear > 1 && throttle < 0.95) {
          this.beginShift(this.gear - 1);
        } else if (throttle > 0.92 && this.rpm < this.def.autoDownRpm + 700 && this.gear > 1 && this.speedMs > 4) {
          this.beginShift(this.gear - 1);
        }
      } else if (this.gear === 0 && throttle > 0.2 && this.speedMs < 1) {
        this.gear = 1;
      } else if (this.gear === -1 && throttle > 0.4 && this.speedMs < 1 && input.brake < 0.1) {
        this.gear = 1;
      }
    }
  }

  private currentRatio(): number {
    if (this.gear === 0) return 0;
    if (this.gear < 0) return -this.def.reverseRatio;
    return this.def.gearRatios[this.gear - 1] ?? this.def.gearRatios[0]!;
  }

  private engineTorque(rpm: number, throttle: number): number {
    const xs = this.def.torqueCurve.map((p) => p.rpm);
    const ys = this.def.torqueCurve.map((p) => p.nm);
    return interpolateCurve(xs, ys, rpm) * throttle;
  }

  private drivenWheelOmega(): number {
    const driven = this.wheels.filter((w) => w.driven);
    if (driven.length === 0) return 0;
    let sum = 0;
    for (const w of driven) sum += w.omega;
    return sum / driven.length;
  }

  private suspensionAndTires(
    world: World,
    input: DriveInput,
    dt: number,
    force: Vec3,
    torque: Vec3,
  ): void {
    const axes = this.bodyAxes();
    const d = this.def;
    const maxRay = d.suspRest + d.suspTravel + d.wheelRadius + 0.35;
    const down = scale3(vec3(), axes.up, -1);

    for (const w of this.wheels) {
      const hub = quatRotate(vec3(), this.orientation, w.localHub);
      add3(hub, hub, this.position);
      const mount = addScaled3(vec3(), hub, axes.up, d.suspRest);
      const hit = raycastGround(world, mount, down, maxRay);
      w.prevCompression = w.compression;
      const maxReach = d.suspRest + d.suspTravel + d.wheelRadius + 0.04;
      if (!hit || hit.distance > maxReach) {
        w.contact = false;
        w.compression = 0;
        w.load = 0;
        w.fx = 0;
        w.fy = 0;
        copy3(w.worldPos, hub);
        continue;
      }
      const dist = hit.distance;
      const compression = clamp(d.suspRest + d.wheelRadius - dist, 0, d.suspTravel + 0.05);
      w.compression = compression;
      w.contact = true;
      const spring = (w.steered ? d.springFront : d.springRear) * compression;
      const damperRate = clamp((compression - w.prevCompression) / Math.max(dt, 1e-6), -1.6, 2.2);
      let damper = (w.steered ? d.damperFront : d.damperRear) * damperRate;
      if (damper < 0) damper = Math.max(damper, -spring * 0.55);
      let load = Math.max(0, spring + damper);
      if (compression > d.suspTravel) {
        load += (compression - d.suspTravel) * (w.steered ? d.springFront : d.springRear) * 2.4;
      }
      const maxLoad = d.mass * G * 0.72;
      load = Math.min(load, maxLoad);
      w.load = load;
      w.surface = surfaceAt(world, hit.point.x, hit.point.z);
      copy3(w.contactPoint, hit.point);
      copy3(w.worldPos, addScaled3(vec3(), hit.point, hit.normal, d.wheelRadius));
      addScaled3(force, force, hit.normal, load);
      const r = sub3(vec3(), w.contactPoint, this.position);
      const f = scale3(vec3(), hit.normal, load);
      add3(torque, torque, cross3(vec3(), r, f));
    }

    this.applyAntiRoll(force, torque, axes);

    const driveTorque = this.computeDriveTorque(input);
    this.lastDriveTorque = driveTorque;
    this.tcActive = false;
    this.absActive = false;
    this.escActive = false;

    let throttleScale = 1;
    if (this.assists.tractionControl) {
      let maxSlip = 0;
      for (const w of this.wheels) {
        if (w.driven && w.contact) maxSlip = Math.max(maxSlip, w.slipRatio);
      }
      if (maxSlip > 0.13 && this.speedMs > 1.2) {
        throttleScale = clamp(1 - (maxSlip - 0.13) * 6.5, 0.12, 1);
        this.tcActive = true;
      }
    }

    const escBrake = this.computeEsc(input);
    const wheelDrive = this.splitDriveTorque(driveTorque * throttleScale);

    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = this.wheels[i]!;
      this.integrateWheel(world, w, i, input, wheelDrive[i]!, escBrake[i]!, dt, force, torque, axes);
    }
  }

  private applyAntiRoll(force: Vec3, torque: Vec3, axes: { right: Vec3; up: Vec3; forward: Vec3 }): void {
    const pairs: Array<[number, number, number]> = [
      [0, 1, this.def.arbFront],
      [2, 3, this.def.arbRear],
    ];
    for (const [li, ri, arb] of pairs) {
      const left = this.wheels[li]!;
      const right = this.wheels[ri]!;
      if (!left.contact && !right.contact) continue;
      const delta = left.compression - right.compression;
      const maxLoad = this.def.mass * G * 0.72;
      let f = clamp(arb * delta, -maxLoad * 0.45, maxLoad * 0.45);
      if (f > 0) f = Math.min(f, right.contact ? right.load : 0);
      else f = -Math.min(-f, left.contact ? left.load : 0);
      left.load = clamp(left.load + f, 0, maxLoad);
      right.load = clamp(right.load - f, 0, maxLoad);
      if (left.contact) {
        addScaled3(force, force, axes.up, f);
        const r = sub3(vec3(), left.worldPos, this.position);
        add3(torque, torque, cross3(vec3(), r, scale3(vec3(), axes.up, f)));
      }
      if (right.contact) {
        addScaled3(force, force, axes.up, -f);
        const r = sub3(vec3(), right.worldPos, this.position);
        add3(torque, torque, cross3(vec3(), r, scale3(vec3(), axes.up, -f)));
      }
    }
  }

  private computeDriveTorque(input: DriveInput): number {
    if (this.gear === 0 || this.shiftTimer > 0 || this.clutch < 0.05) return 0;
    const throttle = saturate(input.throttle);
    let t = this.engineTorque(this.rpm, Math.max(throttle, 0)) * this.powerFactor();
    if (throttle < 0.08 && this.speedMs > 1.2) {
      const coast = 1 - throttle / 0.08;
      t -= this.def.engineBrake * coast * sign(this.drivenWheelOmega() || 1);
    }
    const ratio = this.currentRatio() * this.def.finalDrive * this.def.drivetrainEfficiency;
    return t * ratio * this.clutch;
  }

  private splitDriveTorque(total: number): number[] {
    const out = [0, 0, 0, 0];
    const drivenIdx = this.wheels.map((w, i) => (w.driven ? i : -1)).filter((i) => i >= 0);
    if (drivenIdx.length === 0) return out;
    const base = total / drivenIdx.length;
    for (const i of drivenIdx) out[i] = base;

    const applyLock = (a: number, b: number) => {
      const wa = this.wheels[a]!;
      const wb = this.wheels[b]!;
      const diff = wa.omega - wb.omega;
      const lock = total >= 0 ? this.def.diffPowerLock : this.def.diffCoastLock;
      const transfer = clamp(diff * lock * 18, -Math.abs(total) * 0.45, Math.abs(total) * 0.45);
      out[a]! -= transfer;
      out[b]! += transfer;
    };
    if (this.wheels[0]!.driven && this.wheels[1]!.driven) applyLock(0, 1);
    if (this.wheels[2]!.driven && this.wheels[3]!.driven) applyLock(2, 3);
    return out;
  }

  private computeEsc(input: DriveInput): number[] {
    const brakes = [0, 0, 0, 0];
    if (!this.assists.stabilityControl) return brakes;
    const speed = this.speedMs;
    if (speed < 8) return brakes;
    const axes = this.bodyAxes();
    const yawRate = dot3(this.angularVelocity, axes.up);
    const steer = this.steerAngle;
    const desired = (speed * Math.tan(steer)) / this.def.wheelbase;
    const error = yawRate - desired;
    const latVel = dot3(this.velocity, axes.right);
    if (Math.abs(error) < 0.07 && Math.abs(latVel) < 1.1) return brakes;
    this.escActive = true;
    const mag = clamp(Math.abs(error) * 1600 + Math.abs(latVel) * 140, 0, 2400);
    if (error > 0) {
      brakes[1] = mag;
      brakes[2] = mag * 0.35;
    } else {
      brakes[0] = mag;
      brakes[3] = mag * 0.35;
    }
    if (Math.abs(input.steer) < 0.05 && Math.abs(latVel) > 3) {
      brakes[0] = (brakes[0] ?? 0) + 200;
      brakes[1] = (brakes[1] ?? 0) + 200;
    }
    return brakes;
  }

  private integrateWheel(
    world: World,
    w: WheelSim,
    index: number,
    input: DriveInput,
    driveTorque: number,
    escBrake: number,
    dt: number,
    force: Vec3,
    torque: Vec3,
    axes: { right: Vec3; up: Vec3; forward: Vec3 },
  ): void {
    const d = this.def;
    const front = index < 2;
    let brakeTorque =
      this.brake * (front ? d.brakeTorqueFront : d.brakeTorqueRear) * (front ? d.brakeBias / 0.62 : (1 - d.brakeBias) / 0.38);
    if (!front) brakeTorque += saturate(input.handbrake) * d.handbrakeTorque;
    brakeTorque += escBrake;

    const steerQ = quatFromAxisAngle({ x: 0, y: 0, z: 0, w: 1 }, axes.up, w.steer);
    const wheelForward = quatRotate(vec3(), steerQ, axes.forward);
    const wheelRight = quatRotate(vec3(), steerQ, axes.right);

    if (!w.contact) {
      const net = driveTorque - brakeTorque * sign(w.omega || 1);
      w.omega += (net / d.wheelInertia) * dt;
      w.omega *= 0.998;
      w.slipRatio = 0;
      w.slipAngle = 0;
      w.fx = 0;
      w.fy = 0;
      w.locked = false;
      return;
    }

    const r = sub3(vec3(), w.contactPoint, this.position);
    const pointVel = add3(vec3(), this.velocity, cross3(vec3(), this.angularVelocity, r));
    const vLong = dot3(pointVel, wheelForward);
    const vLat = dot3(pointVel, wheelRight);

    const surf = SURFACES[w.surface];
    const muPeak = surfaceMu(w.surface, d.peakMu) * this.gripFactor();
    const loadRatio = w.load / Math.max(1, (this.massKg * G) / 4);
    const mu = Math.max(0.05, muPeak * (1 - d.loadSensitivity * (loadRatio - 1)));
    const D = mu * w.load;
    const rollingScale = this.features.weather ? weatherRolling(this.track) : 1;

    if (this.assists.abs && this.brake > 0.15 && this.speedMs > 2.5) {
      if (w.slipRatio < -0.16) {
        w.absScale = Math.max(0.18, w.absScale - 8 * dt);
        this.absActive = true;
      } else {
        w.absScale = Math.min(1, w.absScale + 4 * dt);
      }
    } else {
      w.absScale = 1;
    }
    brakeTorque *= w.absScale;

    const radius = d.wheelRadius;
    const inertia = d.wheelInertia;
    const substeps = 6;
    const subDt = dt / substeps;
    let omega = w.omega;
    let fx = 0;
    let fy = 0;
    let slipRatio = w.slipRatio;
    let slipAngle = w.slipAngle;
    let fxSum = 0;
    let fySum = 0;
    w.locked = false;
    const loadScale = clamp(w.load / 900, 0.08, 1);
    const wheelDrive = driveTorque * loadScale;

    for (let s = 0; s < substeps; s++) {
      const wheelSpeed = omega * radius;
      const denom = Math.max(Math.abs(vLong), Math.abs(wheelSpeed), 1.4);
      slipRatio = (wheelSpeed - vLong) / denom;
      slipAngle = Math.atan2(vLat, Math.max(Math.abs(vLong), 0.8));
      const sx = slipRatio / SLIP_RATIO_PEAK;
      const sy = Math.tan(slipAngle) / Math.tan(SLIP_ANGLE_PEAK);
      const slipMag = Math.hypot(sx, sy);
      fx = 0;
      fy = 0;
      if (slipMag > 1e-5 && D > 1) {
        const bs = PACEJKA_B * slipMag;
        const pace = Math.sin(PACEJKA_C * Math.atan(bs - PACEJKA_E * (bs - Math.atan(bs))));
        const mag = D * pace;
        fx = mag * (sx / slipMag);
        fy = -mag * (sy / slipMag);
      }
      const rolling = d.rollingResistance * surf.rolling * rollingScale * w.load * (vLong === 0 ? 0 : sign(vLong));
      fx -= rolling;

      const low = 1 - saturate((Math.abs(vLong) - 0.4) / 4.2);
      if (low > 0) {
        const slipVel = omega * radius - vLong;
        const kx = D / 0.55;
        const ky = D / 0.6;
        let fxLow = clamp(kx * slipVel, -D, D);
        let fyLow = clamp(-ky * vLat, -D, D);
        const magLow = Math.hypot(fxLow, fyLow);
        if (magLow > D && magLow > 1e-6) {
          fxLow *= D / magLow;
          fyLow *= D / magLow;
        }
        fx = lerp(fx, fxLow, low);
        fy = lerp(fy, fyLow, low);
      }

      let brake = brakeTorque;
      if (brake > 1) {
        const brakeDelta = (brake / inertia) * subDt;
        if (this.assists.abs && this.brake > 0.15 && this.speedMs > 2.5) {
          const targetOmega = (vLong / radius) * 0.88;
          if (vLong > 1 && omega < targetOmega) {
            omega = lerp(omega, targetOmega, 0.55);
            this.absActive = true;
          } else if (Math.abs(omega) <= brakeDelta && Math.abs(wheelDrive) <= brake) {
            omega = 0;
            w.locked = false;
          } else {
            omega -= sign(omega || vLong || 1) * brakeDelta;
          }
        } else if (Math.abs(omega) <= brakeDelta && Math.abs(wheelDrive) <= brake) {
          omega = 0;
          w.locked = this.speedMs > 1.5;
        } else {
          omega -= sign(omega || vLong || 1) * brakeDelta;
        }
      }

      if (w.locked) {
        fx = -sign(vLong || 1) * Math.min(D * 0.7, Math.abs(vLong) * w.load * 0.9 + 200);
        fy *= 0.4;
        omega = 0;
      } else {
        omega += ((wheelDrive - fx * radius) / inertia) * subDt;
      }
      const maxOmega = Math.abs(vLong) / radius + 28;
      omega = clamp(omega, -maxOmega, maxOmega);
      fxSum += fx;
      fySum += fy;
    }

    fx = fxSum / substeps;
    fy = fySum / substeps;
    const finalWheelSpeed = omega * radius;
    const finalDenom = Math.max(Math.abs(vLong), Math.abs(finalWheelSpeed), 1.4);
    slipRatio = (finalWheelSpeed - vLong) / finalDenom;
    slipAngle = Math.atan2(vLat, Math.max(Math.abs(vLong), 0.8));

    w.omega = omega;
    w.slipRatio = slipRatio;
    w.slipAngle = slipAngle;
    w.fx = fx;
    w.fy = fy;

    const fTire = vec3();
    addScaled3(fTire, fTire, wheelForward, fx);
    addScaled3(fTire, fTire, wheelRight, fy);
    add3(force, force, fTire);
    add3(torque, torque, cross3(vec3(), r, fTire));

    void world;
    void index;
  }

  private applyAero(force: Vec3, torque: Vec3): void {
    const speed = length3(this.velocity);
    if (speed < 0.4) return;
    const d = this.def;
    const q = 0.5 * AIR_DENSITY * speed * speed;
    const dragMag = q * d.cd * d.frontalArea * (this.features.drafting ? draftDragScale(this.draft) : 1);
    const drag = scale3(vec3(), this.velocity, -dragMag / speed);
    add3(force, force, drag);

    const axes = this.bodyAxes();
    const dfFront = q * d.clFront * d.frontalArea;
    const dfRear = q * d.clRear * d.frontalArea;
    const down = scale3(vec3(), axes.up, -1);
    const fF = scale3(vec3(), down, dfFront);
    const fR = scale3(vec3(), down, dfRear);
    add3(force, force, fF);
    add3(force, force, fR);
    const frontPos = addScaled3(vec3(), this.position, axes.forward, d.cgToFront);
    const rearPos = addScaled3(vec3(), this.position, axes.forward, d.cgToFront - d.wheelbase);
    add3(torque, torque, cross3(vec3(), sub3(vec3(), frontPos, this.position), fF));
    add3(torque, torque, cross3(vec3(), sub3(vec3(), rearPos, this.position), fR));
  }

  private integrate(force: Vec3, torque: Vec3, dt: number): void {
    const ax = force.x * this.invMass;
    const ay = force.y * this.invMass;
    const az = force.z * this.invMass;
    this.velocity.x += ax * dt;
    this.velocity.y += ay * dt;
    this.velocity.z += az * dt;

    const axes = this.bodyAxes();
    const localT = vec3(dot3(torque, axes.right), dot3(torque, axes.up), dot3(torque, axes.forward));
    const localW = vec3(
      dot3(this.angularVelocity, axes.right),
      dot3(this.angularVelocity, axes.up),
      dot3(this.angularVelocity, axes.forward),
    );
    localW.x += localT.x * this.invInertia.x * dt;
    localW.y += localT.y * this.invInertia.y * dt;
    localW.z += localT.z * this.invInertia.z * dt;
    localW.x *= 0.985;
    localW.y *= 0.990;
    localW.z *= 0.982;
    this.angularVelocity.x = axes.right.x * localW.x + axes.up.x * localW.y + axes.forward.x * localW.z;
    this.angularVelocity.y = axes.right.y * localW.x + axes.up.y * localW.y + axes.forward.y * localW.z;
    this.angularVelocity.z = axes.right.z * localW.x + axes.up.z * localW.y + axes.forward.z * localW.z;

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    this.position.z += this.velocity.z * dt;
    quatIntegrate(this.orientation, this.orientation, this.angularVelocity, dt);

    const maxV = 140;
    const spd = length3(this.velocity);
    if (spd > maxV) scale3(this.velocity, this.velocity, maxV / spd);
    const maxW = 18;
    const wlen = length3(this.angularVelocity);
    if (wlen > maxW) scale3(this.angularVelocity, this.angularVelocity, maxW / wlen);
  }

  private resolveGroundAndChassis(world: World): void {
    const axes = this.bodyAxes();
    const hx = this.halfExtents.x;
    const hy = this.halfExtents.y;
    const hz = this.halfExtents.z;
    const corners: Vec3[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const local = vec3(sx * hx, sy * hy, sz * hz);
          const worldP = quatRotate(vec3(), this.orientation, local);
          add3(worldP, worldP, this.position);
          corners.push(worldP);
        }
      }
    }
    const rideCorners: Vec3[] = [];
    const wheelContacts = this.wheels.filter((w) => w.contact).length;
    if (wheelContacts < 3) {
      const floorY = -this.def.cgHeight + this.def.rideHeight + 0.02;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const local = vec3(sx * this.def.width * 0.42, floorY, sz * this.def.length * 0.42);
          const worldP = quatRotate(vec3(), this.orientation, local);
          add3(worldP, worldP, this.position);
          rideCorners.push(worldP);
        }
      }
    }
    let deepest = 0;
    let hitCount = 0;
    for (const c of [...corners, ...rideCorners]) {
      const ground = groundHeight(world, c.x, c.z);
      const pen = ground - c.y;
      if (pen > 0) {
        deepest = Math.max(deepest, pen);
        hitCount++;
      }
    }
    const wheelContactsNow = this.wheels.filter((w) => w.contact).length;
    const supported = wheelContactsNow >= 2 && axes.up.y > 0.45;
    if (deepest > 0 && !(supported && deepest < 0.22)) {
      this.position.y += deepest + 0.002;
      if (this.velocity.y < 0) this.velocity.y *= -0.12;
      const slide = 0.86;
      this.velocity.x *= slide;
      this.velocity.z *= slide;
      this.angularVelocity.x *= 0.7;
      this.angularVelocity.z *= 0.7;
      if (hitCount >= 3 && axes.up.y < 0.4) {
        this.angularVelocity.x *= 0.5;
        this.angularVelocity.z *= 0.5;
      }
    }

    const minY = 0.18;
    if (this.position.y < minY && axes.up.y > 0.35) {
      this.position.y = minY;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }
  }

  private resolveWalls(world: World, dt: number): void {
    this.colliding = false;
    const displacement = scale3(vec3(), this.velocity, dt);
    const startObb = this.obb();
    const sweep = sweepObbWalls(world, startObb, displacement);
    if (sweep && sweep.toi < 1) {
      this.colliding = true;
      this.position.x -= displacement.x * (1 - sweep.toi);
      this.position.y -= displacement.y * (1 - sweep.toi);
      this.position.z -= displacement.z * (1 - sweep.toi);
    }

    for (let iter = 0; iter < 4; iter++) {
      const contacts = collideObbWalls(world, this.obb());
      if (contacts.length === 0) break;
      this.colliding = true;
      for (const c of contacts) {
        this.position.x += c.normal.x * (c.depth + 0.01);
        this.position.y += c.normal.y * (c.depth + 0.01);
        this.position.z += c.normal.z * (c.depth + 0.01);
        const vn = dot3(this.velocity, c.normal);
        if (vn < 0) {
          this.applyImpact(-vn);
          const restitution = 0.08;
          const impulse = -(1 + restitution) * vn;
          addScaled3(this.velocity, this.velocity, c.normal, impulse);
          const tangent = sub3(vec3(), this.velocity, scale3(vec3(), c.normal, dot3(this.velocity, c.normal)));
          scale3(tangent, tangent, 0.72);
          const vn2 = dot3(this.velocity, c.normal);
          this.velocity.x = tangent.x + c.normal.x * vn2;
          this.velocity.y = tangent.y + c.normal.y * vn2;
          this.velocity.z = tangent.z + c.normal.z * vn2;
        }
        this.angularVelocity.x *= 0.82;
        this.angularVelocity.y *= 0.78;
        this.angularVelocity.z *= 0.82;
      }
    }
  }

  private recoverIfStranded(dt: number): void {
    const axes = this.bodyAxes();
    const contacts = this.wheels.filter((w) => w.contact && w.load > 200).length;
    if (contacts >= 3 || axes.up.y < 0.55 || this.speedMs > 8) return;
    const yaw = Math.atan2(axes.forward.x, axes.forward.z);
    const target = quatFromAxisAngle({ x: 0, y: 0, z: 0, w: 1 }, vec3(0, 1, 0), yaw);
    const blend = clamp(2.4 * dt, 0, 0.2);
    this.orientation.x = lerp(this.orientation.x, target.x, blend);
    this.orientation.y = lerp(this.orientation.y, target.y, blend);
    this.orientation.z = lerp(this.orientation.z, target.z, blend);
    this.orientation.w = lerp(this.orientation.w, target.w, blend);
    const len = Math.hypot(this.orientation.x, this.orientation.y, this.orientation.z, this.orientation.w) || 1;
    this.orientation.x /= len;
    this.orientation.y /= len;
    this.orientation.z /= len;
    this.orientation.w /= len;
    const ride = this.def.cgHeight - 0.06;
    if (this.position.y > ride + 0.04) this.position.y = lerp(this.position.y, ride, blend);
    this.angularVelocity.x *= 0.8;
    this.angularVelocity.z *= 0.8;
    this.velocity.y *= 0.5;
  }

  private holdStillIfParked(): void {
    if (this.speedMs > 0.45 || this.throttle > 0.04 || this.brake > 0.04) return;
    if (Math.abs(this.lastInput.steer) > 0.04 || this.lastInput.handbrake > 0.04) return;
    if (this.wheels.some((w) => !w.contact)) return;
    this.velocity.x *= 0.7;
    this.velocity.z *= 0.7;
    this.velocity.y *= 0.5;
    this.angularVelocity.x *= 0.7;
    this.angularVelocity.y *= 0.7;
    this.angularVelocity.z *= 0.7;
    for (const w of this.wheels) w.omega *= 0.65;
    if (this.speedMs < 0.08) {
      this.velocity.x = 0;
      this.velocity.z = 0;
      for (const w of this.wheels) w.omega = 0;
    }
  }

  private sanitize(): void {
    if (this.finite()) return;
    this.reset({ x: this.position.x || 0, y: 0.55, z: this.position.z || 0, yaw: yawFromQuat(this.orientation) || 0 });
  }
}

export function createVehicle(def: CarDefinition, spawn: { x: number; y: number; z: number; yaw: number }): Vehicle {
  return new Vehicle(def, spawn);
}

export function placeOnSurface(carId: string, surfaceHint: SurfaceId): { x: number; z: number } {
  void carId;
  switch (surfaceHint) {
    case "wet":
      return { x: -66, z: 30 };
    case "gravel":
      return { x: 66, z: 30 };
    case "ice":
      return { x: -66, z: -40 };
    case "grass":
      return { x: 66, z: -40 };
    default:
      return { x: 0, z: -110 };
  }
}

export { kmhToMs };
