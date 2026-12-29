import { CARS } from "../src/sim/cars";
import type { CarDefinition } from "../src/sim/types";
import { Simulation } from "../src/sim/simulation";
import { SIM_DT } from "../src/sim/world";
import { emptyInput, type DriveInput } from "../src/sim/types";

export function settle(sim: Simulation, seconds = 0.8): void {
  sim.setInput(emptyInput());
  const steps = Math.round(seconds / SIM_DT);
  for (let i = 0; i < steps; i++) sim.step(SIM_DT);
}

export function makeSim(carId: string, assists?: { abs?: boolean; tractionControl?: boolean; stabilityControl?: boolean }): Simulation {
  return assists ? new Simulation({ carId, assists }) : new Simulation({ carId });
}

export function zeroTo100(carId: string): number | null {
  const sim = makeSim(carId);
  settle(sim);
  const t0 = sim.time;
  sim.setInput({ throttle: 1, brake: 0, steer: 0, handbrake: 0 });
  for (let i = 0; i < 120 * 20; i++) {
    sim.step(SIM_DT);
    if (!sim.telemetry().finite) return null;
    if (sim.telemetry().speedKmh >= 100) return sim.time - t0;
  }
  return null;
}

export function braking100(carId: string): number | null {
  const sim = makeSim(carId);
  settle(sim);
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  for (let i = 0; i < 120 * 20; i++) {
    sim.step(SIM_DT);
    if (sim.telemetry().speedKmh >= 100) break;
  }
  if (sim.telemetry().speedKmh < 99) return null;
  const x0 = sim.vehicle.position.x;
  const z0 = sim.vehicle.position.z;
  sim.setInput({ throttle: 0, brake: 1, steer: 0 });
  for (let i = 0; i < 120 * 12; i++) {
    sim.step(SIM_DT);
    if (sim.telemetry().speedKmh <= 1) {
      return Math.hypot(sim.vehicle.position.x - x0, sim.vehicle.position.z - z0);
    }
  }
  return null;
}

export function topSpeed(carId: string): number {
  const sim = makeSim(carId);
  settle(sim);
  sim.teleport(0, -800, 0);
  settle(sim, 0.4);
  sim.setInput({ throttle: 1, brake: 0, steer: 0 });
  let max = 0;
  for (let i = 0; i < 120 * 55; i++) {
    if (sim.vehicle.position.z > 700) sim.vehicle.position.z = -800;
    sim.step(SIM_DT);
    max = Math.max(max, sim.telemetry().speedKmh);
  }
  return max;
}

export function skidpadG(carId: string): number {
  const sim = makeSim(carId, { stabilityControl: false });
  sim.teleport(-280, 280, 0);
  settle(sim, 0.5);
  const samples: number[] = [];
  for (let i = 0; i < 120 * 16; i++) {
    const t = sim.telemetry();
    const target = 46 + Math.min(28, i / 40);
    const throttle = Math.max(0.08, Math.min(0.55, 0.22 + (target - t.speedKmh) * 0.035));
    const steer = 0.22 + Math.min(0.42, i / 2200);
    sim.setInput({ throttle, brake: 0, steer, handbrake: 0 });
    sim.step(SIM_DT);
    const now = sim.telemetry();
    if (!now.finite || now.flipped) break;
    const upright = now.wheels.filter((w) => w.contact).length >= 3;
    if (i > 120 * 6 && upright && now.speedKmh > 36 && Math.abs(now.lateralG) < 1.8) {
      samples.push(Math.abs(now.lateralG));
    }
  }
  if (samples.length < 30) return 0;
  samples.sort((a, b) => a - b);
  const top = samples.slice(Math.floor(samples.length * 0.7));
  return top.reduce((sum, value) => sum + value, 0) / top.length;
}

export function drive(sim: Simulation, input: Partial<DriveInput>, steps: number): void {
  sim.setInput(input);
  for (let i = 0; i < steps; i++) sim.step(SIM_DT);
}

export { CARS, SIM_DT };
export type { CarDefinition };
