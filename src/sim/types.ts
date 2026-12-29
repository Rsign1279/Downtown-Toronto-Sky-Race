import type { Quat, Vec3 } from "./math";

export type SurfaceId = "asphalt" | "wet" | "gravel" | "ice" | "grass" | "paint" | "concrete";

export type DriveLayout = "fwd" | "rwd" | "awd";

export type GearboxMode = "automatic" | "manual";

export type WheelIndex = 0 | 1 | 2 | 3;

export const WHEEL_FL = 0;
export const WHEEL_FR = 1;
export const WHEEL_RL = 2;
export const WHEEL_RR = 3;

export interface TorquePoint {
  rpm: number;
  nm: number;
}

export interface AssistSettings {
  abs: boolean;
  tractionControl: boolean;
  stabilityControl: boolean;
}

export interface CarDefinition {
  id: string;
  name: string;
  className: string;
  blurb: string;
  mass: number;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  trackFront: number;
  trackRear: number;
  cgHeight: number;
  cgToFront: number;
  wheelRadius: number;
  wheelWidth: number;
  wheelInertia: number;
  rideHeight: number;
  suspRest: number;
  suspTravel: number;
  springFront: number;
  springRear: number;
  damperFront: number;
  damperRear: number;
  arbFront: number;
  arbRear: number;
  layout: DriveLayout;
  peakMu: number;
  loadSensitivity: number;
  rollingResistance: number;
  cd: number;
  frontalArea: number;
  clFront: number;
  clRear: number;
  maxSteerDeg: number;
  steerSpeedFalloff: number;
  brakeTorqueFront: number;
  brakeTorqueRear: number;
  brakeBias: number;
  handbrakeTorque: number;
  idleRpm: number;
  redlineRpm: number;
  limiterRpm: number;
  engineInertia: number;
  engineBrake: number;
  torqueCurve: TorquePoint[];
  gearRatios: number[];
  reverseRatio: number;
  finalDrive: number;
  shiftTime: number;
  autoUpRpm: number;
  autoDownRpm: number;
  diffPowerLock: number;
  diffCoastLock: number;
  drivetrainEfficiency: number;
  paint: number;
  accent: number;
  expected: {
    zeroTo100: [number, number];
    braking100: [number, number];
    topSpeed: [number, number];
    skidpadG: [number, number];
  };
}

export interface DriveInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: number;
  clutch: number;
  shiftUp: boolean;
  shiftDown: boolean;
  requestReverse: boolean;
  requestNeutral: boolean;
  gearboxMode: GearboxMode | null;
}

export interface WheelTelemetry {
  contact: boolean;
  load: number;
  compression: number;
  omega: number;
  slipRatio: number;
  slipAngle: number;
  fx: number;
  fy: number;
  steer: number;
  surface: SurfaceId;
  locked: boolean;
  worldPos: Vec3;
}

export interface VehicleTelemetry {
  carId: string;
  position: Vec3;
  orientation: Quat;
  velocity: Vec3;
  angularVelocity: Vec3;
  speedMs: number;
  speedKmh: number;
  rpm: number;
  gear: number;
  gearboxMode: GearboxMode;
  throttle: number;
  brake: number;
  steer: number;
  steerAngle: number;
  yawRate: number;
  lateralG: number;
  longitudinalG: number;
  surface: SurfaceId;
  assists: AssistSettings;
  absActive: boolean;
  tcActive: boolean;
  escActive: boolean;
  wheels: WheelTelemetry[];
  airborne: boolean;
  flipped: boolean;
  colliding: boolean;
  finite: boolean;
  tireTempC: number;
  tireWear: number;
  fuelKg: number;
  fuelCapacityKg: number;
  massKg: number;
  damage: number;
  draft: number;
  wetness: number;
  snowCover: number;
  gripFactor: number;
  headlights: boolean;
  brakeLights: boolean;
}

export function emptyInput(): DriveInput {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    clutch: 0,
    shiftUp: false,
    shiftDown: false,
    requestReverse: false,
    requestNeutral: false,
    gearboxMode: null,
  };
}

export function cloneInput(input: DriveInput): DriveInput {
  return { ...input };
}
