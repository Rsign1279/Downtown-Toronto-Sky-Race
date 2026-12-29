import { circuitById, type CityCircuit } from "../world/cityData";
import type { Simulation } from "./simulation";
import { yawFromQuat } from "./math";
import { SIM_DT } from "./world";

function wrapAngle(angle: number): number {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
}

function linePoints(circuit: CityCircuit): Array<{ x: number; z: number }> {
  const points: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < circuit.line.length; i += 2) {
    points.push({ x: circuit.line[i]!, z: circuit.line[i + 1]! });
  }
  if (points.length > 1) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (first.x === last.x && first.z === last.z) points.pop();
  }
  return points;
}

export interface CircuitDriveResult {
  completed: boolean;
  time: number;
  distance: number;
  checkpointsHit: number;
  maxAbsY: number;
  minY: number;
  finite: boolean;
}

export function driveCircuit(sim: Simulation, circuitId: string, maxSeconds = 160): CircuitDriveResult {
  const circuit = circuitById(circuitId);
  const points = linePoints(circuit);
  const count = points.length;
  let index = 0;
  let traveled = 0;
  let checkpointsHit = 0;
  let nextCheckpoint = 0;
  let maxAbsY = 0;
  let minY = Infinity;
  let finite = true;
  const start = { x: sim.vehicle.position.x, z: sim.vehicle.position.z };
  const steps = Math.round(maxSeconds / SIM_DT);

  for (let step = 0; step < steps; step++) {
    const x = sim.vehicle.position.x;
    const z = sim.vehicle.position.z;
    let best = index;
    let bestDist = Infinity;
    for (let look = 0; look < 18; look++) {
      const candidate = (index + look) % count;
      const point = points[candidate]!;
      const dist = Math.hypot(point.x - x, point.z - z);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    if (best !== index) {
      const advance = (best - index + count) % count;
      if (advance < 12) {
        traveled += advance * 4;
        index = best;
      }
    }

    const target = points[(index + 4) % count]!;
    const yaw = yawFromQuat(sim.vehicle.orientation);
    const desired = Math.atan2(target.x - x, target.z - z);
    const error = wrapAngle(desired - yaw);
    const speed = sim.telemetry().speedKmh;
    const ahead = points[(index + 8) % count]!;
    const bend = Math.abs(wrapAngle(Math.atan2(ahead.x - target.x, ahead.z - target.z) - desired));
    const targetSpeed = bend > 0.45 ? 38 : bend > 0.22 ? 52 : 68;
    const steer = Math.max(-1, Math.min(1, error * 1.8));
    const throttle = speed < targetSpeed ? 0.72 : 0.18;
    const brake = speed > targetSpeed + 8 || Math.abs(error) > 0.7 ? 0.35 : 0;
    sim.setInput({ throttle, brake, steer, handbrake: 0 });
    sim.step(SIM_DT);

    const telemetry = sim.telemetry();
    finite = finite && telemetry.finite;
    maxAbsY = Math.max(maxAbsY, Math.abs(telemetry.position.y));
    minY = Math.min(minY, telemetry.position.y);
    if (!finite || telemetry.position.y < -1) break;

    const checkpoint = circuit.checkpoints[nextCheckpoint];
    if (checkpoint && Math.hypot(checkpoint.x - telemetry.position.x, checkpoint.z - telemetry.position.z) < 16) {
      checkpointsHit += 1;
      nextCheckpoint += 1;
    }

    if (
      traveled > circuit.length * 0.9 &&
      checkpointsHit >= circuit.checkpoints.length - 1 &&
      Math.hypot(telemetry.position.x - start.x, telemetry.position.z - start.z) < 22 &&
      step > 120 * 20
    ) {
      return {
        completed: true,
        time: sim.time,
        distance: traveled,
        checkpointsHit,
        maxAbsY,
        minY,
        finite,
      };
    }
  }

  return {
    completed: false,
    time: sim.time,
    distance: traveled,
    checkpointsHit,
    maxAbsY,
    minY,
    finite,
  };
}
